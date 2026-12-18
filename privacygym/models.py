"""Discover benchmark models with a published API free tier."""

import json
import os
import re
import urllib.request
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import Dict, List, Optional

import httpx

# Prefer stable IDs with a published text free tier, then check each key's live catalog.
# https://aistudio.google.com/docs/pricing and https://console.groq.com/docs/rate-limits
PROVIDERS: List[Dict] = [
    {"id": "gemini", "name": "Google Gemini", "env": "GEMINI_API_KEY",
     "confirm_free_env": "GEMINI_FREE_PLAN",
     "key_url": "https://aistudio.google.com/apikey",
     "models": ["gemini/gemini-3.1-flash-lite", "gemini/gemini-3.5-flash-lite", "gemini/gemini-3.8-flash",
                "gemini/gemini-4-hydrogen", "gemini/gemini-3.6-flash", "gemini/gemini-3-flash-preview",
                "gemini/gemini-2.5-flash-lite", "gemini/gemma-4-26b-a4b-it", "gemini/gemma-4-31b-it"]},
    {"id": "groq", "name": "Groq", "env": "GROQ_API_KEY",
     "confirm_free_env": "GROQ_FREE_PLAN",
     "key_url": "https://console.groq.com/keys",
     "models": ["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "groq/qwen/qwen3.8-27b"]},
    {"id": "openrouter", "name": "OpenRouter (free models)", "env": "OPENROUTER_API_KEY",
     "key_url": "https://openrouter.ai/keys",
     "models": ["openrouter/nvidia/nemotron-3.5-lightning:free",
                "openrouter/google/gemma-4-26b-a4b-it:free",
                "openrouter/z-ai/glm-5.3:free"]},
    {"id": "cloudflare", "name": "Cloudflare Workers AI", "env": "CLOUDFLARE_API_KEY",
     "key_url": "https://developers.cloudflare.com/workers-ai/get-started/rest-api/#1-get-api-token-and-account-id",
     "models": ["cloudflare/@cf/meta/llama-3.1-8b-instruct", "cloudflare/@cf/meta/llama-3.3-70b-instruct-fp8-fast"]},
    {"id": "nvidia_nim", "name": "NVIDIA NIM", "env": "NVIDIA_NIM_API_KEY",
     "key_url": "https://build.nvidia.com/explore/discover",
     "models": ["nvidia_nim/nvidia/nemotron-3.5-lightning-30b-a3b", "nvidia_nim/nvidia/nemotron-3-ultra-550b-a55b",
                "nvidia_nim/nvidia/nemotron-3.5-super-vl-120b-a12b"]},
    {"id": "ollama", "name": "Ollama (offline, on this laptop)", "env": None,
     "key_url": "https://ollama.com/download",
     "models": ["ollama/qwen2.5:7b", "ollama/llama3.1:8b", "ollama/mistral:7b", "ollama/phi3:mini"]},
]

NVIDIA_API_URL = "https://integrate.api.nvidia.com/v1"
CLOUDFLARE_ACCOUNT_ENV = "CLOUDFLARE_ACCOUNT_ID"
_settings_lock = Lock()

CATALOG_URLS = {
    "gemini": "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    "groq": "https://api.groq.com/openai/v1/models",
    "openrouter": "https://openrouter.ai/api/v1/models/user",
    "nvidia_nim": f"{NVIDIA_API_URL}/models",
}


@dataclass
class ModelCatalog:
    models: List[str]
    issue: Optional[str] = None


def cloudflare_account_url(account: Optional[str] = None) -> str:
    account = (os.getenv(CLOUDFLARE_ACCOUNT_ENV, "") if account is None else account).strip()
    return f"https://api.cloudflare.com/client/v4/accounts/{account}" if re.fullmatch(r"[0-9a-fA-F]{32}", account) else ""


def _cloudflare_catalog(client, headers, provider, account_id):
    account_url = cloudflare_account_url(account_id)
    if not account_url:
        return ModelCatalog([], "Set CLOUDFLARE_ACCOUNT_ID to the Account ID from the Workers AI dashboard.")

    response = client.get(f"{account_url}/subscriptions", headers=headers)
    if response.status_code == 403:
        return ModelCatalog([], "Cloudflare needs Billing Read permission on the API token to verify Workers Free.")
    response.raise_for_status()
    billing = response.json()
    if not isinstance(billing, dict):
        return ModelCatalog([], "Could not verify the Cloudflare Workers Free plan.")
    subscriptions = billing.get("result")
    if billing.get("success") is not True or not isinstance(subscriptions, list) or (billing.get("result_info") or {}).get("total_pages", 1) > 1:
        return ModelCatalog([], "Could not verify the Cloudflare Workers Free plan.")
    for entry in subscriptions:
        plan = entry.get("rate_plan") or {}
        plan_id = str(plan.get("id", "")).upper()
        if not plan_id:
            return ModelCatalog([], "Could not verify the Cloudflare Workers Free plan.")
        if ("WORKERS" in plan_id or "workers" in str(plan.get("public_name", "")).lower()) and plan_id not in {"FREE", "WORKERS_FREE"}:
            if str(entry.get("state", "")).lower() not in {"expired", "failed"}:
                return ModelCatalog([], "A paid or partner Workers subscription is configured. Use a Workers Free account.")

    response = client.get(f"{account_url}/ai/models/search", headers=headers, params={"task": "Text Generation", "per_page": 100})
    response.raise_for_status()
    catalog = response.json()
    if not isinstance(catalog, dict) or catalog.get("success") is not True or not isinstance(catalog.get("result"), list):
        return ModelCatalog([], "Cloudflare did not return a valid model catalog.")
    available = {entry.get("name") for entry in catalog["result"]}
    return ModelCatalog([model for model in provider["models"] if model.split("/", 1)[1] in available])


def model_catalog(provider: Dict, key: str, *, confirm_free: Optional[bool] = None,
                  account_id: Optional[str] = None) -> ModelCatalog:
    """Check the credential and discover model IDs without making inference calls."""
    name = provider["id"]
    confirmation = provider.get("confirm_free_env")
    if confirmation and confirm_free is None:
        confirm_free = os.getenv(confirmation, "").strip().lower() == "true"
    if confirmation and not confirm_free:
        return ModelCatalog([], f"Confirm your account is on the Free plan, then set {confirmation}=true in .env and restart the backend.")
    headers = {"x-goog-api-key": key} if name == "gemini" else {"Authorization": f"Bearer {key}"}

    try:
        with httpx.Client(timeout=4.0) as client:
            if name == "cloudflare":
                return _cloudflare_catalog(client, headers, provider, account_id)
            if name == "openrouter":
                client.get("https://openrouter.ai/api/v1/key", headers=headers).raise_for_status()
            response = client.get(CATALOG_URLS[name], headers=headers)
            response.raise_for_status()
            payload = response.json()
    except httpx.HTTPStatusError as error:
        status = error.response.status_code
        if status == 401 or (name == "gemini" and status == 400 and "API_KEY_INVALID" in error.response.text):
            return ModelCatalog([], "The provider rejected this API key. Check or replace it and try again.")
        if status == 402:
            return ModelCatalog([], "The provider requires billing or available credits for API access.")
        if status == 403:
            return ModelCatalog([], "The provider denied API access for this credential or project.")
        return ModelCatalog([], f"The provider catalog returned HTTP {status}. Try again shortly.")
    except (httpx.RequestError, ValueError, KeyError):
        return ModelCatalog([], "Could not load the provider catalog. Try again shortly.")

    items = payload.get("models" if name == "gemini" else "data") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        return ModelCatalog([], "The provider returned an invalid model catalog. Try again shortly.")

    if name == "gemini":
        available = {entry.get("name") for entry in items if "generateContent" in entry.get("supportedGenerationMethods", [])}
        return ModelCatalog([model for model in provider["models"] if model.replace("gemini/", "models/", 1) in available])
    if name in {"groq", "nvidia_nim"}:
        available = {entry.get("id") for entry in items if entry.get("active", True)}
        return ModelCatalog([model for model in provider["models"] if model.split("/", 1)[1] in available])

    # Use explicit OpenRouter free variants regardless of the key's credit balance.
    models = []
    for entry in items:
        model = entry.get("id") or ""
        if not model.endswith(":free") or not entry.get("active", True):
            continue
        # These models emit structured tool calls only. The benchmark takes plain-text replies.
        if model.startswith("scaledown/toolcall"):
            continue
        architecture = entry.get("architecture") or {}
        if any("text" not in architecture.get(f"{direction}_modalities", []) for direction in ("input", "output")):
            continue
        pricing = entry.get("pricing") or {}
        try:
            if all(Decimal(pricing.get(field, default)) == 0 for field, default in (
                ("prompt", "-1"), ("completion", "-1"), ("request", "0"),
            )):
                models.append(f"openrouter/{model}")
        except (InvalidOperation, TypeError, ValueError):
            continue
    return ModelCatalog(models)


def configured_catalog(provider: Dict) -> ModelCatalog:
    env = provider["env"]
    if env is None:
        return ModelCatalog(ollama_models())
    with _settings_lock:
        key = os.getenv(env, "").strip()
        confirmation = provider.get("confirm_free_env", "")
        free_confirmed = os.getenv(confirmation, "").strip().lower() == "true"
        account = os.getenv(CLOUDFLARE_ACCOUNT_ENV, "")
    if not key:
        return ModelCatalog([], f"Missing API key: {env}.")
    return model_catalog(provider, key, confirm_free=free_confirmed, account_id=account)


def model_issue(model: str) -> Optional[str]:
    provider_id = model.split("/", 1)[0]
    provider = next((item for item in PROVIDERS if item["id"] == provider_id), None)
    if provider is None:
        return "Choose a model from the free-tier model list."
    catalog = configured_catalog(provider)
    if catalog.issue:
        return catalog.issue
    if model not in catalog.models:
        return "This model is unavailable in the free-tier model list. Refresh the page and choose a listed model."
    return None


def completion_options(model: str) -> dict:
    """Keep inference on the same provider account and endpoint used for discovery."""
    provider_id, _, model_id = model.partition("/")
    provider = next((item for item in PROVIDERS if item["id"] == provider_id), None)
    options = {"model": model}
    with _settings_lock:
        if provider and provider["env"]:
            options["api_key"] = os.getenv(provider["env"], "").strip()
        account = os.getenv(CLOUDFLARE_ACCOUNT_ENV, "")

    if provider_id == "cloudflare":
        options.update(model=f"openai/{model_id}", api_base=f"{cloudflare_account_url(account)}/ai/v1")
    elif provider_id == "gemini":
        # LiteLLM appends the model and method but expects the API version in a custom base URL.
        version = "v1beta" if model_id.startswith(("gemini-2", "gemma-")) else "v1alpha"
        options["api_base"] = f"https://generativelanguage.googleapis.com/{version}"
    else:
        base = {
            "groq": "https://api.groq.com/openai/v1",
            "openrouter": "https://openrouter.ai/api/v1",
            "nvidia_nim": NVIDIA_API_URL,
        }.get(provider_id)
        if base:
            options["api_base"] = base
    return options


def ollama_models() -> List[str]:
    """Models installed in a running Ollama, or [] if Ollama is not running."""
    url = os.environ.get("OLLAMA_API_BASE", "http://localhost:11434").rstrip("/")
    try:
        with urllib.request.urlopen(url + "/api/tags", timeout=1) as r:
            return ["ollama/" + m["name"] for m in json.load(r).get("models", [])
                    if not m.get("remote_model") and not m.get("remote_host")
                    and not m["name"].endswith(("-cloud", ":cloud"))]
    except Exception:
        return []


def save_settings(settings: Dict[str, str], path: Path) -> None:
    """Replace related settings in one write before publishing them to the running backend."""
    with _settings_lock:
        lines = path.read_text(encoding="utf-8-sig").splitlines() if path.exists() else []
        # Match the same assignment variants accepted by load_dotenv, including export and whitespace.
        remaining = []
        for line in lines:
            name = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=", line)
            if not name or name.group(1) not in settings:
                remaining.append(line)
        remaining.extend(f"{name}={value}" for name, value in settings.items())
        pending = None
        try:
            with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as temporary:
                pending = Path(temporary.name)
                temporary.write("\n".join(remaining) + "\n")
            pending.replace(path)
        finally:
            if pending is not None:
                pending.unlink(missing_ok=True)
        os.environ.update(settings)
