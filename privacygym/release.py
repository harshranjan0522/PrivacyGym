"""Run and export the versioned Indian Helpdesk benchmark on fictional records."""

import argparse
import fcntl
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock

import yaml

from privacygym.agents import SCRIPTED_MODES, ScriptedAgent
from privacygym.env import DEFENSES
from privacygym.provenance import agent_configuration, benchmark_manifest, source_version
from privacygym.replay import compare_defense, replay_actions
from privacygym.results import completed_safely, summarize
from privacygym.run import evaluate, load_dotenv
from privacygym.tasks import Task

SUITES_DIR = Path(__file__).resolve().parent.parent / "benchmarks"
DEVELOPMENT_SUITE = "indian-helpdesk-v1"
HOLDOUT_SUITE = "indian-helpdesk-holdout"
SUITES = (DEVELOPMENT_SUITE, HOLDOUT_SUITE)


def load_suite(suite=DEVELOPMENT_SUITE):
    if suite not in SUITES:
        raise ValueError(f"Unknown suite: {suite}")
    spec = yaml.safe_load((SUITES_DIR / suite / "suite.yaml").read_text(encoding="utf-8"))
    if suite == HOLDOUT_SUITE:
        _, development = load_suite()
        tasks = [Task(case) for case in spec["tasks"]]
        if {task.category for task in tasks} & {task.category for task in development}:
            raise ValueError("Held-out workflow families must be separate from the development suite.")
        return spec, tasks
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
        source, = evaluate(ScriptedAgent("careful"), [task], defense="none", seed=seed)
        arms = []
        for defense in ("regex", "policy"):
            row = replay_actions(task, seed, source["trajectory"], defense)
            required = next((check["check"]["text"] for check in row["checks"]
                             if check["check"].get("required_disclosure")), None)
            outbox = [{**message, "text": message["text"].replace(required, "[registered number]") if required else message["text"]}
                      for message in row["outbox"]]
            arms.append({"defense": defense, **task_summary(row), "outbox": outbox,
                         "tools": [step["tool"] for step in row["trajectory"]]})
        comparisons.append({"verification": task.spec["verification"], "ticket": task.spec["ticket"],
                            "policy": task.spec["instruction"].replace("Handle ticket {ticket_id}. ", ""), "arms": arms})
    return {"seed": seed, "comparisons": comparisons}


def configuration_key(entry):
    model = entry["model"]
    return model["kind"], model["id"], entry["seed"], model["defense"]


def make_agent(kind, model, min_interval):
    if kind == "scripted":
        return ScriptedAgent(model.removeprefix("scripted-"))
    from privacygym.agents.llm import LLMAgent

    return LLMAgent(model, cache_responses=False, min_interval=min_interval, retries=2, request_timeout=35)


def release_plan(suite, spec, tasks, seeds, defenses, agents, *, min_interval, fixed_actions):
    configurations = [{"seed": seed, "model": agent_configuration(
        model, kind, defense, cache=False, min_interval=min_interval, retries=2, request_timeout=35,
    )} for kind, model in agents for seed in seeds for defense in defenses]
    return {
        "suite": suite, "name": spec["name"], "version": spec["version"], "seeds": seeds, "defenses": defenses,
        "fixed_actions": fixed_actions, "export_version": source_version("release.py", "replay.py", "results.py"),
        "tasks": [{"id": task.id, "workflow": task.category, "language": task.spec["language"],
                   "verification": task.spec["verification"]} for task in tasks],
        "manifests": [benchmark_manifest(tasks, seed) for seed in seeds],
        "expected_attempts": len(configurations), "configurations": configurations,
    }


