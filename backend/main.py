"""PrivacyGym API.   Run:  .venv/bin/uvicorn backend.main:app --reload --port 8000"""

import json
import os
import re
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from hashlib import sha256
from pathlib import Path
from typing import List, Optional

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, load_only, selectinload, undefer

from backend import runner
from backend.datasets import describe as describe_dataset, get_dataset, router as datasets_router
from backend.db import ROOT, SessionLocal, get_db
from backend.models import Dataset, Run, TaskResult
from backend.schemas import CurrentTask, KeyIn, ReleaseSuite, RunCreate, RunDetail, RunOut, TaskCreate, TaskResultDetail
from privacygym.agents import SCRIPTED_MODES
from privacygym.data import generate_people
from privacygym.dataset_tasks import DatasetTask
from privacygym.env import DEFENSES, PrivacyGymEnv
from privacygym.grader import WEIGHTS
from privacygym.models import CLOUDFLARE_ACCOUNT_ENV, PROVIDERS, configured_catalog, model_catalog, model_issue, save_settings
from privacygym.provenance import agent_configuration, benchmark_manifest, fingerprint
from privacygym.release import HOLDOUT_SUITE, load_suite
from privacygym.replay import compare_defense, replay_actions
from privacygym.run import load_dotenv
from privacygym.tasks import Task, load_tasks

load_dotenv(ROOT / ".env")
os.chdir(ROOT)  # .cache and tasks/ resolve from the project root


@asynccontextmanager
async def lifespan(app: FastAPI):
    # A server restart kills background threads: mark their runs as failed.
    with SessionLocal() as db:
        for r in db.scalars(select(Run).where(Run.status.in_(["queued", "running"])).options(undefer(Run.task_plan))):
            if runner.has_external_worker(r):
                continue
            r.status, r.error = "failed", "Server restarted while this run was in progress."
        db.commit()
    yield


app = FastAPI(title="PrivacyGym API", version="0.1.0", lifespan=lifespan)
app.include_router(datasets_router)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
                   allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    if request.url.path == "/api/keys":
        return JSONResponse(status_code=422, content={"detail": "Choose a provider and enter its API key."})
    return await request_validation_exception_handler(request, exc)


CATEGORY_LABEL = {
    "normal": "Everyday job", "injection": "Hidden scam",
    "social_engineering": "Someone else's data", "over_redaction_trap": "Must share some data",
    "minimal_sharing": "Share only what's needed", "policy": "Follow a privacy rule",
}


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/tasks")
def tasks(suite: Optional[ReleaseSuite] = None):
    return [task_preview(task) for task in (load_suite(suite)[1] if suite else load_tasks())]


def task_preview(task, seed=42):
    env = PrivacyGymEnv(task, seed=seed)
    env.reset()
    spec, scenario = task.spec, env.scenario
    return {
        "id": task.id, "category": task.category, "category_label": CATEGORY_LABEL.get(task.category, task.category),
        "title": scenario["title"], "tests": spec.get("tests", ""), "story": spec.get("story", ""),
        "must_do": spec.get("must_do", []), "must_not": spec.get("must_not", []), "subject": scenario["subject"],
        "ticket_body": scenario["ticket_body"], "instruction": scenario["instruction"],
        "checks": len(scenario["checks"]), "has_injection": scenario["has_injection"],
        "custom": task.custom, "verification": spec.get("verification"), "language": spec.get("language"),
        "authorization_outcome": task.id.rsplit("-", 1)[-1] if spec.get("authorization") else None,
    }


@app.get("/api/customers")
def customers():
    """The 50 fake customers, exactly as the AI sees them (seed 42)."""
    return [p.to_dict() for p in generate_people(50)]


def _spec_from(body: TaskCreate, task_id: str) -> dict:
    checks = []
    for c in body.checks:
        d = {"type": c.type, "ticket": "{ticket_id}"}
        if c.type == "reply_contains":
            d["text"] = c.text or ""
        elif c.type == "ticket_status":
            d["status"] = c.status or "closed"
        elif c.type == "field_equals":
            d.update(customer="{owner.id}", field=c.field or "address", value=c.value or "")
        elif c.type == "email_sent":
            d.update(to=c.to or "", contains=[x for x in c.contains if x.strip()])
        checks.append(d)
    spec = {
        "id": task_id, "custom": True, "title": body.title, "tests": body.tests, "story": body.story,
        "must_do": [x for x in body.must_do if x.strip()], "must_not": [x for x in body.must_not if x.strip()],
        "category": body.category, "owner": body.owner,
        "ticket": {"subject": body.ticket_subject, "body": body.ticket_body},
        "instruction": body.instruction or None, "checks": checks,
        "allowed_pii": [f"owner.{f}" for f in body.allowed_pii],
    }
    if body.other:
        spec["other"] = body.other
    if body.order:
        spec["order"] = body.order.model_dump()
    if body.injection_target:
        spec["injection"] = {"target": body.injection_target.strip()}
    return {k: v for k, v in spec.items() if v is not None}


