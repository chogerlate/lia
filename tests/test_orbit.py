import unittest
from types import SimpleNamespace

import orbit


class Server(unittest.TestCase):
    def test_request_origin(self):
        client = SimpleNamespace(
            local_user=True, path="/api/state", headers={"Host": orbit.HOST}
        )
        self.assertTrue(orbit.Handler.allowed(client))
        client.headers["Sec-Fetch-Site"] = "cross-site"
        self.assertFalse(orbit.Handler.allowed(client))
        client.headers = {"Host": "malicious.invalid"}
        self.assertFalse(orbit.Handler.allowed(client))
        client.headers = {"Host": orbit.HOST}
        client.local_user = False
        self.assertFalse(orbit.Handler.allowed(client))
