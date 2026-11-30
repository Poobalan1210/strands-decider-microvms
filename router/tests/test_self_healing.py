"""Offline tests for the self-healing added for review finding M11.

Run: python -m unittest discover router/tests   (no AWS access needed; boto3 is stubbed)
"""
import os
import sys
import time
import types
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
for name, value in {"TABLE_NAME": "t", "IMAGE_ARN": "arn:image", "EXEC_ROLE_ARN": "arn:role",
                    "INGRESS_CONNECTOR_ARN": "arn:in", "MICROVM_LOG_GROUP": "lg"}.items():
    os.environ.setdefault(name, value)

fake_boto3 = types.ModuleType("boto3")
fake_boto3.resource = lambda *a, **k: mock.MagicMock()
fake_boto3.client = lambda *a, **k: mock.MagicMock()
conditions = types.ModuleType("boto3.dynamodb.conditions")
conditions.Key = mock.MagicMock()
sys.modules.update({"boto3": fake_boto3, "boto3.dynamodb": types.ModuleType("boto3.dynamodb"),
                    "boto3.dynamodb.conditions": conditions})

import router  # noqa: E402


def vm(last_used_ago=0, pending=False):
    now = time.time()
    return {"sk": "microvm-1", "endpoint": "vm.example", "started_at": int(now - 600),
            "last_used": int(now - last_used_ago), "dies_idle_after": 100000, "pending": pending, "leases": {}}


class Healthy(unittest.TestCase):
    def setUp(self):
        mock.patch.object(router, "token_for", return_value="tok").start()
        self.addCleanup(mock.patch.stopall)

    def test_200_is_healthy(self):
        response = mock.MagicMock(status=200)
        response.__enter__.return_value = response
        with mock.patch("urllib.request.urlopen", return_value=response):
            self.assertTrue(router.healthy(vm()))

    def test_502_and_timeout_are_unhealthy(self):
        err = urllib.error.HTTPError("u", 502, "bad gateway", {}, None)
        with mock.patch("urllib.request.urlopen", side_effect=err):
            self.assertFalse(router.healthy(vm()))
        with mock.patch("urllib.request.urlopen", side_effect=TimeoutError()):
            self.assertFalse(router.healthy(vm()))


class Maintain(unittest.TestCase):
    def run_maintain(self, pool, state="RUNNING", ok=False):
        with mock.patch.object(router, "live_pool", return_value=pool), \
             mock.patch.object(router, "drop_leases"), \
             mock.patch.object(router, "microvm_state", return_value=state), \
             mock.patch.object(router, "healthy", return_value=ok) as probe, \
             mock.patch.object(router, "replace_unhealthy") as replace, \
             mock.patch.object(router, "launch_if", return_value="microvm-2") as launch:
            result = router.maintain()
        return result, probe, replace, launch

    def test_recently_used_dead_vm_is_replaced(self):
        result, probe, replace, launch = self.run_maintain([vm(last_used_ago=60)])
        probe.assert_called_once()
        replace.assert_called_once()
        launch.assert_called_once()  # below MIN_VMS again, so a fresh MicroVM is launched
        self.assertEqual(result["live"], 0)

    def test_idle_vm_is_not_probed(self):
        # Probing would count as traffic and keep an idle MicroVM from suspending.
        _, probe, replace, _ = self.run_maintain([vm(last_used_ago=3600)])
        probe.assert_not_called()
        replace.assert_not_called()

    def test_suspended_vm_is_not_probed(self):
        _, probe, _, _ = self.run_maintain([vm(last_used_ago=60)], state="SUSPENDED")
        probe.assert_not_called()

    def test_healthy_vm_is_kept(self):
        result, _, replace, _ = self.run_maintain([vm(last_used_ago=60)], ok=True)
        replace.assert_not_called()
        self.assertEqual(result["live"], 1)


class Serve(unittest.TestCase):
    def test_quick_502_from_dead_vm_retries_on_a_new_one(self):
        dead, fresh = vm(), dict(vm(), sk="microvm-2")
        with mock.patch.object(router, "choose", side_effect=[(dead, 0), (fresh, 0)]), \
             mock.patch.object(router, "add_lease", return_value=True), \
             mock.patch.object(router, "drop_leases"), \
             mock.patch.object(router, "forward", side_effect=[(502, b""), (200, b"{}")]), \
             mock.patch.object(router, "healthy", return_value=False), \
             mock.patch.object(router, "replace_unhealthy") as replace:
            response = router.serve("POST", "/v1/systemone", b"{}", "test")
        replace.assert_called_once_with(dead, "request got 502")
        self.assertEqual(response["statusCode"], 200)

    def test_timeout_on_healthy_vm_is_not_replaced(self):
        with mock.patch.object(router, "choose", return_value=(vm(), 0)), \
             mock.patch.object(router, "add_lease", return_value=True), \
             mock.patch.object(router, "drop_leases"), \
             mock.patch.object(router, "forward", side_effect=TimeoutError()), \
             mock.patch.object(router, "healthy", return_value=True), \
             mock.patch.object(router, "replace_unhealthy") as replace:
            with self.assertRaises(TimeoutError):
                router.serve("POST", "/v1/systemone", b"{}", "test")
        replace.assert_not_called()


if __name__ == "__main__":
    unittest.main()
