"""Offline tests for the weight-memory fix and its instrumentation.

Run: python -m unittest discover microvm/tests
The /proc test runs on Linux only (CI); the copy test needs torch and skips without it.
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import app  # noqa: E402

try:
    import torch
except ImportError:  # CI installs no torch
    torch = None


class ProcessMemory(unittest.TestCase):
    @unittest.skipUnless(os.path.exists("/proc/self/stat"), "needs Linux /proc")
    def test_reports_anon_file_split_and_faults(self):
        mem = app.process_memory()
        for key in ("rss_gb", "rss_anon_gb", "rss_file_gb", "minor_faults", "major_faults"):
            self.assertIn(key, mem)
        self.assertGreaterEqual(mem["major_faults"], 0)

    @unittest.skipUnless(os.path.exists("/proc/stat"), "needs Linux /proc")
    def test_system_stats_reports_steal_iowait_and_cache(self):
        stats = app.system_stats()
        for key in ("steal_seconds", "iowait_seconds", "page_cache_gb", "mem_available_gb"):
            self.assertIn(key, stats)

    def test_drop_page_cache_counts_only_safetensors(self):
        import tempfile
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "sub"))
            for name, size in (("a.safetensors", 10), ("sub/b.safetensors", 5), ("c.json", 7)):
                with open(os.path.join(root, name), "wb") as fh:
                    fh.write(b"x" * size)
            advised = app.drop_weight_files_from_page_cache(root)
        self.assertEqual(advised, 15 if hasattr(os, "posix_fadvise") else 0)

    def test_info_includes_memory_fields(self):
        info = app.platform_info()
        self.assertIn("anon_weights", info)


@unittest.skipIf(torch is None, "needs torch")
class CopyWeights(unittest.TestCase):
    def test_copies_share_no_storage_and_keep_values_and_dtype(self):
        with torch.inference_mode():
            model = torch.nn.Sequential(torch.nn.Linear(8, 4), torch.nn.LayerNorm(4)).to(torch.bfloat16)
            model.register_buffer("scale", torch.ones(3, dtype=torch.bfloat16))
        before = {name: (t.data_ptr(), t.clone()) for name, t in model.state_dict().items()}
        app.copy_weights_to_anonymous_memory(model)
        for name, tensor in model.state_dict().items():
            old_ptr, old_value = before[name]
            self.assertNotEqual(tensor.data_ptr(), old_ptr, name)
            self.assertEqual(tensor.dtype, torch.bfloat16)
            self.assertTrue(torch.equal(tensor, old_value), name)


if __name__ == "__main__":
    unittest.main()
