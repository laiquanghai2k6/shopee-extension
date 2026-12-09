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

    def test_rating_mismatch_examples_survive_a_full_general_example_list(self):
        rows = [{"rating_id": str(i), "rating_star": 5, "comment": "ok"} for i in range(5)]
        rows.extend({"rating_id": str(i), "rating_star": 5, "comment": "Hàng hỏng."}
                    for i in range(5, 10))
        predictions = {row["rating_id"]: ("positive" if i < 5 else "negative", .9)
                       for i, row in enumerate(rows)}
        warnings = review_warnings(rows, predictions)
        self.assertEqual(warnings["reason_counts"]["rating_text_mismatch"], 5)
        self.assertEqual([row["rating_id"] for row in warnings["examples"]], list("01234"))
        self.assertEqual(warnings["rating_mismatch_examples"], [
            {"rating_id": str(i), "rating_star": 5, "comment": "Hàng hỏng."} for i in range(5, 9)
        ])

    def test_food_product_gets_taste_aspect_from_its_reviews(self):
        details, taste = report_details([{"rating_id": "1", "comment": "Ăn ngon, vừa miệng."}],
                                       {"1": ("positive", .9)}, [], "Lạp xưởng gói 500 g")
        self.assertEqual(details["productAspects"], [
            {"label": "Hương vị", "total": 1, "pos": 1, "neu": 0, "neg": 0},
        ])
        self.assertEqual(taste["counts"]["positive"], 1)

    def test_food_review_cannot_add_taste_aspect_to_nonfood_or_unknown_product(self):
        rows = [{"rating_id": "1", "comment": "Ăn ngon, vừa miệng."}]
        for title in ("Dép đi trong nhà", "Dép bánh mì siêu nhẹ", "Sữa tắm hương sữa", "Gói 500 g", None):
            with self.subTest(title=title):
                details, taste = report_details(rows, {"1": ("positive", .9)}, [], title)
                self.assertEqual(details["productAspects"], [])
                self.assertIsNone(taste)
