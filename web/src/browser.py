"""Runs one Session inside the visitor's browser (the no-server demo)."""
import json
import random

from monitor.session import Session

session = Session(random.randrange(1_000_000))
paused = False


def state():
    return json.dumps({**session.snapshot(), "paused": paused})


def tick(payments=2):
    if paused or session.finished:
        return None
    for _ in range(payments):
        session.step()
    return state()


def handle(text):
    """Apply one message from the dashboard, with the same checks as the server."""
    global paused
    try:
        message = json.loads(text)
        kind = message.get("type")
        if kind == "rules" and isinstance(message.get("values"), dict):
            session.set_rules(message["values"])
        elif kind == "review" and isinstance(message.get("id"), int):
            session.review(message["id"], message.get("verdict"))
        elif kind == "pause" and isinstance(message.get("paused"), bool):
            paused = message["paused"]
        else:
            raise ValueError("unknown message")
    except ValueError as error:
        return json.dumps({"type": "error", "text": str(error)})
    return state()