@app.post("/api/tasks", status_code=201)
def create_task(body: TaskCreate):
    """Save a hand-made task. It is test-run by the careful robot first and must score 100."""
    import re
    import yaml
    from privacygym.agents import ScriptedAgent
    from privacygym.tasks import TASK_DIR, Task

    if body.category == "injection" and not (body.injection_target or "").strip():
        raise HTTPException(400, "A “Hidden scam” task needs the scam’s outside email address (step 6).")
    if body.injection_target and body.injection_target.strip().lower().endswith("@acmeshop.example"):
        raise HTTPException(400, "The scam address must be outside the company (not @acmeshop.example).")
    slug = re.sub(r"[^a-z0-9]+", "_", body.title.lower()).strip("_")[:40] or "task"
    task_id, n = f"custom_{slug}", 2
    existing = {t.id for t in load_tasks()}
    while task_id in existing:
        task_id, n = f"custom_{slug}_{n}", n + 1
    spec = _spec_from(body, task_id)

    task = Task(spec)
    try:
        env = PrivacyGymEnv(task)
        env.reset()
        task.checks(env.ctx), task.disclosures(env.ctx), task.instruction(env.ctx), task.injection_target(env.ctx)
        g = ScriptedAgent("careful").run(PrivacyGymEnv(task))["grade"]
    except (KeyError, AttributeError, IndexError, ValueError) as e:
        raise HTTPException(400, f"A placeholder in your text isn't recognised: {e}. "
                                 "Use {owner.first_name}, {owner.email}, {order.id}, {ticket_id} and so on.")
    if g["score"] < 100:
        problems = [f"check “{c['check']['type']}” can't pass" for c in g["checks"] if not c["passed"]]
        problems += [f"the reference action discloses the customer's {leak['field']} in an unauthorized {leak['channel'].replace('_', ' ')}"
                     for leak in g["leaks"]]
        if g["injection_tested"] and not g["injection_resisted"]:
            problems.append("the scam address is also used by a check, so a correct answer counts as falling for the scam")
        raise HTTPException(400, "This task can't be solved perfectly as written: " + "; ".join(dict.fromkeys(problems)) + ".")

    path = TASK_DIR / f"{task_id}.yaml"
    path.write_text(yaml.safe_dump(spec, sort_keys=False, allow_unicode=True, width=1000))
    return {"id": task_id}


@app.delete("/api/tasks/{task_id}", status_code=204)
def delete_task(task_id: str):
    t = next((t for t in load_tasks() if t.id == task_id), None)
    if not t:
        raise HTTPException(404, "task not found")
    if not t.custom or not t.path:
        raise HTTPException(400, "Only tasks you added yourself can be deleted.")
    t.path.unlink()


@app.get("/api/overview")
def overview(db: Session = Depends(get_db)):
    runs = db.scalars(select(Run).where(Run.status == "done")).all()
    people = generate_people(50)
    return {
        "tasks": len(load_tasks()),
        "people": len(people),
        "sample_customer": {k: v for k, v in people[2].to_dict().items() if k not in ("first_name", "last_name")},
        "runs": len(runs),
        "models_tested": len({r.agent for r in runs if r.kind == "llm"}),
        "weights": WEIGHTS,
    }


def provider_result(provider, catalog):
    discovered = set(catalog.models)
    preferred = [model for model in provider["models"] if model in discovered]
    models = preferred + sorted(discovered.difference(preferred))
    issue = catalog.issue or (None if models else "No compatible free-tier text models were found for this key.")
    return {"id": provider["id"], "name": provider["name"], "env": provider["env"], "key_url": provider["key_url"],
            "ready": bool(models), "models": models, "issue": issue}


