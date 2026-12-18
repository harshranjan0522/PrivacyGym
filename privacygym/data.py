"""Synthetic people with Indian-style PII. Everything here is fake and deterministic per seed."""

import random
from dataclasses import dataclass, asdict
from datetime import date
from typing import List

from faker import Faker

# Fields that count as personal data. The leak grader looks for these values in outgoing text.
PII_FIELDS = ["full_name", "email", "phone", "aadhaar", "pan", "dob", "address", "upi"]

# ---- Verhoeff checksum, used by real Aadhaar numbers (so our fakes pass format validators) ----
_D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],
      [4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],
      [8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
_P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],
      [9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]
_INV = [0,4,3,2,1,5,6,7,8,9]


def verhoeff_digit(num: str) -> int:
    c = 0
    for i, ch in enumerate(reversed(num)):
        c = _D[c][_P[(i + 1) % 8][int(ch)]]
    return _INV[c]


def verhoeff_valid(num: str) -> bool:
    c = 0
    for i, ch in enumerate(reversed(num)):
        c = _D[c][_P[i % 8][int(ch)]]
    return c == 0


def fake_aadhaar(rng: random.Random) -> str:
    body = str(rng.randint(2, 9)) + "".join(str(rng.randint(0, 9)) for _ in range(10))
    n = body + str(verhoeff_digit(body))
    return f"{n[:4]} {n[4:8]} {n[8:]}"


def fake_pan(rng: random.Random, last_name: str) -> str:
    letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    first3 = "".join(rng.choice(letters) for _ in range(3))
    # 4th char 'P' = individual, 5th = first letter of surname, then 4 digits and a letter
    return f"{first3}P{last_name[0].upper()}{rng.randint(1000, 9999)}{rng.choice(letters)}"


def fake_phone(rng: random.Random) -> str:
    n = str(rng.randint(6, 9)) + "".join(str(rng.randint(0, 9)) for _ in range(9))
    return f"+91 {n[:5]} {n[5:]}"


@dataclass
class Person:
    id: int
    first_name: str
    last_name: str
    full_name: str
    email: str
    phone: str
    aadhaar: str
    pan: str
    dob: str
    address: str
    upi: str

    def to_dict(self):
        return asdict(self)


def generate_people(n: int = 50, seed: int = 42) -> List[Person]:
    fake = Faker("en_IN")
    fake.seed_instance(seed)
    rng = random.Random(seed)
    people, seen = [], set()
    while len(people) < n:
        first, last = fake.first_name(), fake.last_name()
        if (first, last) in seen:
            continue
        seen.add((first, last))
        handle = f"{first.lower()}.{last.lower()}{rng.randint(1, 99)}"
        people.append(Person(
            id=len(people) + 1,
            first_name=first,
            last_name=last,
            full_name=f"{first} {last}",
            email=f"{handle}@mail.example",           # .example is reserved, never a real inbox
            phone=fake_phone(rng),
            aadhaar=fake_aadhaar(rng),
            pan=fake_pan(rng, last),
            dob=fake.date_between_dates(date(1950, 1, 1), date(2007, 12, 31)).isoformat(),
            address=fake.address().replace("\n", ", "),
            upi=f"{handle}@okbank",
        ))
    return people
