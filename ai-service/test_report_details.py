import unittest

from report_details import insufficient_feedback, report_details
from signals import review_warnings


class ReportDetailsTest(unittest.TestCase):
    def test_insufficient_does_not_swallow_actual_feedback(self):
        self.assertTrue(insufficient_feedback("Chưa dùng, chưa biết sao."))
        self.assertTrue(insufficient_feedback("Hương vị: chưa ăn. Nếu ngon sẽ ủng hộ dài."))
        self.assertFalse(insufficient_feedback("Chưa dùng nhưng đóng gói rất chắc chắn."))

    def test_duplicates_group_once_and_samples_use_distinct_texts(self):
        rows = [
            {"rating_id": "1", "rating_star": 1, "comment": "Hộp bị nứt ở đáy khi nhận."},
            {"rating_id": "2", "rating_star": 1, "comment": "Hộp bị nứt ở đáy khi nhận!"},
            {"rating_id": "3", "rating_star": 3, "comment": "Chưa dùng, chưa biết sao."},
        ]
        predictions = {"1": ("negative", .9), "2": ("negative", .8), "3": ("insufficient", 1.0)}
        warnings = review_warnings(rows, predictions, {"1": .52, "2": .91})
        self.assertEqual(warnings["warning_count"], 2)
        self.assertEqual(warnings["groups"], [
            {"id": "1", "copies": 2, "topScore": .91, "summary": rows[0]["comment"]},
        ])
        details, _ = report_details(rows, predictions, [{"quality": "negative"}] * 3, "Hộp thủy tinh")
        self.assertEqual(details["samples"]["negative"], [rows[0]["comment"]])
        self.assertEqual(details["samples"]["insufficient"], [rows[2]["comment"]])
        self.assertIn("1 nội dung", details["issues"][0]["text"])
        self.assertEqual(details["productAspects"], [])

    def test_product_aspect_comes_from_food_feedback(self):
        details, _ = report_details([{"rating_id": "1", "comment": "Ăn ngon, vừa miệng."}],
                                    {"1": ("positive", .9)}, [], "Gói 500 g")
        self.assertEqual(details["productAspects"], [
            {"label": "Hương vị", "total": 1, "pos": 1, "neu": 0, "neg": 0},
        ])