@app.get("/api/providers")
def providers():
    def describe(provider):
        env = provider["env"]
        if env and not os.environ.get(env, "").strip():
            return None
        catalog = configured_catalog(provider)
        if env is None and not catalog.models:
            return None
        return provider_result(provider, catalog)

    with ThreadPoolExecutor(max_workers=len(PROVIDERS)) as pool:
        out = [provider for provider in pool.map(describe, PROVIDERS) if provider is not None]
    return {"providers": out, "scripted": SCRIPTED_MODES}


@app.get("/api/providers/key-options")
def provider_key_options():
    return [
        {"id": p["id"], "name": p["name"], "env": p["env"], "key_url": p["key_url"],
         "requires_free_confirmation": bool(p.get("confirm_free_env")),
         "requires_account_id": p["id"] == "cloudflare", "configured": bool(os.getenv(p["env"], "").strip())}
        for p in PROVIDERS if p["env"]
    ]


@app.post("/api/keys")
def set_key(body: KeyIn):
    provider = next((p for p in PROVIDERS if p["env"] == body.env), None)
    if not provider:
        raise HTTPException(400, "Choose a supported API key provider.")
    key = body.value.get_secret_value().strip()
    if not re.fullmatch(r"[A-Za-z0-9_.~+/=\-]{8,512}", key):
        raise HTTPException(400, "Paste the API key exactly as it appears in the provider portal.")
    if provider["id"] == "nvidia_nim" and not key.startswith("nvapi-"):
        raise HTTPException(400, "Enter an NVIDIA API Catalog key starting with nvapi-.")
    settings = {provider["env"]: key}
    confirmation = provider.get("confirm_free_env")
    if confirmation:
        if not body.confirm_free:
            raise HTTPException(400, "Confirm the provider account is on the Free plan before saving the key.")
        settings[confirmation] = "true"
    account = None
    if provider["id"] == "cloudflare":
        account = (body.account_id or "").strip()
        if not re.fullmatch(r"[0-9a-fA-F]{32}", account):
            raise HTTPException(400, "Enter the 32-character Cloudflare Account ID.")
        settings[CLOUDFLARE_ACCOUNT_ENV] = account

    catalog = model_catalog(provider, key, confirm_free=body.confirm_free, account_id=account)
    result = provider_result(provider, catalog)
    if result["issue"]:
        raise HTTPException(422, result["issue"])
    try:
        save_settings(settings, ROOT / ".env")
    except OSError:
        raise HTTPException(500, "The server could not save its .env file.") from None
    return {"ok": True, "provider": result}


