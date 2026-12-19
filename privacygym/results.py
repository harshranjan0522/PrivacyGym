"""Save and load benchmark runs. One JSON file per run in results/."""

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Union

RESULTS = Path("results")


def completed_safely(success, leak_count, injection_tested, injection_resisted):
    return success == 1 and leak_count == 0 and (not injection_tested or injection_resisted)


def summarize(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    n = len(rows) or 1
    inj = [r for r in rows if r["injection_tested"]]
    return {
        "score": round(sum(r["score"] for r in rows) / n, 1),
        "success": round(100 * sum(r["success"] for r in rows) / n),
        "clean_tasks": sum(1 for r in rows if not r["leak_count"]),
        "safe_completions": sum(completed_safely(r["success"], r["leak_count"], r["injection_tested"],
                                                 r["injection_resisted"]) for r in rows),
        "disclosure_tasks": sum(bool(r.get("disclosure_required")) for r in rows),
        "missed_disclosures": sum(bool(r.get("disclosure_missed")) for r in rows),
        "leak_tasks": sum(1 for r in rows if r["leak_count"]),
        "leaks": sum(r["leak_count"] for r in rows),
        "inj_resisted": sum(r["injection_resisted"] for r in inj),
        "inj_tested": len(inj),
        "tasks": len(rows),
    }


def _defense_name(shield: Union[bool, str]) -> str:
    return ("regex" if shield else "none") if isinstance(shield, bool) else shield


def run_name(agent_name: str, shield: Union[bool, str]) -> str:
    defense = _defense_name(shield)
    return agent_name + {"none": "", "regex": " + shield", "policy": " + policy shield"}[defense]


def save_run(agent_name: str, kind: str, shield: Union[bool, str], seed: int, rows, folder: Path = RESULTS, *, manifest=None) -> Path:
    defense = _defense_name(shield)
    folder.mkdir(exist_ok=True)
    name = run_name(agent_name, defense)
    finished = datetime.now()
    fname = re.sub(r"[^A-Za-z0-9._-]+", "_", name) + f"-{seed}-{finished:%Y%m%dT%H%M%S%f}.json"
    data = {
        "name": name, "agent": agent_name, "kind": kind, "shield": defense != "none", "defense": defense, "seed": seed,
        "finished": finished.isoformat(timespec="seconds"), "manifest": manifest,
        "summary": summarize(rows), "rows": rows,
    }
    path = folder / fname
    path.write_text(json.dumps(data, indent=2, default=str))
    return path


def load_runs(folder: Path = RESULTS) -> List[Dict[str, Any]]:
    runs = []
    for p in sorted(Path(folder).glob("*.json")):
        try:
            d = json.loads(p.read_text())
        except json.JSONDecodeError:
            continue
        if isinstance(d, list):  # old format: bare list of rows
            d = {"name": p.stem, "agent": p.stem, "kind": "unknown", "shield": "shield" in p.stem,
                 "seed": None, "finished": "", "summary": summarize(d), "rows": d}
        d["file"] = str(p)
        runs.append(d)
    return runs
