"""Version the inputs that determine whether benchmark runs are comparable."""

import hashlib
import json
import platform
from functools import lru_cache
from importlib.metadata import version
from pathlib import Path

from privacygym.data import generate_people
from privacygym.env import MAX_STEPS

ROOT = Path(__file__).resolve().parent


def fingerprint(value):
    payload = json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(payload).hexdigest()


@lru_cache(maxsize=None)
def source_version(*paths):
    return fingerprint({path: (ROOT / path).read_text(encoding="utf-8") for path in paths})


def benchmark_manifest(tasks, seed, *, dataset=None):
    task_versions = {task.id: fingerprint(task.spec) for task in tasks}
    data = ([] if dataset is None else dataset)
    people = generate_people(50 if dataset is None else 1, seed)
    manifest = {
        "seed": seed,
        "task_versions": task_versions,
        "dataset_version": fingerprint({"records": data, "people": [person.to_dict() for person in people]}),
        "grader_version": source_version("grader.py", "policy.py", "tasks.py", "dataset_tasks.py"),
        "environment_version": source_version("data.py", "env.py", "world.py", "shield.py"),
        "harness_version": source_version("run.py", "agents/llm.py", "agents/scripted.py", "models.py"),
        "max_steps": MAX_STEPS,
        "runtime": {"python": platform.python_version(), "faker": version("Faker")},
    }
    return {**manifest, "suite_id": fingerprint(manifest)[:16]}


def agent_configuration(agent, kind, defense, *, cache=True, min_interval=None, retries=5, temperature=0.0,
                        request_timeout=None):
    config = {"id": agent, "kind": kind, "defense": defense}
    if kind == "llm":
        config.update(temperature=temperature, cache="enabled" if cache else "disabled",
                      min_interval_seconds=min_interval, retry_limit=retries, litellm=version("litellm"))
        if request_timeout is not None:
            config["request_timeout_seconds"] = request_timeout
    return config
