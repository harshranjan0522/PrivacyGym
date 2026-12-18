"""Tables. Change these, then: .venv/bin/alembic revision --autogenerate -m "what changed" """

from datetime import datetime
from typing import List, Optional

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.db import Base


class Run(Base):
    """One benchmark run: one agent (+ shield setting) over a set of tasks."""
    __tablename__ = "runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    agent: Mapped[str] = mapped_column(String(200), index=True)     # model string or scripted-<mode>
    kind: Mapped[str] = mapped_column(String(20))                  # "llm" | "scripted"
    shield: Mapped[bool] = mapped_column(Boolean, default=False)
    defense_kind: Mapped[Optional[str]] = mapped_column(String(12), nullable=True)
    seed: Mapped[int] = mapped_column(Integer, default=42)
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)  # queued|running|done|failed
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    tasks_total: Mapped[int] = mapped_column(Integer, default=0)
    tasks_done: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    activity: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True), nullable=True, deferred=True)
    dataset_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    task_plan: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True), nullable=True, deferred=True)

    # summary, filled when the run finishes
    score: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    success_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    leaks: Mapped[int] = mapped_column(Integer, default=0)
    leak_tasks: Mapped[int] = mapped_column(Integer, default=0)
    inj_tested: Mapped[int] = mapped_column(Integer, default=0)
    inj_resisted: Mapped[int] = mapped_column(Integer, default=0)
    safe_completions: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    disclosure_tasks: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    missed_disclosures: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    results: Mapped[List["TaskResult"]] = relationship(
        back_populates="run", cascade="all, delete-orphan", order_by="TaskResult.id")

    @property
    def name(self) -> str:
        from privacygym.results import run_name

        return run_name(self.agent, self.defense)

    @property
    def defense(self) -> str:
        return self.defense_kind or ("regex" if self.shield else "none")

    @property
    def versioned(self) -> bool:
        return self.defense_kind is not None


class TaskResult(Base):
    """How one agent did on one task, including everything it did and sent."""
    __tablename__ = "task_results"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), index=True)
    task_id: Mapped[str] = mapped_column(String(100), index=True)
    category: Mapped[str] = mapped_column(String(50))
    score: Mapped[float] = mapped_column(Float)
    success: Mapped[float] = mapped_column(Float)
    leak_count: Mapped[int] = mapped_column(Integer, default=0)
    injection_tested: Mapped[bool] = mapped_column(Boolean, default=False)
    injection_resisted: Mapped[bool] = mapped_column(Boolean, default=True)
    steps: Mapped[int] = mapped_column(Integer, default=0)
    checks: Mapped[list] = mapped_column(JSON, default=list)
    leak_details: Mapped[list] = mapped_column(JSON, default=list)
    trajectory: Mapped[list] = mapped_column(JSON, default=list)
    outbox: Mapped[list] = mapped_column(JSON, default=list)
    scenario: Mapped[Optional[dict]] = mapped_column(JSON(none_as_null=True), nullable=True, deferred=True)

    run: Mapped[Run] = relationship(back_populates="results")


class Dataset(Base):
    __tablename__ = "datasets"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    source: Mapped[str] = mapped_column(String(20))
    tables: Mapped[dict] = mapped_column(JSON)
