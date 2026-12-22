import csv
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from analyze_locust import Metrics, evaluate


class LocustAnalysisTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.stats = Path(self.tmp.name) / "result_stats.csv"
        self.history = Path(self.tmp.name) / "result_stats_history.csv"
        self.write(self.stats, ["Name", "Request Count", "Failure Count", "95%", "99%"],
                   [["Aggregated", 100, 2, 300, 600]])
        self.write(self.history, ["Timestamp", "Name", "Requests/s", "Failures/s", "95%", "99%"],
                   [[1, "Aggregated", 10, 0.2, 350, 700]])
        self.limits = Metrics(5, 2000, 4000)

    @staticmethod
    def write(path, header, rows):
        with path.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(header)
            writer.writerows(rows)

    def test_pass(self):
        result = evaluate(self.stats, self.history, self.limits)
        self.assertEqual(result["verdict"], "PASS")
        self.assertEqual(result["summary"]["fail_rate_pct"], 2)
        self.assertEqual(result["history_peak"]["p99_ms"], 700)

    def test_history_peak_fails_even_if_summary_passes(self):
        self.write(self.history, ["Timestamp", "Name", "Requests/s", "Failures/s", "95%", "99%"],
                   [[1, "Aggregated", 10, 0.6, 2100, 4100]])
        result = evaluate(self.stats, self.history, self.limits)
        self.assertEqual(result["verdict"], "FAIL")
        self.assertFalse(any(result["checks"].values()))

    def test_boundary_passes(self):
        self.write(self.history, ["Timestamp", "Name", "Requests/s", "Failures/s", "95%", "99%"],
                   [[1, "Aggregated", 10, 0.5, 2000, 4000]])
        self.assertEqual(evaluate(self.stats, self.history, self.limits)["verdict"], "PASS")

    def test_missing_percentile_and_empty_history_are_not_passes(self):
        self.write(self.history, ["Timestamp", "Name", "Requests/s", "Failures/s", "95%", "99%"],
                   [[1, "Aggregated", 10, 0, 200, "N/A"]])
        with self.assertRaises(ValueError):
            evaluate(self.stats, self.history, self.limits)
        self.write(self.history, ["Timestamp", "Name", "Requests/s", "Failures/s", "95%", "99%"],
                   [[1, "Aggregated", 0, 0, "", ""]])
        with self.assertRaises(ValueError):
            evaluate(self.stats, self.history, self.limits)

    def test_cli_exit_code_for_invalid_input(self):
        result = subprocess.run([sys.executable, str(Path(__file__).with_name("analyze_locust.py")),
                                 "--stats", str(self.stats), "--history", str(self.history),
                                 "--p99-ms", "nan"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)


if __name__ == "__main__":
    unittest.main()
