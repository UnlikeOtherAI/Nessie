"""Guard the evaluator against rewarding empty pages and lossy cleanup."""

import unittest

from corpus import Case
from quality import score
from summarize import summarize


class ByteTokenizer:
    def encode(self, text, **_options):
        return list(text.encode("utf-8"))


class QualityTests(unittest.TestCase):
    def measure(self, text, facts=("evidence",), noise=("cookie noise",)):
        return score(text, Case("test", "/", facts, noise=noise), ByteTokenizer())

    def test_empty_success_does_not_recover_evidence(self):
        result = self.measure("")
        self.assertEqual(result["facts_found"], 0)
        self.assertEqual(result["missing_facts"], ["evidence"])

    def test_unicode_normalization_and_multiline_facts(self):
        result = self.measure("Mle\u0301c\u030cne\u0301\n  KVAS\u030cENI\u0301", ("Mléčné kvašení",))
        self.assertEqual(result["facts_found"], 1)

    def test_cleanup_must_preserve_facts_and_drop_noise(self):
        clean = self.measure("evidence")
        dirty = self.measure("evidence cookie noise")
        lossy = self.measure("nothing")
        self.assertEqual((clean["facts_found"], clean["noise_found"]), (1, 0))
        self.assertEqual(dirty["noise_found"], 1)
        self.assertEqual(lossy["facts_found"], 0)

    def test_tail_facts_are_distinguished_from_truncated_preview(self):
        result = self.measure("head " + "x" * 6500 + " tail", ("head", "tail"))
        self.assertEqual(result["facts_found"], 2)
        self.assertEqual(result["facts_in_first_4000_chars"], 1)
        self.assertEqual(result["facts_in_first_6000_chars"], 1)

    def test_repeated_navigation_does_not_inflate_unique_content(self):
        result = self.measure("cookie noise\ncookie noise\nevidence")
        self.assertAlmostEqual(result["duplicate_line_fraction"], 1 / 3)

    def test_markdown_escaping_does_not_hide_facts_or_boilerplate(self):
        result = self.measure(r"TAIL\_EVIDENCE\_203 NAVIGATION\_NOISE\_00",
                              ("TAIL_EVIDENCE_203",), ("NAVIGATION_NOISE_00",))
        self.assertEqual(result["facts_found"], 1)
        self.assertEqual(result["noise_found"], 1)

    def test_failure_stays_in_recall_denominator_and_404_is_separate(self):
        base = {"engine": "test", "corpus": "fixture", "expected_status": 200,
                "success": True, "seconds": 1, "sampled_peak_tree_rss_mib": 10,
                "sampled_tree_cpu_seconds_lower_bound": .1, "status_correct": True}
        success = {**base, **self.measure("evidence")}
        failure = {**base, **self.measure(""), "success": False}
        missing = {**base, **self.measure("not found", ()), "expected_status": 404, "success": False}
        result = summarize({"rows": [success, failure, missing]})[0]
        self.assertEqual(result["positive_trials"], 2)
        self.assertEqual(result["fact_recall"], .5)
        self.assertEqual(result["http_and_text_successes"], 1)
        self.assertEqual(result["all_facts_recovered_trials"], 1)


if __name__ == "__main__":
    unittest.main()
