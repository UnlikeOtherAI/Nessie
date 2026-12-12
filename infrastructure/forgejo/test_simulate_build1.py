import runpy
import unittest
from pathlib import Path

sim = runpy.run_path(str(Path(__file__).with_name("simulate_build1.py")))
simulate = sim["simulate"]
SCENARIOS = sim["SCENARIOS"]
TARGET_MAX_MINUTES = sim["TARGET_MAX_MINUTES"]
slot_cpuset = sim["slot_cpuset"]


class Build1SimulationTests(unittest.TestCase):
    def test_slot_cpuset_matches_run_ci_job_formula(self):
        sets = [slot_cpuset(s, 12) for s in range(1, 7)]
        self.assertEqual(len(sets), 6)
        for s in sets:
            self.assertEqual(len(s), 4)
        # Every CPU on the 12-core host serves exactly two slots.
        counts = {cpu: 0 for cpu in range(12)}
        for s in sets:
            for cpu in s:
                counts[cpu] += 1
        self.assertTrue(all(c == 2 for c in counts.values()), counts)

    def test_after_parallel_meets_30_min_target_for_every_two_pr_scenario(self):
        for key in SCENARIOS:
            before_serial = simulate(key, "before_serial", cpu_scale=1.0)
            before_parallel = simulate(key, "before_parallel", cpu_scale=1.0)
            after = simulate(key, "after_parallel", cpu_scale=1.0)
            self.assertLessEqual(
                after.total_wall_s / 60.0,
                TARGET_MAX_MINUTES,
                f"{key} exceeded 30 min: {after.total_wall_s/60:.1f}m",
            )
            self.assertFalse(after.host_oom, f"{key} exceeded 60 GiB host RAM ({after.peak_ram_gib} GiB)")
            self.assertFalse(after.slot_oom, f"{key} exceeded 16 GiB slot RAM")
            self.assertLess(after.total_wall_s, before_serial.total_wall_s)
            self.assertLess(after.total_wall_s, before_parallel.total_wall_s)


if __name__ == "__main__":
    unittest.main()
