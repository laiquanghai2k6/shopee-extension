import json
import tempfile
import unittest
from pathlib import Path

from review_risk import (
    EMBEDDING_SIZE,
    FEATURE_NAMES,
    ReviewRiskModel,
    observe,
    sigmoid,
    text_embedding,
    weak_label,
)


class ReviewRiskTest(unittest.TestCase):
    def test_text_embedding_and_sigmoid(self):
        self.assertEqual(text_embedding([]), [0.0] * EMBEDDING_SIZE)
        vec = text_embedding(["sản", "phẩm", "rất", "tốt"])
        self.assertEqual(len(vec), EMBEDDING_SIZE)
        self.assertAlmostEqual(sum(x * x for x in vec), 1.0, places=5)

        self.assertAlmostEqual(sigmoid(0), 0.5, places=6)
        self.assertGreater(sigmoid(100), 0.9999)
        self.assertLess(sigmoid(-100), 0.0001)

    def test_observe_detects_duplicate_near_duplicate_generic_and_burst(self):
        long_text = "Sản phẩm đóng gói rất cẩn thận giao hàng nhanh đúng mô tả của shop nhé"
        near_text = "Sản phẩm đóng gói rất cẩn thận giao hàng nhanh đúng mô tả của shop nha"
        rows = [
            {"rating_id": "1", "comment": long_text, "ctime": 1000, "rating_star": 5, "has_media": True, "like_count": 3},
            {"rating_id": "2", "comment": long_text, "ctime": 1010, "rating_star": 5, "has_media": False, "like_count": 0},
            {"rating_id": "3", "comment": near_text, "ctime": 1020, "rating_star": 5},
            {"rating_id": "4", "comment": "sản phẩm tốt", "ctime": 1030, "rating_star": 5},
            {"rating_id": "5", "comment": "Mình mua màu xanh size M mặc vừa vặn thoải mái, không bị xù lông", "ctime": 5000, "rating_star": 4},
            {"rating_id": "6", "comment": "ok", "ctime": 0, "rating_star": 5},
        ]
        records = observe(rows)
        self.assertEqual(len(records), 6)
        self.assertEqual(len(records[0]["features"]), len(FEATURE_NAMES))

        # Exact duplicate + posting burst
        self.assertIn("duplicate_text", records[0]["reasons"])
        self.assertIn("posting_burst", records[0]["reasons"])
        self.assertEqual(weak_label(records[0]), 1)

        # Near duplicate
        self.assertIn("near_duplicate", records[2]["reasons"])
        self.assertTrue(records[2]["peer"])
        self.assertEqual(weak_label(records[2]), 1)

        # Generic + burst -> weak_label = 1
        self.assertIn("generic_text", records[3]["reasons"])
        self.assertIn("posting_burst", records[3]["reasons"])
        self.assertEqual(weak_label(records[3]), 1)

        # Clean unique review -> weak_label = 0
        self.assertEqual(records[4]["reasons"], [])
        self.assertEqual(weak_label(records[4]), 0)

        # Generic alone (no burst) -> weak_label = None
        self.assertEqual(records[5]["reasons"], ["generic_text"])
        self.assertIsNone(weak_label(records[5]))

    def test_review_risk_model_logistic_lightgbm_load_and_validation(self):
        # Schema mismatch
        with self.assertRaises(ValueError):
            ReviewRiskModel({"features": ["bad"], "kind": "logistic", "threshold": 0.5})

        # Unknown model kind
        with self.assertRaises(ValueError):
            ReviewRiskModel({"features": list(FEATURE_NAMES), "kind": "svm", "threshold": 0.5})

        # Logistic model + load from disk
        logistic_artifact = {
            "features": list(FEATURE_NAMES),
            "kind": "logistic",
            "threshold": 0.5,
            "bias": -1.0,
            "weights": [5.0] + [0.0] * (len(FEATURE_NAMES) - 1),
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "model.json"
            path.write_text(json.dumps(logistic_artifact), encoding="utf-8")
            model = ReviewRiskModel.load(path)

        dup = "Sản phẩm đóng gói rất cẩn thận giao hàng nhanh đúng mô tả của shop nhé"
        rows = [
            {"rating_id": "10", "comment": dup, "ctime": 1000, "rating_star": 5},
            {"rating_id": "11", "comment": dup, "ctime": 1005, "rating_star": 5},
            {"rating_id": "12", "comment": "Hàng dùng ổn, vải dày dặn, không có mùi lạ", "ctime": 9000, "rating_star": 4},
        ]
        scores = {}
        summary = model.summarize(rows, scores=scores)
        self.assertEqual(summary["model"], "logistic")
        self.assertEqual(summary["review_count"], 3)
        self.assertGreaterEqual(summary["flagged_count"], 2)
        self.assertEqual(set(scores.keys()), {"10", "11", "12"})

        # LightGBM tree traversal
        lgbm_artifact = {
            "features": list(FEATURE_NAMES),
            "kind": "lightgbm",
            "threshold": 0.6,
            "trees": [
                {
                    "split_feature": 0,
                    "threshold": 0.1,
                    "left_child": {"leaf_value": -2.0},
                    "right_child": {"leaf_value": 2.0},
                }
            ],
        }
        lgbm = ReviewRiskModel(lgbm_artifact)
        lgbm_summary = lgbm.summarize(rows)
        self.assertEqual(lgbm_summary["model"], "lightgbm")
        self.assertEqual(lgbm_summary["flagged_count"], 2)


if __name__ == "__main__":
    unittest.main()