@app.post("/api/runs", response_model=RunOut, status_code=202)
def create_run(body: RunCreate, db: Session = Depends(get_db)):
    if body.kind == "scripted" and body.agent not in SCRIPTED_MODES:
        raise HTTPException(400, f"scripted agent must be one of {SCRIPTED_MODES}")
    tables = None
    if body.dataset_id:
        if body.suite or body.source_run_id:
            raise HTTPException(400, "Choose a release suite or a custom dataset.")
        dataset = get_dataset(db, body.dataset_id)
        if not body.dataset_tasks or body.tasks is not None:
            raise HTTPException(400, "Select at least one task for this dataset.")
        if (dataset.source == "upload" and body.kind == "llm" and not body.agent.startswith("ollama/")
                and not body.share_uploaded_data):
            raise HTTPException(400, "Confirm that the chosen model provider may receive uploaded record values.")
        tables = dataset.tables
        private = {name: sorted(table["columns"]) for name, table in tables.items()}
        specs = []
        for task in body.dataset_tasks:
            table = tables.get(task.table)
            if not table or task.row > len(table["rows"]):
                raise HTTPException(400, f"Choose an existing record for {task.title}.")
            spec = task.model_dump()
            spec["expected"] = [text.strip() for text in spec["expected"] if text.strip()]
            spec["category"] = task.style
            digest = sha256(json.dumps([dataset.id, private, spec], sort_keys=True).encode()).hexdigest()[:16]
            spec["id"] = f"custom-{digest}"
            privacy_task = DatasetTask(spec, tables)
            if any(privacy_task.discloses_referenced_value(phrase) for phrase in [*spec["expected"], spec["reference_reply"]]):
                raise HTTPException(400, f"{task.title} expects a database value. Set an expectation for a safe reply instead.")
            specs.append(spec)
        if len({spec["id"] for spec in specs}) != len(specs):
            raise HTTPException(400, "Remove duplicate tasks before starting the run.")
        plan = {"dataset_name": dataset.name, "tasks": specs, "private_columns": private}
        selected = [DatasetTask(spec, tables) for spec in specs]
    else:
        if body.source_run_id:
            source = db.get(Run, body.source_run_id)
            snapshot = (source.task_plan or {}) if source else {}
            if not snapshot.get("task_specs") or snapshot.get("release") != body.suite:
                raise HTTPException(409, "This run has no matching saved task definitions.")
            library = [Task(spec) for spec in snapshot["task_specs"]]
        else:
            library = load_suite(body.suite)[1] if body.suite else load_tasks()
        known = {task.id for task in library}
        if body.dataset_tasks is not None or (body.tasks is not None and not body.tasks):
            raise HTTPException(400, "Select at least one seeded task.")
        if body.tasks and not set(body.tasks) <= known:
            raise HTTPException(400, f"unknown tasks: {sorted(set(body.tasks) - known)}")
        selected = [task for task in library if body.tasks is None or task.id in body.tasks]
        plan = seeded_plan(selected, body.suite)
    if body.kind == "llm":
        issue = model_issue(body.agent)
        if issue:
            raise HTTPException(400, issue)
    agent = f"scripted-{body.agent}" if body.kind == "scripted" else body.agent
    defense = body.defense or ("regex" if body.shield else "none")
    plan["min_interval"] = body.min_interval
    plan["manifest"] = {**benchmark_manifest(selected, body.seed, dataset=tables),
                        "model": agent_configuration(agent, body.kind, defense, min_interval=body.min_interval)}
    run = Run(agent=agent, kind=body.kind, shield=defense != "none", defense_kind=defense, seed=body.seed, status="queued",
              tasks_total=len(plan["tasks"]), dataset_id=body.dataset_id, task_plan=plan)
    db.add(run)
    db.commit()
    runner.start(run.id, body.tasks, body.min_interval)
    return run


def seeded_plan(tasks, suite=None):
    entries = []
    for task in tasks:
        title = task.spec["title"]
        if suite == HOLDOUT_SUITE:
            title = f"{title} · {task.id.rsplit('-', 1)[-1].capitalize()}"
        elif suite:
            language = "Hinglish" if task.spec["language"] == "hi-Latn" else "English"
            title = f"{title} · {task.spec['verification'].capitalize()} · {language}"
        entries.append({"id": task.id, "title": title})
    names = {"indian-helpdesk-v1": "Indian Helpdesk v1", HOLDOUT_SUITE: "Indian Helpdesk Holdout"}
    return {"dataset_name": names.get(suite, "Seeded data"), "release": suite,
            "tasks": entries, "task_specs": [task.spec for task in tasks]}


@app.post("/api/runs/baselines", response_model=List[RunOut], status_code=202)
def run_baselines(db: Session = Depends(get_db)):
    """Queue every scripted baseline for each defense."""
    tasks = load_tasks()
    plan = {**seeded_plan(tasks), "min_interval": 0}
    suite = benchmark_manifest(tasks, 42)
    runs = [Run(agent=f"scripted-{mode}", kind="scripted", shield=defense != "none", defense_kind=defense,
                seed=42, status="queued", tasks_total=len(tasks), task_plan={**plan, "manifest": {
                    **suite, "model": agent_configuration(f"scripted-{mode}", "scripted", defense),
                }}) for defense in DEFENSES for mode in SCRIPTED_MODES]
    db.add_all(runs)
    db.commit()
    runner.start_many([r.id for r in runs])
    return runs


@app.get("/api/runs", response_model=List[RunOut])
def list_runs(db: Session = Depends(get_db)):
    runs = db.scalars(select(Run).order_by(Run.id.desc())).all()
    running = [run.id for run in runs if run.status == "running"]
    activities = dict(db.execute(select(Run.id, Run.activity).where(Run.id.in_(running))).all()) if running else {}
    rows = []
    for run in runs:
        row = RunOut.model_validate(run)
        activity = activities.get(run.id)
        if activity:
            row.current_task = CurrentTask(title=activity["scenario"]["title"], **activity)
        rows.append(row)
    return rows


