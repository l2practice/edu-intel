import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from collector import UnsafeUrl, assert_safe, host_allowed  # noqa: E402


class SafetyTests(unittest.TestCase):
    def test_host_allowlist(self):
        self.assertTrue(host_allowed("tuoitre.vn", ["tuoitre.vn"]))
        self.assertTrue(host_allowed("cdn.tuoitre.vn", ["tuoitre.vn"]))
        self.assertFalse(host_allowed("tuoitre.vn.evil.com", ["tuoitre.vn"]))

    def test_rejects_unsafe(self):
        for u in ["http://tuoitre.vn/", "https://127.0.0.1/", "https://user:pw@tuoitre.vn/", "https://tuoitre.vn:8443/", "https://evil.com/"]:
            with self.assertRaises(UnsafeUrl, msg=u):
                assert_safe(u, ["tuoitre.vn"])


if __name__ == "__main__":
    unittest.main()
