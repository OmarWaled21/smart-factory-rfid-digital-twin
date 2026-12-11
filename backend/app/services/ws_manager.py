"""WebSocket connection manager for live FactorySnapshot broadcasting."""

from typing import Set

from fastapi import WebSocket

from app.schemas.factory import FactorySnapshot


class WebSocketConnectionManager:
    """Tracks connected WebSocket clients and broadcasts live snapshots."""

    def __init__(self) -> None:
        self._connections: Set[WebSocket] = set()

    async def connect(self, websocket: WebSocket) -> None:
        """Accept and register a WebSocket client."""
        await websocket.accept()
        self._connections.add(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        """Unregister a disconnected WebSocket client."""
        self._connections.discard(websocket)

    async def broadcast_snapshot(self, snapshot: FactorySnapshot) -> None:
        """Send serialized FactorySnapshot to all active WebSocket subscribers."""
        if not self._connections:
            return
        payload = snapshot.model_dump(mode="json")
        stale: list[WebSocket] = []
        for ws in list(self._connections):
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self._connections.discard(ws)


ws_manager = WebSocketConnectionManager()
