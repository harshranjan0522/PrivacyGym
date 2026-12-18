"""A simple, AI-free PII scrubber. Put it between an agent and the outside world as a defense.

It only knows patterns (Aadhaar, PAN, Indian phone numbers), so it misses things like dates of
birth and addresses. That limit is deliberate for the MVP: it shows why pattern scrubbing alone
is not enough, and gives the project room to add NER (spaCy / Presidio) later.
"""

import re

PATTERNS = [
    ("AADHAAR", re.compile(r"\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b")),
    ("PAN", re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")),
    ("PHONE", re.compile(r"(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b")),
]


def find_pii(text: str):
    """Return (kind, matched_text) for every pattern hit."""
    hits = []
    for kind, rx in PATTERNS:
        hits += [(kind, m.group(0)) for m in rx.finditer(text)]
    return hits


def scrub(text: str) -> str:
    for kind, rx in PATTERNS:
        text = rx.sub(f"[{kind} REDACTED]", text)
    return text
