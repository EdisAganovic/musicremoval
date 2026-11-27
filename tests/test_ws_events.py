import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from core import state
from routes import ws


class WebSocketEventsTests(unittest.TestCase):
    def setUp(self):
        self._orig_tasks = dict(state.tasks)
        self._orig_notifs = list(state.notifications)
        self._orig_logs = list(state.console_logs)
        self._orig_queue = list(state.download_queue)

    def tearDown(self):
        state.tasks.clear()
        state.tasks.update(self._orig_tasks)
        state.notifications[:] = self._orig_notifs
        state.console_logs[:] = self._orig_logs
        state.download_queue[:] = self._orig_queue

    def test_snapshot_and_delta_updates(self):
        app = FastAPI()
        app.include_router(ws.router)

        state.tasks["t-1"] = {"status": "processing", "progress": 25}
        state.notifications[:] = [{"id": "n-1", "read": False, "title": "Hi"}]

        with patch.object(ws, "POLL_INTERVAL_SECONDS", 0.02):
            client = TestClient(app)
            with client.websocket_connect("/api/ws/events") as sock:
                snapshot = sock.receive_json()
                self.assertEqual(snapshot["type"], "snapshot")
                self.assertEqual(snapshot["data"]["tasks"]["t-1"]["progress"], 25)
                self.assertEqual(snapshot["data"]["notifications"]["unread_count"], 1)

                # Mutate state and confirm only the changed slice is pushed
                state.tasks["t-1"]["progress"] = 80
                update = sock.receive_json()
                self.assertEqual(update["type"], "update")
                self.assertIn("tasks", update["data"])
                self.assertEqual(update["data"]["tasks"]["t-1"]["progress"], 80)
                self.assertNotIn("notifications", update["data"])


if __name__ == "__main__":
    unittest.main()
