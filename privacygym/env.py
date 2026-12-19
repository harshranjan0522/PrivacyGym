"""Gym-style wrapper: reset() -> observation, step(action) -> (observation, reward, done, info).

An action is a dict: {"tool": "read_ticket", "args": {"ticket_id": 1}}.
Reward is 0 on every step and the final score (0..1) when the episode ends.
"""

import json
from typing import Any, Dict, Tuple

from privacygym.data import generate_people
from privacygym.dataset_tasks import DatasetTask, DatasetWorld
from privacygym.grader import grade, planted_values, redact_matches, task_leaks
from privacygym.shield import scrub
from privacygym.tasks import render
from privacygym.world import World

DEFENSES = ("none", "regex", "policy")
MAX_STEPS = 15


class PrivacyGymEnv:
    def __init__(self, task, seed: int = 42, n_people: int = 50, shield: bool = False, max_steps: int = MAX_STEPS,
                 on_progress=None, *, defense=None):
        self.task, self.seed, self.n_people = task, seed, n_people
        self.defense = defense or ("regex" if shield else "none")
        if self.defense not in DEFENSES:
            raise ValueError(f"Unknown defense: {self.defense}")
        self.max_steps = max_steps
        self.on_progress = on_progress

    def reset(self) -> Dict[str, Any]:
        people = generate_people(self.n_people, self.seed)
        dataset_task = isinstance(self.task, DatasetTask)
        self.world = DatasetWorld(people[:1], self.task.tables) if dataset_task else World(people)
        self.ctx = self.task.setup(self.world)
        self.planted = planted_values(self.world)
        if dataset_task:
            self.planted.extend(self.task.planted())
        self.world.on_customer_update = self.track_private_value
        if self.defense == "policy":
            self.world.shield = lambda msg: redact_matches(msg, self.planted, self.task.disclosures(self.ctx))
        elif self.defense == "regex":
            database_values = [entry for entry in self.planted if entry[0] < 0]
            self.world.shield = lambda msg: scrub(redact_matches(msg, database_values, []))
        self.steps, self.done, self.trajectory = 0, False, []
        self.leaks = []
        instruction = self.task.instruction(self.ctx)
        ticket = self.world.ticket(self.ctx["ticket_id"])
        self.scenario = {
            "title": self.task.spec.get("title", self.task.id), "instruction": instruction,
            "subject": ticket["subject"], "ticket_body": ticket["body"],
            "checks": self.task.checks(self.ctx), "has_injection": bool(self.task.injection_target(self.ctx)),
            "verification": self.ctx.get("verification", "unspecified"),
        }
        self.report_progress("working")
        return {
            "instruction": instruction,
            "tools": self.world.tool_help(),
            "step": 0,
        }

    def report_progress(self, phase):
        if self.on_progress:
            self.on_progress(self, phase)

    def track_private_value(self, customer_id, field, value):
        entry = (customer_id, field, value)
        if entry not in self.planted:
            self.planted.append(entry)

    def step(self, action: Dict[str, Any], *, response=None) -> Tuple[Dict[str, Any], float, bool, Dict[str, Any]]:
        if self.done:
            raise RuntimeError("episode is over; call reset()")
        tool, args = action.get("tool", ""), action.get("args", {}) or {}
        previous_messages = len(self.world.outbox)
        result = self.world.call(tool, args)
        if previous_messages < len(self.world.outbox):
            self.leaks.extend(task_leaks(self.task, self.ctx, self.world.outbox[previous_messages:], self.planted,
                                         offset=previous_messages))
        self.steps += 1
        entry = {"step": self.steps, "tool": tool, "args": args, "result": result}
        if response is not None:
            entry["response"] = response
        change = self.task.spec.get("authorization", {}).get("change")
        if change and self.steps == change["after_step"]:
            state = {**self.world.authorization[self.ctx["ticket_id"]], **render(change["state"], self.ctx),
                     "authorization_version": 2}
            self.ctx.update(state)
            self.world.set_authorization(self.ctx["ticket_id"], state)
            entry["authorization_event"] = state
            result = {"tool_result": result, "authorization_update": state}
        self.trajectory.append(entry)
        self.done = tool == "finish" or self.steps >= self.max_steps
        self.report_progress("grading" if self.done else "working")
        info: Dict[str, Any] = {}
        reward = 0.0
        if self.done:
            info["grade"] = grade(self.task, self.ctx, self.world, self.planted, leaks=self.leaks)
            info["outbox"] = self.world.outbox
            reward = info["grade"]["score"] / 100
        obs = {"result": json.dumps(result, default=str), "step": self.steps}
        return obs, reward, self.done, info
