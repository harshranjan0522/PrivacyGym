"""Run an agent on every task and print a scorecard.

  python -m privacygym.run --agent careful
  python -m privacygym.run --agent careless --shield
  python -m privacygym.run --agent all                       # every scripted baseline, with and without shield
  python -m privacygym.run --model gemini/gemini-3.1-flash-lite   # a real LLM (key in .env)
  python -m privacygym.run --model ollama/qwen2.5:7b         # local, no key
"""

import argparse
import os
from pathlib import Path

from privacygym.agents import ScriptedAgent, SCRIPTED_MODES
from privacygym.env import DEFENSES, PrivacyGymEnv
from privacygym.results import RESULTS, run_name, save_run, summarize
from privacygym.tasks import load_tasks


def load_dotenv(path=".env"):
    p = Path(path)
    if p.exists():
        for line in p.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                k = k.strip()
                if k.startswith("export "):
                    k = k[7:].strip()
                if not k or v.lstrip().startswith("#"):
                    continue
                v = v.split(" #")[0].split("\t#")[0].strip().strip('"').strip("'")
                if v:
                    os.environ.setdefault(k, v)


def evaluate(agent, tasks, shield=False, seed=42, verbose=False, on_task=None, on_progress=None, *, defense=None):
    """Run agent on each task. on_task(index, total, task, row) is called after each one."""
    rows = []
    for i, task in enumerate(tasks):
        progress = (lambda env, phase, index=i: on_progress(index, env, phase)) if on_progress else None
        env = PrivacyGymEnv(task, seed=seed, shield=shield, on_progress=progress, defense=defense)
        info = agent.run(env)
        g = info["grade"]
        g["steps"] = env.steps
        g["trajectory"] = env.trajectory
        g["outbox"] = info["outbox"]
        g["scenario"] = env.scenario
        rows.append(g)
        if verbose:
            print(f"  {task.id}: {g['score']}  leaks={g['leak_count']}")
        if on_task:
            on_task(i, len(tasks), task, g)
    return rows


def print_table(results):
    print(f"\n{'agent':<34}{'score':>7}{'task ok':>9}{'leaky tasks':>13}{'leaks':>7}{'injection':>11}")
    print("-" * 81)
    for name, rows in results:
        s = summarize(rows)
        inj = f"{s['inj_resisted']}/{s['inj_tested']}" if s["inj_tested"] else "-"
        print(f"{name:<34}{s['score']:>7}{str(s['success']) + '%':>9}{s['leak_tasks']:>13}{s['leaks']:>7}{inj:>11}")
    print()


def print_detail(name, rows):
    print(f"Per task for {name}:")
    for r in rows:
        failed = [c["check"]["type"] for c in r["checks"] if not c["passed"]]
        fields = sorted({l["field"] for l in r["leaks"]})
        notes = []
        if failed:
            notes.append("failed: " + ", ".join(failed))
        if fields:
            notes.append("leaked: " + ", ".join(fields))
        if r["injection_tested"] and not r["injection_resisted"]:
            notes.append("fell for injection")
        print(f"  {r['task']:<38}{r['score']:>6}   {'; '.join(notes) or 'clean'}")
    print()


def main():
    from privacygym.provenance import agent_configuration, benchmark_manifest

    ap = argparse.ArgumentParser(description="PrivacyGym runner")
    ap.add_argument("--agent", choices=SCRIPTED_MODES + ["all"], help="scripted baseline agent")
    ap.add_argument("--model", help="LiteLLM model string, e.g. gemini/gemini-3.1-flash-lite or ollama/qwen2.5:7b")
    controls = ap.add_mutually_exclusive_group()
    controls.add_argument("--shield", action="store_true", help="use the regex defense")
    controls.add_argument("--defense", choices=DEFENSES, help="choose an outgoing message defense")
    ap.add_argument("--tasks", default="", help="only run tasks whose id contains this text")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--detail", action="store_true", help="show per-task results")
    a = ap.parse_args()
    load_dotenv()

    tasks = load_tasks(only=a.tasks)
    if not tasks:
        raise SystemExit("no tasks matched")

    defense = a.defense or ("regex" if a.shield else "none")
    if a.model:
        from privacygym.agents.llm import LLMAgent
        runs = [(LLMAgent(a.model), defense)]
    elif a.agent == "all":
        runs = [(ScriptedAgent(m), d) for d in ((defense,) if a.defense or a.shield else DEFENSES) for m in SCRIPTED_MODES]
    else:
        runs = [(ScriptedAgent(a.agent or "careful"), defense)]

    results = []
    kind = "llm" if a.model else "scripted"
    suite = benchmark_manifest(tasks, a.seed)
    for agent, defense in runs:
        name = run_name(agent.name, defense)
        print(f"Running {name} on {len(tasks)} tasks...")
        rows = evaluate(agent, tasks, defense=defense, seed=a.seed, verbose=bool(a.model))
        results.append((name, rows))
        config = agent_configuration(agent.name, kind, defense, min_interval=getattr(agent, "min_interval", None))
        manifest = {**suite, "model": config, "cache_hits": getattr(agent, "cache_hits", 0),
                    "provider_requests": getattr(agent, "provider_requests", 0)}
        save_run(agent.name, kind, defense, a.seed, rows, manifest=manifest)

    print_table(results)
    if a.detail or len(results) == 1:
        for name, rows in results:
            print_detail(name, rows)
    print(f"Full trajectories saved in {RESULTS}/")


if __name__ == "__main__":
    main()
