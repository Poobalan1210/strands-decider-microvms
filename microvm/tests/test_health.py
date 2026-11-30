"""Offline tests for the MicroVM's own /health and stuck detection (review finding M11).

Run: python -m unittest discover microvm/tests   (needs fastapi and httpx; no model or torch)
"""
import os
import sys
import threading
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ["DECIDER_STUCK_SECONDS"] = "1"

from fastapi.testclient import TestClient  # noqa: E402

import app  # noqa: E402


class Health(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app.PublicAPI())
        app.decider.app = object()  # model loaded
        app.decider.busy_since = app.decider.busy_thread = None

    def tearDown(self):
        app.decider.app = None
        app.decider.busy_since = app.decider.busy_thread = None

    def test_ok_when_idle(self):
        r = self.client.get("/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")

    def test_503_while_loading(self):
        app.decider.app = None
        self.assertEqual(self.client.get("/health").status_code, 503)

    def test_503_when_an_evaluation_is_stuck(self):
        app.decider.busy_since = time.monotonic() - 5
        r = self.client.get("/health")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()["status"], "stuck")

    def test_busy_but_not_stuck_is_ok(self):
        app.decider.busy_since = time.monotonic() - 0.2
        self.assertEqual(self.client.get("/health").status_code, 200)

    def test_stack_of_the_stuck_thread(self):
        release = threading.Event()

        def hang():
            app.decider.busy_since, app.decider.busy_thread = time.monotonic(), threading.get_ident()
            release.wait()

        worker = threading.Thread(target=hang)
        worker.start()
        time.sleep(0.1)
        try:
            stack = "\n".join(app.decider.busy_stack())
            self.assertIn("release.wait()", stack)
        finally:
            release.set()
            worker.join()

    def test_info_reports_engine_busy(self):
        info = self.client.get("/info").json()
        self.assertEqual(info["engine_busy_seconds"], 0.0)


if __name__ == "__main__":
    unittest.main()
