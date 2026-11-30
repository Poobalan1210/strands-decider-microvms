"""Offline tests for the per-key in-flight limit (review finding H2).

Run: python -m unittest discover router/tests
"""
import time
import unittest
from unittest import mock

import test_self_healing  # noqa: F401  (stubs boto3 and imports router)
import router
from botocore.exceptions import ClientError


class FakeTable:
    """Just enough of a DynamoDB Table for claim_slot and release_slot."""

    def __init__(self):
        self.items = {}

    def get_item(self, Key, ConsistentRead=False):
        item = self.items.get((Key["pk"], Key["sk"]))
        return {"Item": {**item, "leases": dict(item["leases"])}} if item else {}

    def put_item(self, Item, ConditionExpression, ExpressionAttributeValues):
        current = self.items.get((Item["pk"], Item["sk"]))
        if current and current["version"] != ExpressionAttributeValues[":v"]:
            raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "PutItem")
        self.items[(Item["pk"], Item["sk"])] = Item

    def update_item(self, Key, ExpressionAttributeNames, **_):
        item = self.items.get((Key["pk"], Key["sk"]))
        if not item:
            raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "UpdateItem")
        item["leases"].pop(ExpressionAttributeNames["#lease"], None)
        item["version"] += 1


class PerKeyLimit(unittest.TestCase):
    def setUp(self):
        self.table = FakeTable()
        mock.patch.object(router, "TABLE", self.table).start()
        mock.patch.object(router, "PER_KEY_INFLIGHT", 2).start()
        self.addCleanup(mock.patch.stopall)

    def test_third_request_of_one_key_is_refused(self):
        now = time.time()
        self.assertTrue(router.claim_slot("alice", "a1", now))
        self.assertTrue(router.claim_slot("alice", "a2", now))
        self.assertFalse(router.claim_slot("alice", "a3", now))

    def test_other_keys_are_not_affected(self):
        now = time.time()
        router.claim_slot("alice", "a1", now)
        router.claim_slot("alice", "a2", now)
        self.assertTrue(router.claim_slot("bob", "b1", now))

    def test_release_frees_a_slot(self):
        now = time.time()
        router.claim_slot("alice", "a1", now)
        router.claim_slot("alice", "a2", now)
        router.release_slot("alice", "a1")
        self.assertTrue(router.claim_slot("alice", "a3", now))

    def test_slot_of_a_dead_request_lapses(self):
        now = time.time()
        router.claim_slot("alice", "a1", now)
        router.claim_slot("alice", "a2", now)
        later = now + router.LEASE_SECONDS + 1
        self.assertTrue(router.claim_slot("alice", "a3", later))

    def test_zero_means_no_limit(self):
        with mock.patch.object(router, "PER_KEY_INFLIGHT", 0):
            self.assertTrue(all(router.claim_slot("alice", f"a{i}", time.time()) for i in range(10)))

    def test_handler_answers_429_over_the_limit(self):
        with mock.patch.object(router, "authenticate", return_value="alice"), \
             mock.patch.object(router, "claim_slot", return_value=False), \
             mock.patch.object(router, "serve") as serve:
            event = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/v1/systemone",
                     "headers": {"x-api-key": "k"}, "body": "{}"}
            response = router.handler(event, None)
        self.assertEqual(response["statusCode"], 429)
        serve.assert_not_called()

    def test_handler_releases_the_slot_after_an_error(self):
        with mock.patch.object(router, "authenticate", return_value="alice"), \
             mock.patch.object(router, "claim_slot", return_value=True), \
             mock.patch.object(router, "serve", side_effect=RuntimeError("boom")), \
             mock.patch.object(router, "release_slot") as release:
            event = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/v1/systemone",
                     "headers": {"x-api-key": "k"}, "body": "{}"}
            response = router.handler(event, None)
        self.assertEqual(response["statusCode"], 502)
        release.assert_called_once()


if __name__ == "__main__":
    unittest.main()