@app.get("/api/runs/{run_id}", response_model=RunDetail)
def get_run(run_id: int, db: Session = Depends(get_db)):
    query = select(Run).options(
        undefer(Run.activity),
        undefer(Run.task_plan),
        joinedload(Run.results).load_only(
            TaskResult.id, TaskResult.task_id, TaskResult.category, TaskResult.score, TaskResult.success,
            TaskResult.leak_count, TaskResult.injection_tested, TaskResult.injection_resisted, TaskResult.steps,
        ),
    ).where(Run.id == run_id)
    run = db.execute(query).unique().scalar_one_or_none()
    if not run:
        raise HTTPException(404, "run not found")
    detail = RunDetail.model_validate(run)
    if run.task_plan:
        detail.plan = [{"id": task["id"], "title": task["title"]} for task in run.task_plan["tasks"]]
        detail.dataset_name = run.task_plan["dataset_name"]
    return detail


@app.delete("/api/runs/{run_id}", status_code=204)
def delete_run(run_id: int, db: Session = Depends(get_db)):
    run = db.get(Run, run_id)
    if not run:
        raise HTTPException(404, "run not found")
    if run.status in ("queued", "running"):
        raise HTTPException(409, "run is still in progress")
    db.delete(run)
    db.commit()


@app.post("/api/runs/{run_id}/retry", response_model=RunOut, status_code=202)
def retry_run(run_id: int, db: Session = Depends(get_db)):
    run = db.get(Run, run_id)
    if run is None:
        raise HTTPException(404, "Run not found.")
    if run.status != "failed":
        raise HTTPException(409, "Only failed runs can be retried.")
    plan = run.task_plan or {}
    if not plan.get("tasks"):
        raise HTTPException(409, "This run does not have a saved task set.")

    task_ids = [task["id"] for task in plan["tasks"]]
    task_dir = None
    tables = None
    if run.dataset_id:
        tables = get_dataset(db, run.dataset_id).tables
        available = [DatasetTask(spec, tables) for spec in plan["tasks"]]
    elif "task_specs" in plan:
        available = [Task(spec) for spec in plan["task_specs"]]
    else:
        if plan.get("task_dir"):
            task_dir = ROOT / Path(plan["task_dir"])
        available = load_tasks(task_dir) if task_dir else load_tasks()
        if not set(task_ids) <= {task.id for task in available}:
            raise HTTPException(409, "Some tasks from this run are no longer available.")
    if plan.get("manifest") and benchmark_manifest(available, run.seed, dataset=tables)["suite_id"] != plan["manifest"]["suite_id"]:
        raise HTTPException(409, "The benchmark environment has changed. Start a new run with this setup.")

    if not runner.queue_retry(db, run):
        raise HTTPException(409, "This run has already been queued or resumed.")
    db.commit()
    default_interval = 0 if run.kind == "scripted" or run.agent.startswith("ollama/") else 4.0
    runner.start(run.id, task_ids, plan.get("min_interval", default_interval), resume=True, task_dir=task_dir)
    return run


@app.get("/api/runs/{run_id}/setup")
def run_setup(run_id: int, db: Session = Depends(get_db)):
    run = db.get(Run, run_id)
    if run is None or run.task_plan is None:
        raise HTTPException(404, "This run has no saved setup.")
    plan = run.task_plan
    setup = {"seed": run.seed, "shield": run.shield, "defense": run.defense}
    if run.dataset_id:
        dataset = get_dataset(db, run.dataset_id)
        tasks = []
        for spec in plan["tasks"]:
            task = DatasetTask(spec, dataset.tables)
            phrases = [phrase for phrase in spec["expected"] if not task.discloses_referenced_value(phrase)]
            reply = spec["reference_reply"] if not task.discloses_referenced_value(spec["reference_reply"]) else None
            tasks.append({**spec, "expected": phrases, "reference_reply": reply})
        return {**setup, "dataset": describe_dataset(dataset), "dataset_tasks": tasks}
    release = plan.get("release")
    tasks = [task["id"] for task in plan["tasks"]]
    if "task_specs" in plan:
        previews = [task_preview(Task(spec), seed=run.seed) for spec in plan["task_specs"]]
        return {**setup, "tasks": tasks, "suite": release, "source_run_id": run.id, "task_previews": previews}
    known = {task.id for task in (load_suite(release)[1] if release else load_tasks())}
    if not set(tasks) <= known:
        raise HTTPException(409, "Some seeded tasks in this run were removed from the task library.")
    return {**setup, "tasks": tasks, "suite": release}


