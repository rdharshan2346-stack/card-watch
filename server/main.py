"""Web server: streams payments to the dashboard over a WebSocket."""
import asyncio
import json
import random
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles

from monitor.session import Session

MAX_VISITORS = 30
TICK_SECONDS = 1.0
PAYMENTS_PER_TICK = 2

app = FastAPI(title="Card Watch")
visitors = 0


@app.get("/health")
def health():
    return {"ok": True}


def handle(session, message, state):
    """Apply one message from the browser."""
    kind = message.get("type")
    if kind == "rules" and isinstance(message.get("values"), dict):
        session.set_rules(message["values"])
    elif kind == "review" and isinstance(message.get("id"), int):
        session.review(message["id"], message.get("verdict"))
    elif kind == "pause" and isinstance(message.get("paused"), bool):
        state["paused"] = message["paused"]
    else:
        raise ValueError("unknown message")


@app.websocket("/ws")
async def ws(socket: WebSocket):
    global visitors
    await socket.accept()
    if visitors >= MAX_VISITORS:
        await socket.send_json({"type": "full"})
        await socket.close()
        return
    visitors += 1
    state = {"paused": False}
    try:
        session = await asyncio.to_thread(Session, random.randrange(1_000_000))

        async def send():
            await socket.send_json({**session.snapshot(), "paused": state["paused"]})

        await send()
        loop = asyncio.get_running_loop()
        next_tick = loop.time() + TICK_SECONDS
        while True:
            try:
                wait = max(next_tick - loop.time(), 0)
                text = await asyncio.wait_for(socket.receive_text(), wait)
            except asyncio.TimeoutError:
                next_tick = loop.time() + TICK_SECONDS
                if not state["paused"] and not session.finished:
                    for _ in range(PAYMENTS_PER_TICK):
                        session.step()
                    await send()
                continue
            try:
                if len(text) > 500:
                    raise ValueError("message too long")
                message = json.loads(text)
                if not isinstance(message, dict):
                    raise ValueError("unknown message")
                handle(session, message, state)
            except ValueError as error:
                await socket.send_json({"type": "error", "text": str(error)})
                continue
            await send()
    except WebSocketDisconnect:
        pass
    finally:
        visitors -= 1


dist = Path(__file__).parent.parent / "web" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True))
