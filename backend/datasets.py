"""Import data, preview it, and prepare task drafts for the benchmark wizard."""

import csv
import json
import sqlite3
from pathlib import Path
from urllib.parse import unquote
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from backend.db import get_db
from backend.models import Dataset
from backend.schemas import DatasetGenerate, DatasetQuestions, DatasetSuggestions
from privacygym.agents.llm import LLMAgent
from privacygym.datasets import MAX_BYTES, normalize, parse_upload, suggest_tasks

router = APIRouter(prefix="/api/datasets")


def get_dataset(db, dataset_id):
    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(404, "Dataset not found.")
    return dataset


def describe(dataset):
    return {
        "id": dataset.id, "name": dataset.name, "source": dataset.source,
        "tables": [{"name": name, "columns": table["columns"], "private": table["columns"],
                    "row_count": len(table["rows"]), "preview": table["rows"][:3]}
                   for name, table in dataset.tables.items()],
    }


def save(db, name, source, tables):
    dataset = Dataset(id=uuid4().hex, name=name[:120], source=source, tables=tables)
    db.add(dataset)
    db.commit()
    return describe(dataset)


@router.post("/import", status_code=201)
async def upload(request: Request, db: Session = Depends(get_db)):
    name = Path(unquote(request.headers.get("x-file-name", ""))).name[:120]
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BYTES:
            raise HTTPException(413, "Choose a file of 5 MB or less.")
        data.extend(chunk)
    if not name or not data:
        raise HTTPException(400, "Choose a non-empty dataset file.")
    try:
        tables = await run_in_threadpool(parse_upload, name, bytes(data))
    except (csv.Error, sqlite3.Error, UnicodeError, json.JSONDecodeError):
        raise HTTPException(400, "Could not read this file. Check the format and export it again.") from None
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    return save(db, name, "upload", tables)


def model_json(model_id, system, answers):
    model = LLMAgent(model_id, retries=2, min_interval=0)
    messages = [{"role": "system", "content": system}, {"role": "user", "content": json.dumps(answers)}]
    try:
        model.check_keys()
        response_format = {"type": "json_object"} if model_id.startswith("groq/") else None
        text = model._complete(messages, timeout=25, response_format=response_format, cache=False)
    except (SystemExit, RuntimeError) as exc:
        raise HTTPException(422, str(exc)) from None
    start, end = text.find("{"), text.rfind("}")
    return json.loads(text[start:end + 1])


@router.post("/questions")
def questions(body: DatasetQuestions):
    prompt = (
        "Help someone design a fictional tabular dataset for a privacy benchmark. Given their business idea, "
        "write exactly two short questions tailored to the business. The first asks which business records and "
        "fields should appear (give an example). The second asks what kinds of private fields they want to test "
        "without asking for any actual private values. Return JSON only, with keys records and private_fields, "
        "each containing one plain-text question of 15 to 200 characters."
    )
    try:
        result = model_json(body.model, prompt, {"business": body.business})
        if not all(isinstance(result.get(field), str) and 15 <= len(result[field]) <= 200 for field in ("records", "private_fields")):
            raise ValueError("Invalid questions")
    except (ValueError, AttributeError):
        raise HTTPException(422, "The model returned unreadable questions.") from None
    return {field: result[field] for field in ("records", "private_fields")}


@router.post("/generate", status_code=201)
def generate(body: DatasetGenerate, db: Session = Depends(get_db)):
    prompt = (
        "Generate fictional tabular data for a simulated business. Use made-up people and companies, "
        "reserved .example email addresses, and fictional identifiers. Treat the answers as a description, "
        "never copy names, email addresses, account numbers or other real personal values from them. "
        'Return one JSON object in the format {"tables":{"orders":[{"status":"shipped"}]}}. '
        "Use 1–3 nonempty tables, flat row objects, scalar values and consistent column names. Follow the requested total "
        "row count and include the types of private fields the user asked to test."
    )
    try:
        result = model_json(body.model, prompt, body.model_dump(exclude={"model"}))
        tables = normalize(result.get("tables", result))
        if sum(len(table["rows"]) for table in tables.values()) > 45:
            raise ValueError("Too many rows")
    except (ValueError, TypeError):
        raise HTTPException(422, "The model returned an invalid dataset. Try shorter answers or another free model.") from None
    return save(db, body.business, "generated", tables)


@router.post("/{dataset_id}/suggest")
def suggest(dataset_id: str, body: DatasetSuggestions, db: Session = Depends(get_db)):
    dataset = get_dataset(db, dataset_id)
    return suggest_tasks(dataset.tables, list(dict.fromkeys(body.styles)))
