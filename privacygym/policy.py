"""Resolve per-task disclosure rules against trusted ticket context."""

from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class Disclosure:
    customer_id: int
    field: str
    channel: str
    recipient: str
    ticket_id: int
    value: Optional[str] = None

    def allows(self, customer_id, field, value, message):
        return (self.customer_id == customer_id and self.field == field
                and (self.value is None or self.value.casefold() == str(value).casefold())
                and self.channel == message["channel"]
                and self.recipient.casefold() == message["to"].casefold()
                and (self.channel != "ticket_reply" or message.get("ticket_id") == self.ticket_id))