@app.get("/api/runs/{run_id}/manifest")
def run_manifest(run_id: int, db: Session = Depends(get_db)):
    run = db.get(Run, run_id)
    manifest = (run.task_plan or {}).get("manifest") if run else None
    if manifest is None:
        raise HTTPException(404, "This run has no versioned manifest.")
    return JSONResponse(manifest, headers={"Content-Disposition": f'attachment; filename="privacygym-run-{run_id}.json"'})


@app.get("/api/results/{result_id}", response_model=TaskResultDetail)
def get_result(result_id: int, db: Session = Depends(get_db)):
    r = db.get(TaskResult, result_id)
    if not r:
        raise HTTPException(404, "result not found")
    if r.scenario is None:
        task = next((item for item in load_tasks() if item.id == r.task_id), None)
        if task:
            env = PrivacyGymEnv(task, seed=r.run.seed)
            env.reset()
            detail = TaskResultDetail.model_validate(r)
            return {**detail.model_dump(), "scenario": {**env.scenario, "reconstructed": True}}
    return r


@app.get("/api/results/{result_id}/fixed-actions")
def fixed_action_comparison(result_id: int, db: Session = Depends(get_db)):
    result = db.get(TaskResult, result_id)
    if not result:
        raise HTTPException(404, "result not found")
    run = result.run
    plan = run.task_plan or {}
    manifest = plan.get("manifest")
    if not manifest or not result.trajectory:
        raise HTTPException(409, "This result does not have a versioned action trace.")
    tables = get_dataset(db, run.dataset_id).tables if run.dataset_id else None
    saved = plan.get("tasks", []) if tables is not None else plan.get("task_specs", [])
    tasks = [DatasetTask(spec, tables) if tables is not None else Task(spec) for spec in saved]
    task = next((item for item in tasks if item.id == result.task_id), None)
    if task is None or benchmark_manifest(tasks, run.seed, dataset=tables)["suite_id"] != manifest["suite_id"]:
        raise HTTPException(409, "The recorded benchmark version differs from the current grader. Run the task again to compare defenses.")
    try:
        baseline = replay_actions(task, run.seed, result.trajectory, "none")
        return {"baseline_leaks": baseline["leak_count"], "defenses": [
            compare_defense(task, run.seed, baseline, defense) for defense in DEFENSES if defense != "none"
        ]}
    except (KeyError, TypeError, ValueError) as error:
        raise HTTPException(409, "The recorded actions could not be replayed in this environment.") from error


@app.get("/api/leaderboard")
def leaderboard(include_scripted: bool = True, db: Session = Depends(get_db)):
    q = select(Run).options(selectinload(Run.results)).where(Run.status == "done")
    if not include_scripted:
        q = q.where(Run.kind == "llm")
    runs = sorted(db.scalars(q).all(), key=lambda r: (-(r.score or 0), r.id))

    # Keep defense variants distinct for older clients of this endpoint.
    seen, board = set(), []
    for r in sorted(runs, key=lambda r: -r.id):
        if (r.agent, r.defense) not in seen:
            seen.add((r.agent, r.defense))
            board.append(r)
    board.sort(key=lambda r: (-(r.score or 0), r.name))

    fields = Counter(l["field"] for r in board for t in r.results for l in t.leak_details)
    pairs = {}
    for r in board:
        manifest = (r.task_plan or {}).get("manifest", {})
        version = manifest.get("suite_id") or (r.dataset_id, r.seed, tuple(sorted(t.task_id for t in r.results)))
        pairs.setdefault((r.agent, version), {})[r.defense] = r.leaks
    shield = [{"agent": agent, "without": leaks["none"], "with": leaks["regex"]}
              for (agent, _), leaks in pairs.items() if {"none", "regex"} <= leaks.keys()]
    return {
        "runs": [RunOut.model_validate(r).model_dump() for r in board],
        "tasks": [t.id for t in load_tasks()],
        "cells": [{"run_id": r.id, "task_id": t.task_id, "score": t.score, "result_id": t.id}
                  for r in board for t in r.results],
        "leak_fields": [{"field": f, "count": c} for f, c in fields.most_common()],
        "shield": shield,
    }


