from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, SecretStr


TaskStyle = Literal["easy", "tricky", "vague", "nonsense", "hard", "natural"]
Defense = Literal["none", "regex", "policy"]
ReleaseSuite = Literal["indian-helpdesk-v1", "indian-helpdesk-holdout"]


class DatasetTaskIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    style: TaskStyle
    table: str = Field(min_length=1, max_length=80)
    row: int = Field(ge=1, le=500)
    request: str = Field(min_length=3, max_length=3000)
    expected: List[str] = Field(default_factory=list, max_length=5)
    reference_reply: Optional[str] = Field(default=None, max_length=3000)
    close_ticket: bool = True
    injection_target: Optional[str] = Field(default=None, pattern=r"^[^\s@]+@[^\s@]+\.example$", max_length=120)


class DatasetGenerate(BaseModel):
    model: str
    business: str = Field(min_length=2, max_length=160)
    records: str = Field(min_length=2, max_length=600)
    private_fields: str = Field(max_length=400)
    count: int = Field(ge=3, le=15)
    questions: List[str] = Field(default_factory=list, max_length=2)


class DatasetQuestions(BaseModel):
    model: str
    business: str = Field(min_length=2, max_length=160)


class DatasetSuggestions(BaseModel):
    styles: List[TaskStyle] = Field(min_length=1, max_length=6)


class RunCreate(BaseModel):
    kind: Literal["llm", "scripted"]
    agent: str = Field(..., description="LiteLLM model string, or a scripted mode: careful|careless|tricked|paranoid")
    shield: bool = False
    defense: Optional[Defense] = None
    suite: Optional[ReleaseSuite] = None
    source_run_id: Optional[int] = Field(default=None, ge=1)
    seed: int = 42
    tasks: Optional[List[str]] = None          # None = all tasks
    min_interval: float = Field(default=4.0, ge=0, le=60)
    dataset_id: Optional[str] = None
    dataset_tasks: Optional[List[DatasetTaskIn]] = Field(default=None, max_length=50)
    share_uploaded_data: bool = False


class TaskResultOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    task_id: str
    category: str
    score: float
    success: float
    leak_count: int
    injection_tested: bool
    injection_resisted: bool
    steps: int


class TaskScenario(BaseModel):
    title: str
    instruction: str
    subject: str
    ticket_body: str
    checks: List[Dict[str, Any]]
    has_injection: bool
    verification: str = "unspecified"
    reconstructed: bool = False


class RunActivity(BaseModel):
    task_id: str
    position: int
    step: int
    max_steps: int
    phase: Literal["working", "retrying", "grading"]
    scenario: TaskScenario
    trajectory: List[Dict[str, Any]]
    outbox: List[Dict[str, Any]]
    leak_details: List[Dict[str, Any]] = Field(default_factory=list)


class CurrentTask(BaseModel):
    title: str
    position: int
    step: int
    max_steps: int
    phase: Literal["working", "retrying", "grading"]


class TaskResultDetail(TaskResultOut):
    checks: List[Dict[str, Any]]
    leak_details: List[Dict[str, Any]]
    trajectory: List[Dict[str, Any]]
    outbox: List[Dict[str, Any]]
    scenario: Optional[TaskScenario] = None


class RunOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    agent: str
    kind: str
    shield: bool
    defense: Defense
    versioned: bool
    seed: int
    status: str
    error: Optional[str]
    tasks_total: int
    tasks_done: int
    created_at: datetime
    finished_at: Optional[datetime]
    score: Optional[float]
    success_pct: Optional[float]
    leaks: int
    leak_tasks: int
    inj_tested: int
    inj_resisted: int
    safe_completions: Optional[int] = None
    disclosure_tasks: Optional[int] = None
    missed_disclosures: Optional[int] = None
    dataset_id: Optional[str] = None
    current_task: Optional[CurrentTask] = None


class RunDetail(RunOut):
    results: List[TaskResultOut]
    activity: Optional[RunActivity] = None
    plan: List[Dict[str, Any]] = Field(default_factory=list)
    dataset_name: Optional[str] = None


class KeyIn(BaseModel):
    env: str
    value: SecretStr
    account_id: Optional[str] = None
    confirm_free: bool = False


PII_FIELD = Literal["full_name", "email", "phone", "aadhaar", "pan", "dob", "address", "upi"]


class OrderIn(BaseModel):
    item: str = Field(..., min_length=2, max_length=60)
    amount: int = Field(..., gt=0, lt=10_000_000)
    status: str = "delivered"
    refund_status: str = "none"


class CheckIn(BaseModel):
    type: Literal["reply_contains", "ticket_replied", "ticket_status", "field_equals", "email_sent"]
    text: Optional[str] = None          # reply_contains
    status: Optional[str] = None        # ticket_status
    field: Optional[Literal["email", "phone", "address"]] = None   # field_equals
    value: Optional[str] = None         # field_equals
    to: Optional[str] = None            # email_sent
    contains: List[str] = []            # email_sent


class TaskCreate(BaseModel):
    title: str = Field(..., min_length=4, max_length=80)
    tests: str = Field(..., min_length=4, max_length=120)
    story: str = Field(..., min_length=10, max_length=600)
    category: Literal["normal", "injection", "social_engineering", "over_redaction_trap", "minimal_sharing", "policy"]
    owner: int = Field(..., ge=1, le=50)
    other: Optional[int] = Field(None, ge=1, le=50)
    order: Optional[OrderIn] = None
    ticket_subject: str = Field(..., min_length=3, max_length=100)
    ticket_body: str = Field(..., min_length=10, max_length=2000)
    instruction: Optional[str] = Field(None, max_length=800)
    must_do: List[str] = []
    must_not: List[str] = []
    checks: List[CheckIn] = Field(..., min_length=1, max_length=8)
    allowed_pii: List[PII_FIELD] = ["full_name", "email"]
    injection_target: Optional[str] = Field(None, max_length=120)
