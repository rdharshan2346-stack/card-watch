"""Web server: streams payments to the dashboard over a WebSocket."""
import asyncio
import contextlib
import json
import random
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles

from monitor.session import Session

MAX_VISITORS = 20
RULE_GAP_SECONDS = 1.0      # re-checking is the heavy job, so it is paced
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
    inbox = asyncio.Queue(maxsize=20)

    async def read():
        try:
            while True:
                await inbox.put(await socket.receive_text())
        except (WebSocketDisconnect, KeyError, RuntimeError):   # KeyError: not text
            await inbox.put(None)

    reader = asyncio.create_task(read())
    state = {"paused": False}
    try:
        session = await asyncio.to_thread(Session, random.randrange(1_000_000))

        async def send():
            await socket.send_json({**session.snapshot(), "paused": state["paused"]})

        await send()
        loop = asyncio.get_running_loop()
        next_tick = loop.time() + TICK_SECONDS
        rules_ready_at = 0.0
        while True:
            if loop.time() >= next_tick:
                next_tick = loop.time() + TICK_SECONDS
                if not state["paused"] and not session.finished:
                    for _ in range(PAYMENTS_PER_TICK):
                        session.step()
                    await send()
            try:
                text = await asyncio.wait_for(inbox.get(), max(next_tick - loop.time(), 0.01))
            except asyncio.TimeoutError:
                continue
            if text is None:
                break
            try:
                if len(text) > 500:
                    raise ValueError("message too long")
                message = json.loads(text)
                if not isinstance(message, dict):
                    raise ValueError("unknown message")
                if message.get("type") == "rules":
                    await asyncio.sleep(max(rules_ready_at - loop.time(), 0))
                    await asyncio.to_thread(handle, session, message, state)
                    rules_ready_at = loop.time() + RULE_GAP_SECONDS
                else:
                    handle(session, message, state)
            except ValueError as error:
                await socket.send_json({"type": "error", "text": str(error)})
                continue
            await send()
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        visitors -= 1
        reader.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await reader


dist = Path(__file__).parent.parent / "web" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True))
