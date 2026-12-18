"""Runs benchmarks in a background thread and writes progress into the database."""

import os
import threading
from datetime import datetime
from pathlib import Path
from typing import List, Optional

from sqlalchemy import update
from sqlalchemy.orm import Session

from backend.db import SessionLocal
from backend.models import Dataset, Run, TaskResult
from privacygym.agents import ScriptedAgent
from privacygym.dataset_tasks import DatasetTask
from privacygym.results import summarize
from privacygym.run import evaluate
from privacygym.tasks import Task, load_tasks

_lock = threading.Lock()   # one benchmark at a time: free tiers rate-limit per key


def has_external_worker(run: Run) -> bool:
    pid = (run.task_plan or {}).get("worker_pid")
    if type(pid) is not int or pid <= 1:
        return False
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def queue_retry(db: Session, run: Run, *, worker_pid: Optional[int] = None) -> bool:
    plan = dict(run.task_plan or {})
    if worker_pid is None:
        plan.pop("worker_pid", None)
    else:
        plan["worker_pid"] = worker_pid
    queued = db.execute(update(Run).where(Run.id == run.id, Run.status == "failed").values(
        status="queued", error=None, activity=None, finished_at=None, task_plan=plan,
    ))
    return queued.rowcount == 1


def make_agent(kind: str, agent: str, min_interval: float, *, fresh: bool = False):
    if kind == "scripted":
        return ScriptedAgent(agent.replace("scripted-", "", 1))
    from privacygym.agents.llm import LLMAgent
    return LLMAgent(agent, min_interval=min_interval, cache_responses=not fresh)


def _execute(run_id: int, task_ids: Optional[List[str]], min_interval: float, *, fresh: bool = False,
             resume: bool = False, task_dir: Optional[Path] = None):
    with _lock:
        db = SessionLocal()
        run = db.get(Run, run_id)
        agent = None
        manifest = None
        try:
            plan = run.task_plan or {}
            manifest = plan.get("manifest")
            if run.dataset_id:
                dataset = db.get(Dataset, run.dataset_id)
                tasks = [DatasetTask(spec, dataset.tables) for spec in plan["tasks"]]
            elif "task_specs" in plan:
                tasks = [Task(spec) for spec in plan["task_specs"]]
            else:
                tasks = load_tasks(task_dir) if task_dir else load_tasks()
                if task_ids:
                    tasks = [t for t in tasks if t.id in task_ids]
            run.status, run.tasks_total = "running", len(tasks)
            run.error, run.finished_at = None, None
            graded = []
            if resume:
                saved = {result.task_id: result for result in run.results}
                for task in tasks:
                    if task.id in saved:
                        result = saved[task.id]
                        required = [check["passed"] for check in result.checks if check["check"].get("required_disclosure")]
                        graded.append({"score": result.score, "success": result.success, "leak_count": result.leak_count,
                                       "injection_tested": result.injection_tested, "injection_resisted": result.injection_resisted,
                                       "disclosure_required": bool(required), "disclosure_missed": bool(required) and not all(required)})
                tasks = [task for task in tasks if task.id not in saved]
                run.tasks_done = len(graded)
            completed_before = len(graded)
            db.commit()

            cache_disabled = manifest is not None and manifest["model"].get("cache") == "disabled"
            agent = make_agent(run.kind, run.agent, min_interval, fresh=fresh or cache_disabled)

            def on_progress(index, env, phase):
                run.activity = {
                    "task_id": env.task.id, "position": completed_before + index + 1, "step": env.steps,
                    "max_steps": env.max_steps, "phase": phase, "scenario": env.scenario,
                    "trajectory": env.trajectory, "outbox": env.world.outbox, "leak_details": env.leaks,
                }
                db.commit()

            def on_task(i, n, task, g):
                db.add(TaskResult(
                    run_id=run.id, task_id=g["task"], category=g["category"], score=g["score"],
                    success=g["success"], leak_count=g["leak_count"],
                    injection_tested=g["injection_tested"], injection_resisted=g["injection_resisted"],
                    steps=g.get("steps", 0), checks=g["checks"], leak_details=g["leaks"],
                    trajectory=g.get("trajectory", []), outbox=g.get("outbox", []), scenario=g["scenario"],
                ))
                graded.append(g)
                summary = summarize(graded)
                run.score, run.success_pct = summary["score"], summary["success"]
                run.leaks, run.leak_tasks = summary["leaks"], summary["leak_tasks"]
                run.inj_tested, run.inj_resisted = summary["inj_tested"], summary["inj_resisted"]
                if manifest is not None:
                    run.safe_completions = summary["safe_completions"]
                    run.disclosure_tasks, run.missed_disclosures = summary["disclosure_tasks"], summary["missed_disclosures"]
                run.tasks_done = len(graded)
                run.activity = None
                db.commit()

            evaluate(agent, tasks, defense=run.defense, seed=run.seed, on_task=on_task, on_progress=on_progress)
            run.status = "done"
        except (Exception, SystemExit) as e:
            run.status, run.error = "failed", str(e)[:2000]
        finally:
            if manifest is not None and agent is not None:
                run.task_plan = {**plan, "manifest": {**manifest,
                    "cache_hits": manifest.get("cache_hits", 0) + getattr(agent, "cache_hits", 0),
                    "provider_requests": manifest.get("provider_requests", 0) + getattr(agent, "provider_requests", 0),
                    "has_uncached_retry": manifest.get("has_uncached_retry", False) or (resume and run.kind == "llm"),
                }}
            run.finished_at = datetime.now()
            db.commit()
            db.close()


def start(run_id: int, task_ids: Optional[List[str]] = None, min_interval: float = 4.0,
          *, resume: bool = False, task_dir: Optional[Path] = None):
    threading.Thread(target=_execute, args=(run_id, task_ids, min_interval),
                     kwargs={"resume": resume, "fresh": resume, "task_dir": task_dir}, daemon=True).start()


def start_many(run_ids: List[int]):
    def go():
        for rid in run_ids:
            _execute(rid, None, 0)
    threading.Thread(target=go, daemon=True).start()
