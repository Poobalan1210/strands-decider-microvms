"""Offline tests for API key expiry and last_used (review 2 finding M13).

Run: python -m unittest discover router/tests
"""
import hashlib
import time
import unittest
from unittest import mock

import test_self_healing  # noqa: F401  (stubs boto3 and imports router)
import router
from botocore.exceptions import ClientError


def digest(key):
    return hashlib.sha256(key.encode()).hexdigest()


class FakeTable:
    def __init__(self, items):
        self.items = {item["sk"]: dict(item) for item in items}
        self.reads = 0

    def get_item(self, Key):
        self.reads += 1
        item = self.items.get(Key["sk"])
        return {"Item": dict(item)} if item else {}

    def update_item(self, Key, ExpressionAttributeValues, **_):
        item = self.items.get(Key["sk"])
        if not item:
            raise ClientError({"Error": {"Code": "ConditionalCheckFailedException"}}, "UpdateItem")
        item["last_used"] = ExpressionAttributeValues[":now"]


class ApiKeys(unittest.TestCase):
    def setUp(self):
        now = int(time.time())
        self.table = FakeTable([
            {"pk": "key", "sk": digest("fresh"), "label": "alice", "created_at": now, "expires_at": now + 86400},
            {"pk": "key", "sk": digest("old"), "label": "bob", "created_at": now - 900, "expires_at": now - 1},
            {"pk": "key", "sk": digest("legacy"), "label": "carol", "created_at": now - 900},
        ])
        mock.patch.object(router, "TABLE", self.table).start()
        mock.patch.dict(router._keys, clear=True).start()
        self.addCleanup(mock.patch.stopall)

    def test_valid_key_returns_label_and_records_last_used(self):
        self.assertEqual(router.authenticate({"x-api-key": "fresh"}), "alice")
        self.assertIn("last_used", self.table.items[digest("fresh")])

    def test_bearer_header_works_too(self):
        self.assertEqual(router.authenticate({"authorization": "Bearer fresh"}), "alice")

    def test_unknown_key_is_none(self):
        self.assertIsNone(router.authenticate({"x-api-key": "nope"}))

    def test_expired_key_raises_and_is_not_touched(self):
        with self.assertRaises(router.Expired):
            router.authenticate({"x-api-key": "old"})
        self.assertNotIn("last_used", self.table.items[digest("old")])

    def test_key_without_expiry_still_works(self):
        self.assertEqual(router.authenticate({"x-api-key": "legacy"}), "carol")

    def test_cache_saves_reads_but_still_enforces_expiry(self):
        router.authenticate({"x-api-key": "fresh"})
        router.authenticate({"x-api-key": "fresh"})
        self.assertEqual(self.table.reads, 1)
        later = time.time() + 2 * 86400  # past alice's expiry, but inside a stale cache entry
        label, expires, _ = router._keys[digest("fresh")]
        router._keys[digest("fresh")] = (label, expires, later)
        with mock.patch.object(router.time, "time", return_value=later):
            with self.assertRaises(router.Expired):
                router.authenticate({"x-api-key": "fresh"})

    def test_handler_answers_401_for_an_expired_key(self):
        event = {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/v1/systemone",
                 "headers": {"x-api-key": "old"}, "body": "{}"}
        with mock.patch.object(router, "serve") as serve:
            response = router.handler(event, None)
        self.assertEqual(response["statusCode"], 401)
        self.assertIn("expired", response["body"])
        serve.assert_not_called()


if __name__ == "__main__":
    unittest.main()