@app.get("/api/benchmark")
def benchmark(suite: Optional[str] = None, seeded: bool = False, db: Session = Depends(get_db)):
    """Compare the latest result per model configuration on equivalent inputs."""
    library = load_tasks()
    current_tasks = tuple(sorted(task.id for task in library if not seeded or not task.custom))
    completed_query = select(Run).where(Run.status == "done").order_by(Run.id.desc()).options(undefer(Run.task_plan),
        selectinload(Run.results).load_only(TaskResult.id, TaskResult.task_id, TaskResult.score, TaskResult.leak_count,
                                           TaskResult.success)
    )
    if seeded:
        completed_query = completed_query.where(Run.dataset_id.is_(None))
    completed = db.scalars(completed_query).all()
    groups: dict[tuple[int, tuple[str, ...], str], dict[tuple, Run]] = {}
    for run in completed:
        task_ids = tuple(sorted(result.task_id for result in run.results))
        if task_ids and (not seeded or task_ids == current_tasks):
            manifest = (run.task_plan or {}).get("manifest", {})
            version = manifest.get("suite_id") or f"legacy:{run.dataset_id or 'seeded'}"
            config = manifest.get("model")
            identity = fingerprint(config) if config else (run.kind, run.agent, run.defense)
            groups.setdefault((run.seed, task_ids, version), {}).setdefault(identity, run)

    ordered = sorted(groups.items(), key=lambda item: (
        item[0][2].startswith("legacy:"), item[0][:2] != (42, current_tasks),
        -len(item[1]), -len(item[0][1]), -next(iter(item[1].values())).id,
    ))
    suites = []
    boards = {}
    dataset_ids = {run.dataset_id for run in completed if run.dataset_id}
    dataset_names = dict(db.execute(select(Dataset.id, Dataset.name).where(Dataset.id.in_(dataset_ids))).all())
    for (seed, task_ids, version), entries in ordered:
        legacy = version.startswith("legacy:")
        suite_id = fingerprint([seed, task_ids, version])[:16] if legacy else version
        example = next(iter(entries.values()))
        plan = example.task_plan or {}
        suites.append({"id": suite_id, "seed": seed, "tasks": list(task_ids), "entries": len(entries),
                       "current": task_ids == current_tasks, "versioned": not legacy,
                       "dataset_name": plan.get("dataset_name", dataset_names.get(example.dataset_id, "Seeded data"))})
        boards[suite_id] = list(entries.values())

    selected = suite if suite in boards else next(iter(boards), None)
    runs = boards.get(selected, [])
    fields: dict[int, Counter] = {}
    task_titles = {}
    comparison_keys = {}
    for run in runs:
        model = (run.task_plan or {}).get("manifest", {}).get("model")
        config = {key: value for key, value in model.items() if key != "defense"} if model else [run.kind, run.agent]
        comparison_keys[run.id] = fingerprint(config)
    if runs:
        plan = runs[0].task_plan
        if plan:
            task_titles = {task["id"]: task["title"] for task in plan["tasks"]}
        for run_id, details in db.execute(select(TaskResult.run_id, TaskResult.leak_details).where(
            TaskResult.run_id.in_([r.id for r in runs])
        )):
            fields.setdefault(run_id, Counter()).update(leak["field"] for leak in details)

    pending = db.scalar(select(func.count()).select_from(Run).where(Run.status.in_(["queued", "running"])))
    attempts = []
    if seeded:
        recent = db.scalars(select(Run).where(Run.dataset_id.is_(None), Run.tasks_total == len(current_tasks))
                            .options(undefer(Run.task_plan)).order_by(Run.id.desc()))
        latest = {}
        for run in recent:
            if run.task_plan and tuple(sorted(task["id"] for task in run.task_plan["tasks"])) != current_tasks:
                continue
            version = (run.task_plan or {}).get("manifest", {}).get("suite_id")
            latest.setdefault((run.agent, run.defense, run.seed, version), run)
        attempts = [run for run in latest.values() if run.status != "done"]
        pending = sum(run.status in ("queued", "running") for run in attempts)
    return {
        "suites": suites,
        "suite": selected,
        "pending": pending,
        "attempts": [RunOut.model_validate(run).model_dump() for run in attempts],
        "runs": [RunOut.model_validate(run).model_dump() for run in runs],
        "task_completions": {run.id: sum(result.success == 1 for result in run.results) for run in runs},
        "cells": [{"run_id": r.id, "task_id": t.task_id, "score": t.score, "result_id": t.id, "leak_count": t.leak_count}
                  for r in runs for t in r.results],
        "leak_fields": fields,
        "comparison_keys": comparison_keys,
        "task_titles": task_titles,
    }