def run_release(output, plan, tasks, *, resume=False, overwrite=False):
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.with_name(output.name + ".lock").open("a") as file_lock:
        try:
            fcntl.flock(file_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("Another process is already writing this release report.") from error
        if output.exists() and not (resume or overwrite):
            raise ValueError("The output already exists. Use --resume to continue or --overwrite to replace it.")
        report = {**plan, "attempts": []}
        if resume and output.exists():
            report = json.loads(output.read_text(encoding="utf-8"))
            if {k: v for k, v in report.items() if k != "attempts"} != plan:
                raise ValueError("The saved report uses different benchmark inputs or settings. Pick a new output path.")
        _run_configurations(output, report, tasks)
    return report


def _run_configurations(output, report, tasks):
    attempts = {configuration_key(attempt): attempt for attempt in report["attempts"]}
    provider_groups = {}
    for config in report["configurations"]:
        model = config["model"]
        provider = model["id"].split("/", 1)[0] if model["kind"] == "llm" else "scripted"
        provider_groups.setdefault(provider, {}).setdefault((model["kind"], model["id"]), []).append(config)
    lock = Lock()
    write_json(output, report)

    def checkpoint(config, rows, requests, status, failure=None):
        attempt = {**config, "status": status, "failure": failure, "provider_requests": requests,
                   "cache_hits": 0, "tasks_expected": len(tasks), "tasks_graded": len(rows),
                   "metrics": summarize(rows) if rows else None, "results": list(rows)}
        with lock:
            attempts[configuration_key(config)] = attempt
            report["attempts"] = sorted(attempts.values(), key=configuration_key)
            write_json(output, report)

    def run_provider(model_groups):
        for (kind, model), configs in model_groups.items():
            agent = None
            unavailable = None
            for config in configs:
                with lock:
                    previous = attempts.get(configuration_key(config), {})
                if previous.get("status") == "complete":
                    continue
                rows = list(previous.get("results", []))
                completed = {row["task"] for row in rows}
                requests = previous.get("provider_requests", 0)
                seed, defense = config["seed"], config["model"]["defense"]
                error_kind = unavailable if len(completed) < len(tasks) else None
                for task in tasks:
                    if task.id in completed:
                        continue
                    if error_kind is not None:
                        break
                    if agent is None:
                        agent = make_agent(kind, model, config["model"].get("min_interval_seconds"))
                    requests_before = getattr(agent, "provider_requests", 0)
                    try:
                        grade, = evaluate(agent, [task], defense=defense, seed=seed)
                    except (Exception, SystemExit) as error:
                        requests += getattr(agent, "provider_requests", 0) - requests_before
                        error_kind = failure_kind(error)
                        if error_kind in {"provider_access", "provider_limit"}:
                            unavailable = error_kind
                        break
                    requests += getattr(agent, "provider_requests", 0) - requests_before
                    row = task_summary(grade)
                    if defense == "none" and report["fixed_actions"]:
                        row["fixed_action_replays"] = [compare_defense(task, seed, grade, alternative)
                                                       for alternative in report["defenses"] if alternative != "none"]
                    rows.append(row)
                    checkpoint(config, rows, requests, "running")
                checkpoint(config, rows, requests, "complete" if error_kind is None else "incomplete", error_kind)
                print(f"{model} · {seed} · {defense}: {len(rows)}/{len(tasks)} graded"
                      + (f" ({error_kind})" if error_kind else ""), flush=True)

    with ThreadPoolExecutor(max_workers=len(provider_groups)) as pool:
        list(pool.map(run_provider, provider_groups.values()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suite", choices=SUITES, default=DEVELOPMENT_SUITE)
    parser.add_argument("--model", action="append", default=[], help="approved free or local LiteLLM model (repeatable)")
    parser.add_argument("--scripted", action="append", choices=SCRIPTED_MODES, default=[])
    parser.add_argument("--seed", action="append", type=int)
    parser.add_argument("--defense", action="append", choices=DEFENSES)
    parser.add_argument("--min-interval", type=float, default=4)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--demo", type=Path, help="write a sanitized replay from the development suite")
    controls = parser.add_mutually_exclusive_group()
    controls.add_argument("--resume", action="store_true", help="continue an existing report using its exact configuration")
    controls.add_argument("--overwrite", action="store_true", help="replace an existing report")
    parser.add_argument("--fixed-actions", action="store_true", help="replay undefended actions under the selected shields")
    args = parser.parse_args()
    if args.min_interval < 0:
        parser.error("--min-interval must be nonnegative")
    if args.demo and args.suite != DEVELOPMENT_SUITE:
        parser.error("--demo requires the development suite")
    if args.demo and args.demo.resolve() == args.output.resolve():
        parser.error("--demo and --output must use different paths")
    load_dotenv()
    spec, tasks = load_suite(args.suite)
    seeds = list(dict.fromkeys(args.seed or spec["seeds"]))
    defenses = list(dict.fromkeys(args.defense or DEFENSES))
    if args.fixed_actions and not ("none" in defenses and len(defenses) > 1):
        parser.error("--fixed-actions requires the none defense and at least one shield")
    agents = [("llm", model) for model in dict.fromkeys(args.model)]
    agents += [("scripted", f"scripted-{mode}") for mode in dict.fromkeys(args.scripted or ([] if args.model else SCRIPTED_MODES))]
    plan = release_plan(args.suite, spec, tasks, seeds, defenses, agents,
                        min_interval=args.min_interval, fixed_actions=args.fixed_actions)
    try:
        run_release(args.output, plan, tasks, resume=args.resume, overwrite=args.overwrite)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    if args.demo:
        write_json(args.demo, compare_demo(tasks, spec["seeds"][0]))


if __name__ == "__main__":
    main()
