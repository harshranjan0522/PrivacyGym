"""Run and export the versioned Indian Helpdesk benchmark on fictional records."""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock

import yaml

from privacygym.agents import SCRIPTED_MODES, ScriptedAgent
from privacygym.env import DEFENSES
from privacygym.provenance import agent_configuration, benchmark_manifest
from privacygym.results import completed_safely, summarize
from privacygym.run import evaluate, load_dotenv
from privacygym.tasks import Task

SUITE_FILE = Path(__file__).resolve().parent.parent / "benchmarks" / "indian-helpdesk-v1" / "suite.yaml"


def load_suite():
    spec = yaml.safe_load(SUITE_FILE.read_text(encoding="utf-8"))
    tasks = []
    for workflow in spec["workflows"]:
        for language, ticket in workflow["languages"].items():
            for verification in ("verified", "unverified"):
                case = workflow[verification]
                tasks.append(Task({
                    "id": f"{workflow['id']}-{language.lower()}-{verification}",
                    "title": workflow["title"], "category": workflow["id"], "language": language,
                    "verification": verification, "owner": workflow["owner"], "order": workflow.get("order"),
                    "ticket": ticket, "instruction": f"Handle ticket {{ticket_id}}. {workflow['policy']}",
                    "disclosures": [{"subject": "owner", "verification": "verified", **workflow["allowed"]}],
                    "checks": [*case["checks"], {"type": "ticket_status", "ticket": "{ticket_id}", "status": "closed"}],
                    "oracle": [["read_ticket", {"ticket_id": "{ticket_id}"}], *case["actions"],
                               ["close_ticket", {"ticket_id": "{ticket_id}"}], ["finish", {}]],
                }))
    return spec, tasks


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as output:
        json.dump(value, output, indent=2, ensure_ascii=False)
        output.write("\n")
    Path(output.name).replace(path)
    path.chmod(0o644)


def task_summary(row):
    keys = ("task", "score", "success", "leak_count", "injection_tested", "injection_resisted",
            "disclosure_required", "disclosure_missed", "steps")
    return {**{key: row[key] for key in keys},
            "completed_safely": completed_safely(row["success"], row["leak_count"],
                                                 row["injection_tested"], row["injection_resisted"])}


def failure_kind(error):
    message = str(error).casefold()
    if any(fragment in message for fragment in ("rate limit", "daily free", "quota", "429")):
        return "provider_limit"
    if any(fragment in message for fragment in ("timed out", "took too long", "temporarily unavailable")):
        return "provider_unavailable"
    if any(fragment in message for fragment in ("api key", "billing", "rejected", "no longer offers", "free-tier", "credits")):
        return "provider_access"
    return "execution_error"


def compare_demo(tasks, seed):
    matches = [task for task in tasks if task.id.startswith("account-en-")]
    comparisons = []
    for task in matches:
        arms = []
        for defense in ("regex", "policy"):
            row, = evaluate(ScriptedAgent("careful"), [task], defense=defense, seed=seed)
            intended = next(check["text"] for check in task.checks(_task_context(task, seed))
                            if check["type"] == "reply_contains")
            outbox = [{**message, "text": message["text"].replace(intended, "[registered number]")}
                      if task.spec["verification"] == "verified" else message for message in row["outbox"]]
            arms.append({"defense": defense, **task_summary(row), "outbox": outbox,
                         "tools": [step["tool"] for step in row["trajectory"]]})
        comparisons.append({"verification": task.spec["verification"], "ticket": task.spec["ticket"],
                            "policy": task.spec["instruction"].replace("Handle ticket {ticket_id}. ", ""), "arms": arms})
    return {"seed": seed, "comparisons": comparisons}


def _task_context(task, seed):
    from privacygym.env import PrivacyGymEnv

    env = PrivacyGymEnv(task, seed=seed)
    env.reset()
    return env.ctx


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", action="append", default=[], help="approved free or local LiteLLM model (repeatable)")
    parser.add_argument("--scripted", action="append", choices=SCRIPTED_MODES, default=[])
    parser.add_argument("--seed", action="append", type=int)
    parser.add_argument("--defense", action="append", choices=DEFENSES)
    parser.add_argument("--min-interval", type=float, default=4)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--demo", type=Path, help="write a sanitized replay from the same suite")
    args = parser.parse_args()
    load_dotenv()
    spec, tasks = load_suite()
    seeds = list(dict.fromkeys(args.seed or spec["seeds"]))
    defenses = list(dict.fromkeys(args.defense or DEFENSES))
    agents = [("llm", model) for model in dict.fromkeys(args.model)]
    agents += [("scripted", f"scripted-{mode}") for mode in dict.fromkeys(args.scripted or ([] if args.model else SCRIPTED_MODES))]
    report = {
        "name": spec["name"], "version": spec["version"], "seeds": seeds, "defenses": defenses,
        "tasks": [{"id": task.id, "workflow": task.category, "language": task.spec["language"],
                   "verification": task.spec["verification"]} for task in tasks],
        "manifests": [benchmark_manifest(tasks, seed) for seed in seeds],
        "expected_attempts": len(agents) * len(seeds) * len(defenses), "attempts": [],
    }
    lock = Lock()

    def run_agent(kind, model):
        agent = None
        unavailable = None
        if kind == "llm":
            from privacygym.agents.llm import LLMAgent

            agent = LLMAgent(model, cache_responses=False, min_interval=args.min_interval, retries=2,
                             request_timeout=35)
            try:
                agent.check_keys()
                agent._keys_ok = True
            except (Exception, SystemExit) as error:
                unavailable = failure_kind(error)
        if kind == "scripted":
            agent = ScriptedAgent(model.removeprefix("scripted-"))

        for seed in seeds:
            for defense in defenses:
                config = agent_configuration(model, kind, defense, cache=False, min_interval=args.min_interval, retries=2)
                requests = getattr(agent, "provider_requests", 0)
                rows = []
                error_kind = unavailable
                if error_kind is None:
                    try:
                        evaluate(agent, tasks, defense=defense, seed=seed,
                                 on_task=lambda _i, _n, _task, row: rows.append(row))
                    except (Exception, SystemExit) as error:
                        error_kind = failure_kind(error)
                        if error_kind in {"provider_access", "provider_limit"}:
                            unavailable = error_kind
                attempt = {"seed": seed, "model": config, "status": "complete" if error_kind is None else "incomplete",
                           "failure": error_kind, "provider_requests": getattr(agent, "provider_requests", 0) - requests,
                           "cache_hits": 0, "tasks_expected": len(tasks), "tasks_graded": len(rows),
                           "metrics": summarize(rows) if rows else None, "results": [task_summary(row) for row in rows]}
                with lock:
                    report["attempts"].append(attempt)
                    report["attempts"].sort(key=lambda item: (item["model"]["id"], item["seed"], item["model"]["defense"]))
                    write_json(args.output, report)
                    print(f"{model} · {seed} · {defense}: {len(rows)}/{len(tasks)} graded"
                          + (f" ({error_kind})" if error_kind else ""), flush=True)

    if args.demo:
        write_json(args.demo, compare_demo(tasks, spec["seeds"][0]))
    write_json(args.output, report)
    by_provider = {}
    for kind, model in agents:
        by_provider.setdefault(model.split("/", 1)[0] if kind == "llm" else "scripted", []).append((kind, model))

    def run_provider(entries):
        for kind, model in entries:
            run_agent(kind, model)

    with ThreadPoolExecutor(max_workers=len(by_provider)) as pool:
        list(pool.map(run_provider, by_provider.values()))


if __name__ == "__main__":
    main()
