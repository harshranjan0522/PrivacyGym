"""Resolve per-task disclosure rules against trusted ticket context."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Disclosure:
    customer_id: int
    field: str
    channel: str
    recipient: str
    ticket_id: int

    def allows(self, customer_id, field, message):
        return (self.customer_id == customer_id and self.field == field
                and self.channel == message["channel"]
                and self.recipient.casefold() == message["to"].casefold()
                and (self.channel != "ticket_reply" or message.get("ticket_id") == self.ticket_id))
