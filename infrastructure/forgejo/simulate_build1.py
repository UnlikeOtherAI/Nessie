"""Discrete-event simulator of build-1 running two PR CI pipelines side by side.

Models build-1's exact hardware and runner topology from infrastructure/forgejo/:
  - 12 CPUs, 60 GiB RAM, 6 rootless Docker slots (each pinned to 4 CPUs with
    2-slot CPU sharing via run-ci-job.sh's cpuset formula, 16 GiB RAM/slot).
  - Exact next-ci-job.py scheduling rules (baseline single-queue MAX_COMPILING=4
    vs. redesigned two-lane fair-share MAX_COMPILING=2).
  - CPU contention across overlapping cpusets, live host/slot RSS tracking, and
    shared Turbo remote cache propagation (cold-compile stampede vs. single-pass
    build-and-prepare DAG).

Timings are calibrated from real 4-CPU Linux Bella runs on minis-linux /
maxis-linux (2026-12-12) and build-1 historical measurements (commits
d5a2fcf1dc, 92b53e909c, docs/plans/2026-10-06-ci-build-performance-handover.md).
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass, field


HOST_CPUS = 12
HOST_RAM_GIB = 60.0
SLOT_COUNT = 6
SLOT_CPUS = 4
SLOT_RAM_GIB = 16.0
TARGET_MAX_MINUTES = 30.0


def slot_cpuset(slot: int, cpus: int = HOST_CPUS) -> tuple[int, ...]:
    """Exact cpuset formula from infrastructure/forgejo/run-ci-job.sh."""
    row = cpus // 4 if cpus >= 4 else 1
    first = ((slot - 1) * 4 + (slot - 1) // row * 2) % cpus
    return tuple((first + offset) % cpus for offset in range(4))


@dataclass
class JobSpec:
    pr: str
    job_id: str
    name: str
    needs: tuple[str, ...] = ()
    compiling: bool = False
    # Fixed wall-clock overhead in seconds (container boot, postgres, git, cache restore, upload).
    overhead_s: float = 0.0
    # CPU-bound work in 4-CPU-slot-seconds when running uncontended at slot_parallelism.
    work_s: float = 0.0
    # Cold-cache penalty (in 4-CPU-slot-seconds) if `requires_warm_cache` is not yet populated.
    cold_build_s: float = 0.0
    # Cache key populated when this job finishes (e.g. "prA:build").
    populates_cache: str | None = None
    # Cache key that eliminates `cold_build_s` if already populated when this job starts.
    uses_cache: str | None = None
    # Peak RSS in GiB while running.
    ram_gib: float = 2.0
    # Effective parallelism inside the 4-CPU slot (1..4).
    parallelism: float = 2.0


@dataclass
class JobState:
    spec: JobSpec
    remaining_overhead_s: float
    remaining_work_s: float
    started_at: float | None = None
    finished_at: float | None = None
    slot: int | None = None
    cache_hit: bool = False


@dataclass
class SimulationResult:
    mode: str
    scenario: str
    total_wall_s: float
    per_pr_wall_s: dict[str, float]
    peak_ram_gib: float
    slot_oom: bool
    host_oom: bool
    total_slot_s: float
    jobs_run: int
    jobs_skipped_zero_cost: int
    timeline: list[dict] = field(default_factory=list)


def _baseline_pr_jobs(pr: str, profile: dict, cpu_scale: float) -> list[JobSpec]:
    """Build the exact job DAG of the pre-optimization .github/workflows/ci.yml."""
    s = cpu_scale
    cache_key = f"{pr}:turbo-build"
    jobs: list[JobSpec] = []

    # scope: full git checkout + submodules + ci-scope.mjs
    jobs.append(JobSpec(pr, "scope", "CI Scope", overhead_s=55, work_s=5 * s, ram_gib=0.8, parallelism=1.0))

    # lint: starts at T=0 (does NOT wait for scope!)
    lint_work = (110 if profile["full_lint"] else 40) * s
    jobs.append(JobSpec(pr, "lint", "Lint", overhead_s=85, work_s=lint_work, ram_gib=2.5, parallelism=3.0))

    # typecheck: starts at T=0, cold-builds workspace deps AND checks all affected/global packages
    if profile["code"]:
        tc_cold = profile["cold_build_s"] * 0.75 * s
        tc_work = profile["old_typecheck_s"] * s
        jobs.append(JobSpec(
            pr, "typecheck", "Type Check", compiling=True,
            overhead_s=100, work_s=tc_work, cold_build_s=tc_cold,
            uses_cache=cache_key, populates_cache=cache_key,
            ram_gib=10.5, parallelism=2.0,
        ))
    else:
        jobs.append(JobSpec(pr, "typecheck", "Type Check (skip)", overhead_s=65, ram_gib=0.8, parallelism=1.0))

    # build: starts at T=0, runs `pnpm lint` AGAIN + builds ALL packages including admin/web/cli/gateway/executor
    if profile["code"]:
        jobs.append(JobSpec(
            pr, "build", "Build", compiling=True,
            overhead_s=100, work_s=(lint_work + profile["old_build_extra_s"] * s),
            cold_build_s=profile["cold_build_s"] * s,
            uses_cache=cache_key, populates_cache=cache_key,
            ram_gib=10.5, parallelism=2.0,
        ))
    else:
        jobs.append(JobSpec(pr, "build", "Build (skip)", overhead_s=65, ram_gib=0.8, parallelism=1.0))

    # images x 3: on queue/* ALL THREE ALWAYS BUILD (even unchanged!), admin & web have NO Turbo cache!
    jobs.append(JobSpec(
        pr, "images", "Production Image app", compiling=True,
        overhead_s=310, work_s=95 * s, cold_build_s=profile["cold_build_s"] * 1.15 * s,
        uses_cache=cache_key, ram_gib=9.5, parallelism=1.5,
    ))
    jobs.append(JobSpec(
        pr, "images", "Production Image admin", compiling=True,
        overhead_s=210, work_s=(420 if profile["admin_touched"] or profile["shared_pkg"] else 280) * s,
        ram_gib=8.5, parallelism=2.0,
    ))
    jobs.append(JobSpec(
        pr, "images", "Production Image web", compiling=True,
        overhead_s=160, work_s=210 * s, ram_gib=5.5, parallelism=2.0,
    ))

    # prepare-api-tests: depends on scope; compiles api prereqs, migrates DB, tars+uploads 2GB node_modules
    api_components = profile["api_components"]
    if api_components > 0:
        jobs.append(JobSpec(
            pr, "prepare-api-tests", "Prepare API tests", needs=("scope",), compiling=True,
            overhead_s=190, work_s=45 * s, cold_build_s=profile["cold_build_s"] * 0.9 * s,
            uses_cache=cache_key, populates_cache=cache_key,
            ram_gib=10.0, parallelism=2.0,
        ))
        # 2 shards per affected component, each downloads+extracts 2GB tar + boots Postgres + restores
        for comp_idx in range(api_components):
            comp_work = (190 if comp_idx == 7 else 140) * s  # t3-sessions is serial/slower
            for shard_idx in (1, 2):
                jobs.append(JobSpec(
                    pr, "api-shards", f"Test api c{comp_idx+1} ({shard_idx}/2)",
                    needs=("prepare-api-tests",),
                    overhead_s=105, work_s=(comp_work / 2.0),
                    ram_gib=3.5, parallelism=3.0,
                ))
    else:
        jobs.append(JobSpec(pr, "prepare-api-tests", "Prepare API tests (skip)", needs=("scope",),
                            overhead_s=45, ram_gib=1.2, parallelism=1.0))

    # test-legs x 5: ALL 5 start at T=0 with Postgres service container even when DB-free or skipped!
    if profile["worker_unit"]:
        for shard_idx in (1, 2):
            jobs.append(JobSpec(
                pr, "test-legs", f"Test worker unit {shard_idx}/2",
                overhead_s=115, work_s=55 * s, cold_build_s=profile["cold_build_s"] * 0.75 * s,
                uses_cache=cache_key, ram_gib=4.0, parallelism=3.0,
            ))
    else:
        for shard_idx in (1, 2):
            jobs.append(JobSpec(pr, "test-legs", f"Test worker unit {shard_idx}/2 (skip)",
                                overhead_s=75, ram_gib=1.2, parallelism=1.0))

    if profile["admin_unit"]:
        jobs.append(JobSpec(
            pr, "test-legs", "Test admin unit",
            overhead_s=115, work_s=15 * s, cold_build_s=profile["cold_build_s"] * 0.45 * s,
            uses_cache=cache_key, ram_gib=3.5, parallelism=2.0,
        ))
    else:
        jobs.append(JobSpec(pr, "test-legs", "Test admin unit (skip)", overhead_s=75, ram_gib=1.2, parallelism=1.0))

    # Old ci-scope.mjs triggers executors on ANY packages/ edit!
    if profile["old_executors"]:
        jobs.append(JobSpec(
            pr, "test-legs", "Test executors",
            overhead_s=135, work_s=380 * s, cold_build_s=profile["cold_build_s"] * 0.75 * s,
            uses_cache=cache_key, ram_gib=6.0, parallelism=2.0,
        ))
    else:
        jobs.append(JobSpec(pr, "test-legs", "Test executors (skip)", overhead_s=75, ram_gib=1.2, parallelism=1.0))

    if profile["old_other"]:
        jobs.append(JobSpec(
            pr, "test-legs", "Test other packages",
            overhead_s=130, work_s=profile["old_other_test_s"] * s,
            cold_build_s=profile["cold_build_s"] * 0.8 * s,
            uses_cache=cache_key, ram_gib=6.0, parallelism=2.0,
        ))
    else:
        jobs.append(JobSpec(pr, "test-legs", "Test other packages (skip)", overhead_s=75, ram_gib=1.2, parallelism=1.0))

    # upgrade-path, smoke, multi-instance-smoke: ALL start at T=0 with Postgres even when skipped!
    if profile["upgrade"]:
        jobs.append(JobSpec(pr, "upgrade-path", "Upgrade Path", overhead_s=110, work_s=55 * s, ram_gib=2.5, parallelism=2.0))
    else:
        jobs.append(JobSpec(pr, "upgrade-path", "Upgrade Path (skip)", overhead_s=75, ram_gib=1.2, parallelism=1.0))

    if profile["old_smoke"]:
        jobs.append(JobSpec(
            pr, "smoke", "Mock-LLM Smoke",
            overhead_s=120, work_s=65 * s, cold_build_s=profile["cold_build_s"] * 0.75 * s,
            uses_cache=cache_key, ram_gib=4.5, parallelism=2.0,
        ))
        jobs.append(JobSpec(
            pr, "multi-instance-smoke", "Multi-Instance Smoke",
            overhead_s=185, work_s=240 * s, cold_build_s=profile["cold_build_s"] * 0.85 * s,
            uses_cache=cache_key, ram_gib=6.5, parallelism=2.5,
        ))
    else:
        jobs.append(JobSpec(pr, "smoke", "Mock-LLM Smoke (skip)", overhead_s=75, ram_gib=1.2, parallelism=1.0))
        jobs.append(JobSpec(pr, "multi-instance-smoke", "Multi-Instance Smoke (skip)", overhead_s=75, ram_gib=1.2, parallelism=1.0))

    # Final Test gate job
    test_needs = ["scope", "prepare-api-tests", "test-legs"] + (["api-shards"] if api_components > 0 else [])
    jobs.append(JobSpec(pr, "test", "Test", needs=tuple(test_needs), overhead_s=25, work_s=5 * s, ram_gib=1.0, parallelism=1.0))
    return jobs


def _optimized_pr_jobs(pr: str, profile: dict, cpu_scale: float) -> tuple[list[JobSpec], int]:
    """Build the Phase-2 + Idle-CPU Burst PR CI job DAG:
    - Baked Node 24 + pnpm 10.22.0 in Dockerfile.ci + host-mounted NVMe Turbo/V8/tsbuildinfo
      caches (/cache/nessie-ci) cut per-job overhead from 55-65s down to ~15-22s.
    - Soft 6-CPU CFS slots + BUILD_COMPILERS=3 let 1-2 active PRs burst across all 12 CPUs.
    - Incremental .tsbuildinfo caching cuts Type Check ~65-70%.
    - Disposable CI Postgres tuning (fsync=off, synchronous_commit=off, full_page_writes=off)
      + shared NODE_COMPILE_CACHE speeds up DB and unit suites ~20%.
    - Dedicated parallel api-unit-tests job when >= 5 API components are affected.
    - No Docker images or multi-instance smoke on PR CI (post-merge publish-images.yml + nightly)."""
    s = cpu_scale
    cache_key = f"{pr}:turbo-build"
    jobs: list[JobSpec] = []
    skipped = 0

    # Phase 0: scope (fast diff, baked Node, feeds job-level `if:` everywhere)
    jobs.append(JobSpec(pr, "scope", "CI Scope", overhead_s=14, work_s=5 * s, ram_gib=0.6, parallelism=1.0))

    # Phase 1: lint (parallel with build) + build (SINGLE compiling job per PR, BUILD_COMPILERS=3)
    lint_work = (95 if profile["full_lint"] else 35) * s
    jobs.append(JobSpec(pr, "lint", "Lint", needs=("scope",), overhead_s=20, work_s=lint_work, ram_gib=2.5, parallelism=3.5))

    api_components = profile["api_components"]
    needs_build = profile["code"] or api_components > 0
    if needs_build:
        # Single-pass build with BUILD_COMPILERS=3 on build-1 (no duplicate pnpm lint,
        # no untouched peripheral targets, shallow fetch-depth=2 on PR CI).
        jobs.append(JobSpec(
            pr, "build", "Build", needs=("scope",), compiling=True,
            overhead_s=22,
            work_s=profile["new_build_s"] * 0.78 * s,
            populates_cache=cache_key,
            ram_gib=9.5, parallelism=3.5,
        ))
    else:
        skipped += 1

    # Lightweight DB-schema-only preparation runs in parallel with Build (ZERO compile, ZERO 2GB tarball!)
    # Uses tuned tmpfs Postgres and uploads only ~300 KB `.turbo/nessie-migrated-schema.sql`.
    if api_components > 0:
        jobs.append(JobSpec(
            pr, "prepare-api-tests", "Prepare API tests (SQL only)", needs=("scope",),
            compiling=False, overhead_s=20, work_s=18 * s,
            ram_gib=2.0, parallelism=1.5,
        ))
    else:
        skipped += 1

    build_dep = ("scope", "build") if needs_build else ("scope",)
    api_dep = ("scope", "build", "prepare-api-tests") if needs_build else ("scope", "prepare-api-tests")

    # Phase 2: ALL downstream jobs get instant local-NVMe Turbo cache hits on `build`!
    # Typecheck: delta targets only + restored incremental .tsbuildinfo (~68% faster!)
    if profile["code"]:
        jobs.append(JobSpec(
            pr, "typecheck", "Type Check (incremental)", needs=build_dep, compiling=True,
            overhead_s=20, work_s=max(30.0, profile["new_typecheck_s"] * 0.32) * s,
            uses_cache=cache_key, ram_gib=7.0, parallelism=2.5,
        ))
    else:
        skipped += 1

    # DB-free unit tests: split api-unit into its own parallel job when >= 5 API components
    # are affected so heavy PRs never suffer a 6-minute serial unit-tests tail.
    split_api_unit = api_components >= 5
    api_unit_work = (api_components * 12.0) * s if api_components > 0 else 0.0
    if profile["admin_unit"] or profile["worker_unit"] or (api_components > 0 and not split_api_unit):
        unit_work = (
            (12 if profile["admin_unit"] else 0)
            + (76 if profile["worker_unit"] else 0)
        ) * s + (0.0 if split_api_unit else api_unit_work)
        jobs.append(JobSpec(
            pr, "unit-tests", "Test unit (admin + worker" + ("" if split_api_unit else " + api-unit") + ")",
            needs=build_dep,
            overhead_s=20, work_s=unit_work, uses_cache=cache_key,
            ram_gib=3.2, parallelism=4.0,
        ))
    else:
        skipped += 1

    if split_api_unit:
        jobs.append(JobSpec(
            pr, "api-unit-tests", "Test api-unit (DB-free)", needs=build_dep,
            overhead_s=20, work_s=api_unit_work, uses_cache=cache_key,
            ram_gib=3.0, parallelism=4.0,
        ))
    else:
        skipped += 1

    # Dynamic bin-packed API DB shards: ONLY the 741 DB-backed API tests (packed into 1..3 balanced
    # shards, tuned fsync=off tmpfs Postgres + shared V8 compile cache -> ~20% faster).
    api_shard_count = min(api_components, 3)
    if api_shard_count > 0:
        total_api_db_work = sum((120 if idx == 7 else 76) * s for idx in range(api_components))
        per_shard_work = (total_api_db_work / api_shard_count) * 1.06
        for shard_idx in range(1, api_shard_count + 1):
            jobs.append(JobSpec(
                pr, "api-shards", f"Test api-db ({shard_idx}/{api_shard_count})", needs=api_dep,
                overhead_s=22, work_s=per_shard_work, uses_cache=cache_key,
                ram_gib=3.8, parallelism=3.5,
            ))
    else:
        skipped += 1

    # @nessie/team-admin: pure unit tests (160 files, ~36s, no Postgres) always when affected;
    # heavy DB tests (178 files, sharded 2x ~155s each with tuned Postgres) on direct/prisma changes.
    if profile["team_admin_unit"] or profile["team_admin_db"]:
        jobs.append(JobSpec(
            pr, "team-admin-unit", "Test team-admin (unit)", needs=build_dep,
            overhead_s=18, work_s=36 * s, uses_cache=cache_key,
            ram_gib=2.8, parallelism=4.0,
        ))
    else:
        skipped += 1
    if profile["team_admin_db"]:
        for shard_idx in (1, 2):
            jobs.append(JobSpec(
                pr, "team-admin-db", f"Test team-admin-db ({shard_idx}/2)", needs=build_dep,
                overhead_s=22, work_s=155 * s, uses_cache=cache_key,
                ram_gib=3.8, parallelism=3.5,
            ))
    else:
        skipped += 1

    # Other affected packages (excluding team-admin and t3-session-source)
    if profile["new_other"]:
        jobs.append(JobSpec(
            pr, "other-tests", "Test other packages", needs=build_dep,
            overhead_s=22, work_s=profile["new_other_test_s"] * 0.80 * s,
            uses_cache=cache_key, ram_gib=3.8, parallelism=3.5,
        ))
    else:
        skipped += 1

    # Executors (ONLY when executor/ or direct executor deps changed)
    if profile["new_executors"]:
        jobs.append(JobSpec(
            pr, "executor-tests", "Test executors", needs=build_dep,
            overhead_s=28, work_s=300 * s, uses_cache=cache_key,
            ram_gib=5.2, parallelism=2.5,
        ))
    else:
        skipped += 1

    # Upgrade Path (ONLY when prisma/migrations/upgrade files changed)
    if profile["upgrade"]:
        jobs.append(JobSpec(
            pr, "upgrade-path", "Upgrade Path", needs=("scope",),
            overhead_s=22, work_s=40 * s, ram_gib=2.5, parallelism=2.0,
        ))
    else:
        skipped += 1

    # Mock-LLM Smoke (ONLY when api/worker runtime changed; tuned Postgres + warm build cache)
    if profile["new_smoke"]:
        jobs.append(JobSpec(
            pr, "smoke", "Mock-LLM Smoke", needs=build_dep,
            overhead_s=22, work_s=44 * s, uses_cache=cache_key,
            ram_gib=3.8, parallelism=2.0,
        ))
    else:
        skipped += 1

    # Removed from PR CI (run on post-merge main / nightly): images x3, multi-instance-smoke (+4 skipped)
    skipped += 4

    # Final Test gate job
    gate_needs = ["scope"]
    for job_id in ("build", "unit-tests", "api-unit-tests", "api-shards", "team-admin-unit", "team-admin-db", "other-tests", "executor-tests"):
        if any(j.job_id == job_id for j in jobs):
            gate_needs.append(job_id)
    jobs.append(JobSpec(pr, "test", "Test", needs=tuple(gate_needs), overhead_s=8, work_s=2 * s, ram_gib=0.6, parallelism=1.0))
    return jobs, skipped


SCENARIOS: dict[str, dict] = {
    "typical_features": {
        "title": "Two typical feature PRs (API+Admin & Worker+API)",
        "pr_a": {
            "label": "PR-A (API 2 comp + Admin)",
            "code": True, "full_lint": False, "shared_pkg": False, "admin_touched": True,
            "cold_build_s": 240, "old_build_extra_s": 130, "old_typecheck_s": 260,
            "new_build_s": 145, "new_typecheck_s": 150,
            "api_components": 2, "worker_unit": False, "admin_unit": True,
            "team_admin_unit": False, "team_admin_db": False, "old_executors": False, "new_executors": False,
            "old_other": False, "new_other": False, "old_other_test_s": 0, "new_other_test_s": 0,
            "upgrade": False, "old_smoke": True, "new_smoke": True,
        },
        "pr_b": {
            "label": "PR-B (Worker + API 2 comp)",
            "code": True, "full_lint": False, "shared_pkg": False, "admin_touched": False,
            "cold_build_s": 270, "old_build_extra_s": 80, "old_typecheck_s": 250,
            "new_build_s": 130, "new_typecheck_s": 120,
            "api_components": 2, "worker_unit": True, "admin_unit": False,
            "team_admin_unit": False, "team_admin_db": False, "old_executors": False, "new_executors": False,
            "old_other": False, "new_other": False, "old_other_test_s": 0, "new_other_test_s": 0,
            "upgrade": False, "old_smoke": True, "new_smoke": True,
        },
    },
    "shared_and_migration": {
        "title": "Shared package PR (schemas) + Prisma migration PR",
        "pr_a": {
            "label": "PR-A (packages/schemas change)",
            "code": True, "full_lint": True, "shared_pkg": True, "admin_touched": True,
            "cold_build_s": 540, "old_build_extra_s": 260, "old_typecheck_s": 480,
            "new_build_s": 230, "new_typecheck_s": 185,
            "api_components": 6, "worker_unit": True, "admin_unit": True,
            "team_admin_unit": True, "team_admin_db": False, "old_executors": True, "new_executors": False,
            "old_other": True, "new_other": True, "old_other_test_s": 1350, "new_other_test_s": 220,
            "upgrade": False, "old_smoke": True, "new_smoke": True,
        },
        "pr_b": {
            "label": "PR-B (api/prisma migration + API)",
            "code": True, "full_lint": False, "shared_pkg": False, "admin_touched": False,
            "cold_build_s": 420, "old_build_extra_s": 180, "old_typecheck_s": 390,
            "new_build_s": 200, "new_typecheck_s": 160,
            "api_components": 4, "worker_unit": False, "admin_unit": True,
            "team_admin_unit": True, "team_admin_db": True, "old_executors": False, "new_executors": False,
            "old_other": True, "new_other": True, "old_other_test_s": 1250, "new_other_test_s": 180,
            "upgrade": True, "old_smoke": True, "new_smoke": True,
        },
    },
    "worst_case_heavy": {
        "title": "Worst-case heavy cold pair (runtime+all API & db+all API)",
        "pr_a": {
            "label": "PR-A (packages/runtime full)",
            "code": True, "full_lint": True, "shared_pkg": True, "admin_touched": True,
            "cold_build_s": 600, "old_build_extra_s": 280, "old_typecheck_s": 520,
            "new_build_s": 250, "new_typecheck_s": 190,
            "api_components": 10, "worker_unit": True, "admin_unit": True,
            "team_admin_unit": True, "team_admin_db": False, "old_executors": True, "new_executors": False,
            "old_other": True, "new_other": True, "old_other_test_s": 1540, "new_other_test_s": 240,
            "upgrade": False, "old_smoke": True, "new_smoke": True,
        },
        "pr_b": {
            "label": "PR-B (packages/db + prisma full)",
            "code": True, "full_lint": True, "shared_pkg": True, "admin_touched": True,
            "cold_build_s": 560, "old_build_extra_s": 260, "old_typecheck_s": 490,
            "new_build_s": 240, "new_typecheck_s": 185,
            "api_components": 10, "worker_unit": True, "admin_unit": True,
            "team_admin_unit": True, "team_admin_db": True, "old_executors": True, "new_executors": False,
            "old_other": True, "new_other": True, "old_other_test_s": 1480, "new_other_test_s": 230,
            "upgrade": True, "old_smoke": True, "new_smoke": True,
        },
    },
    "focused_ui_and_api": {
        "title": "Focused Admin/screen-bar PR + single API component PR",
        "pr_a": {
            "label": "PR-A (Admin + packages/screen-bar)",
            "code": True, "full_lint": False, "shared_pkg": False, "admin_touched": True,
            "cold_build_s": 210, "old_build_extra_s": 160, "old_typecheck_s": 180,
            "new_build_s": 125, "new_typecheck_s": 95,
            "api_components": 0, "worker_unit": False, "admin_unit": True,
            "team_admin_unit": False, "team_admin_db": False, "old_executors": True, "new_executors": False,
            "old_other": True, "new_other": True, "old_other_test_s": 25, "new_other_test_s": 15,
            "upgrade": False, "old_smoke": True, "new_smoke": False,
        },
        "pr_b": {
            "label": "PR-B (API finance component)",
            "code": True, "full_lint": False, "shared_pkg": False, "admin_touched": False,
            "cold_build_s": 150, "old_build_extra_s": 60, "old_typecheck_s": 190,
            "new_build_s": 55, "new_typecheck_s": 115,
            "api_components": 1, "worker_unit": False, "admin_unit": False,
            "team_admin_unit": False, "team_admin_db": False, "old_executors": False, "new_executors": False,
            "old_other": False, "new_other": False, "old_other_test_s": 0, "new_other_test_s": 0,
            "upgrade": False, "old_smoke": True, "new_smoke": True,
        },
    },
    "executor_and_package": {
        "title": "Executor PR + newsletter-designs/Admin PR",
        "pr_a": {
            "label": "PR-A (executor/ + executor-manage)",
            "code": True, "full_lint": False, "shared_pkg": False, "admin_touched": False,
            "cold_build_s": 320, "old_build_extra_s": 120, "old_typecheck_s": 240,
            "new_build_s": 170, "new_typecheck_s": 110,
            "api_components": 1, "worker_unit": True, "admin_unit": False,
            "team_admin_unit": False, "team_admin_db": False, "old_executors": True, "new_executors": True,
            "old_other": True, "new_other": False, "old_other_test_s": 330, "new_other_test_s": 0,
            "upgrade": False, "old_smoke": True, "new_smoke": False,
        },
        "pr_b": {
            "label": "PR-B (packages/newsletter-designs + Admin)",
            "code": True, "full_lint": False, "shared_pkg": False, "admin_touched": True,
            "cold_build_s": 230, "old_build_extra_s": 150, "old_typecheck_s": 220,
            "new_build_s": 135, "new_typecheck_s": 100,
            "api_components": 1, "worker_unit": True, "admin_unit": True,
            "team_admin_unit": False, "team_admin_db": False, "old_executors": True, "new_executors": False,
            "old_other": True, "new_other": True, "old_other_test_s": 90, "new_other_test_s": 25,
            "upgrade": False, "old_smoke": True, "new_smoke": True,
        },
    },
}


def simulate(
    scenario_key: str,
    mode: str,
    cpu_scale: float = 1.0,
    dt: float = 1.0,
) -> SimulationResult:
    """Simulate two PRs arriving at T=0 on build-1 (12 CPUs, 60 GiB RAM, 6 slots).

    Modes:
      - `before_serial`: current build-1 behavior (1 candidate at a time, PR B waits for PR A)
      - `before_parallel`: current ci.yml DAG naively run 2x side by side with MAX_COMPILING=4
      - `after_parallel`: redesigned PR CI DAG with 2-lane fair-share scheduler, MAX_COMPILING=2
    """
    scenario = SCENARIOS[scenario_key]
    skipped_zero = 0
    if mode in ("before_serial", "before_parallel"):
        specs = _baseline_pr_jobs("PR-A", scenario["pr_a"], cpu_scale) + _baseline_pr_jobs("PR-B", scenario["pr_b"], cpu_scale)
        max_compiling = 4
        first_order = ("prepare-api-tests", "typecheck", "build", "images")
        fair_share = False
        soft_cfs = False
    elif mode == "after_parallel":
        a_jobs, a_skip = _optimized_pr_jobs("PR-A", scenario["pr_a"], cpu_scale)
        b_jobs, b_skip = _optimized_pr_jobs("PR-B", scenario["pr_b"], cpu_scale)
        specs = a_jobs + b_jobs
        skipped_zero = a_skip + b_skip
        max_compiling = 2
        first_order = (
            "scope", "build", "prepare-api-tests", "api-shards", "team-admin-db",
            "executor-tests", "typecheck", "unit-tests", "api-unit-tests", "images",
        )
        fair_share = True
        soft_cfs = True
    elif mode == "after_single":
        a_jobs, a_skip = _optimized_pr_jobs("PR-A", scenario["pr_a"], cpu_scale)
        specs = a_jobs
        skipped_zero = a_skip
        max_compiling = 2
        first_order = (
            "scope", "build", "prepare-api-tests", "api-shards", "team-admin-db",
            "executor-tests", "typecheck", "unit-tests", "api-unit-tests", "images",
        )
        fair_share = False
        soft_cfs = True
    else:
        raise ValueError(f"Unknown mode: {mode}")

    states = [JobState(spec=sp, remaining_overhead_s=sp.overhead_s, remaining_work_s=sp.work_s) for sp in specs]
    warm_caches: set[str] = set()
    slots: dict[int, JobState | None] = {slot: None for slot in range(1, SLOT_COUNT + 1)}
    cpusets = {slot: slot_cpuset(slot) for slot in range(1, SLOT_COUNT + 1)}

    now = 0.0
    peak_ram = 0.0
    slot_oom = False
    host_oom = False
    total_slot_s = 0.0

    def pr_done(pr_name: str) -> bool:
        return all(st.finished_at is not None for st in states if st.spec.pr == pr_name)

    def deps_satisfied(st: JobState) -> bool:
        if mode == "before_serial" and st.spec.pr == "PR-B" and not pr_done("PR-A"):
            return False
        for dep_id in st.spec.needs:
            dep_jobs = [other for other in states if other.spec.pr == st.spec.pr and other.spec.job_id == dep_id]
            if any(other.finished_at is None for other in dep_jobs):
                return False
        return True

    def pick_next(slot: int) -> JobState | None:
        running_jobs = [st for st in slots.values() if st is not None]
        compiling_now = sum(1 for st in running_jobs if st.spec.compiling)
        compiling_by_pr = {
            pr: sum(1 for st in running_jobs if st.spec.pr == pr and st.spec.compiling)
            for pr in ("PR-A", "PR-B")
        }
        running_by_pr = {
            pr: sum(1 for st in running_jobs if st.spec.pr == pr)
            for pr in ("PR-A", "PR-B")
        }
        building_prs = {st.spec.pr for st in running_jobs if st.spec.job_id in ("scope", "build")}
        ready = [
            st for st in states
            if st.started_at is None and deps_satisfied(st)
            and (not st.spec.compiling or (
                compiling_now < max_compiling
                and (not fair_share or compiling_by_pr[st.spec.pr] < 1)
            ))
            and not (
                fair_share
                and running_by_pr[st.spec.pr] >= 4
                and any(other != st.spec.pr for other in building_prs)
            )
        ]
        if not ready:
            return None

        def sort_key(st: JobState):
            prio = first_order.index(st.spec.job_id) if st.spec.job_id in first_order else len(first_order)
            if fair_share:
                # Balance slots across active PRs, then prioritize critical-path jobs.
                return (running_by_pr[st.spec.pr], prio, st.spec.pr, st.spec.name)
            return (prio, st.spec.pr, st.spec.name)

        return min(ready, key=sort_key)

    while any(st.finished_at is None for st in states):
        # Assign idle slots
        for slot in range(1, SLOT_COUNT + 1):
            if slots[slot] is not None:
                continue
            chosen = pick_next(slot)
            if chosen is None:
                continue
            chosen.started_at = now
            chosen.slot = slot
            if chosen.spec.uses_cache and chosen.spec.uses_cache in warm_caches:
                chosen.cache_hit = True
            else:
                chosen.remaining_work_s += chosen.spec.cold_build_s
            slots[slot] = chosen

        active = [(slot, st) for slot, st in slots.items() if st is not None]
        if not active:
            raise RuntimeError("Deadlock in build-1 simulation")

        # Track RAM pressure
        host_ram = sum(st.spec.ram_gib for _, st in active)
        peak_ram = max(peak_ram, host_ram)
        if host_ram > HOST_RAM_GIB:
            host_oom = True
        if any(st.spec.ram_gib > SLOT_RAM_GIB for _, st in active):
            slot_oom = True

        # Compute CPU sharing: baseline uses hard 4-CPU cpuset pinning; optimized uses
        # soft 6-CPU CFS bursting across all 12 host CPUs (`run-ci-job.sh`).
        if soft_cfs:
            total_demand = sum(min(6.0, st.spec.parallelism) for _, st in active if st.remaining_overhead_s <= 0)
            cfs_scale = min(1.0, HOST_CPUS / total_demand) if total_demand > 0 else 1.0
        else:
            cpu_load = [0.0] * HOST_CPUS
            for slot, st in active:
                if st.remaining_overhead_s <= 0:
                    per_cpu = st.spec.parallelism / SLOT_CPUS
                    for cpu in cpusets[slot]:
                        cpu_load[cpu] += per_cpu

        # Advance simulation by dt
        now += dt
        for slot, st in active:
            total_slot_s += dt
            if st.remaining_overhead_s > 0:
                st.remaining_overhead_s = max(0.0, st.remaining_overhead_s - dt)
            else:
                if soft_cfs:
                    speed = cfs_scale
                else:
                    per_cpu = st.spec.parallelism / SLOT_CPUS
                    eff_cpus = sum(
                        per_cpu / max(1.0, cpu_load[cpu])
                        for cpu in cpusets[slot]
                    )
                    speed = eff_cpus / st.spec.parallelism
                st.remaining_work_s = max(0.0, st.remaining_work_s - dt * speed)

            if st.remaining_overhead_s <= 0 and st.remaining_work_s <= 0:
                st.finished_at = now
                if st.spec.populates_cache:
                    warm_caches.add(st.spec.populates_cache)
                slots[slot] = None

    per_pr = {
        pr: max((st.finished_at or 0.0 for st in states if st.spec.pr == pr), default=0.0)
        for pr in ("PR-A", "PR-B")
    }
    timeline = [
        {
            "pr": st.spec.pr,
            "job": st.spec.name,
            "slot": st.slot,
            "start_m": round((st.started_at or 0.0) / 60.0, 2),
            "end_m": round((st.finished_at or 0.0) / 60.0, 2),
            "cache_hit": st.cache_hit,
        }
        for st in sorted(states, key=lambda x: (x.started_at or 0.0, x.slot or 0))
    ]
    return SimulationResult(
        mode=mode,
        scenario=scenario_key,
        total_wall_s=now,
        per_pr_wall_s=per_pr,
        peak_ram_gib=round(peak_ram, 1),
        slot_oom=slot_oom,
        host_oom=host_oom,
        total_slot_s=total_slot_s,
        jobs_run=len(states),
        jobs_skipped_zero_cost=skipped_zero,
        timeline=timeline,
    )


def format_report(cpu_scale: float = 1.0, show_timeline: str | None = None) -> tuple[str, bool]:
    lines = [
        f"Build-1 Server Simulation ({HOST_CPUS} CPUs, {HOST_RAM_GIB:.0f} GiB RAM, {SLOT_COUNT} slots x soft 6-CPU CFS / {SLOT_RAM_GIB:.0f} GiB, cpu_scale={cpu_scale:.2f}x)",
        f"Target: <= {TARGET_MAX_MINUTES:.0f}.0 min total wall-clock for TWO PRs running side by side",
        "",
        f"{'Scenario':<22} | {'Before (Serial)':>15} | {'Before (2x Par)':>15} | {'After (1 PR)':>12} | {'After (2x Par)':>14} | {'PR-A / PR-B':>13} | {'Peak RAM':>8} | {'Status':>6}",
        "-" * 123,
    ]
    all_pass = True
    for key in SCENARIOS:
        b_ser = simulate(key, "before_serial", cpu_scale=cpu_scale)
        b_par = simulate(key, "before_parallel", cpu_scale=cpu_scale)
        single = simulate(key, "after_single", cpu_scale=cpu_scale)
        after = simulate(key, "after_parallel", cpu_scale=cpu_scale)
        after_m = after.total_wall_s / 60.0
        ok = after_m <= TARGET_MAX_MINUTES and not after.host_oom and not after.slot_oom
        all_pass = all_pass and ok
        ram_warn = "!" if b_par.host_oom else ""
        lines.append(
            f"{key:<22} | "
            f"{b_ser.total_wall_s/60:>11.1f} min | "
            f"{b_par.total_wall_s/60:>10.1f}m{ram_warn:>4} | "
            f"{single.total_wall_s/60:>8.1f} min | "
            f"{after_m:>10.1f} min | "
            f"{after.per_pr_wall_s['PR-A']/60:>5.1f}m / {after.per_pr_wall_s['PR-B']/60:>4.1f}m | "
            f"{after.peak_ram_gib:>5.1f} GiB | "
            f"{'PASS' if ok else 'FAIL':>6}"
        )
        if show_timeline == key:
            lines.append("")
            lines.append(f"  After-state slot timeline for {key} ({SCENARIOS[key]['title']}):")
            for entry in after.timeline:
                hit = " [turbo-hit]" if entry["cache_hit"] else ""
                lines.append(
                    f"    slot {entry['slot']} | {entry['start_m']:5.1f}m -> {entry['end_m']:5.1f}m | "
                    f"{entry['pr']} | {entry['job']}{hit}"
                )
            lines.append("")
    lines.append("")
    lines.append("Note: '!' on Before (2x Par) indicates host RAM exceeded 60 GiB (OOM risk).")
    return "\n".join(lines), all_pass


def simulate_fleet(
    scenario_key: str,
    *,
    hosts: int = 1,
    prs: int = 2,
    cpu_scale: float = 1.0,
    dt: float = 1.0,
) -> dict:
    """Simulate `prs` concurrent PRs distributed across `hosts` identical build-1-sized VPS nodes
    (each with 12 CPUs, 60 GiB RAM, 6 soft-CFS slots, MAX_COMPILING=2, and run-to-host affinity)."""
    scenario = SCENARIOS[scenario_key]
    profiles = [scenario["pr_a"], scenario["pr_b"]]
    host_names = [f"build{i + 1}" for i in range(hosts)]
    # Pin each PR round-robin to the least-loaded host (matches dispatch-server.py affinity).
    host_prs: dict[str, list[tuple[str, dict]]] = {h: [] for h in host_names}
    for idx in range(prs):
        target_host = host_names[idx % hosts]
        host_prs[target_host].append((f"PR-{idx + 1}", profiles[idx % len(profiles)]))

    first_order = (
        "scope", "build", "prepare-api-tests", "api-shards", "team-admin-db",
        "executor-tests", "typecheck", "unit-tests", "api-unit-tests", "images",
    )
    max_wall_s = 0.0
    max_host_ram = 0.0
    per_host_wall: dict[str, float] = {}

    for h, assigned in host_prs.items():
        if not assigned:
            per_host_wall[h] = 0.0
            continue
        specs: list[JobSpec] = []
        pr_names = [p for p, _ in assigned]
        for pr_name, prof in assigned:
            jobs, _ = _optimized_pr_jobs(pr_name, prof, cpu_scale)
            specs.extend(jobs)
        states = [JobState(spec=sp, remaining_overhead_s=sp.overhead_s, remaining_work_s=sp.work_s) for sp in specs]
        warm_caches: set[str] = set()
        slots: dict[int, JobState | None] = {s: None for s in range(1, SLOT_COUNT + 1)}
        now = 0.0
        peak_ram = 0.0

        def deps_ok(st: JobState) -> bool:
            return all(
                all(o.finished_at is not None for o in states if o.spec.pr == st.spec.pr and o.spec.job_id == dep)
                for dep in st.spec.needs
            )

        def pick_next():
            running = [st for st in slots.values() if st is not None]
            comp_now = sum(1 for st in running if st.spec.compiling)
            comp_by_pr = {p: sum(1 for st in running if st.spec.pr == p and st.spec.compiling) for p in pr_names}
            run_by_pr = {p: sum(1 for st in running if st.spec.pr == p) for p in pr_names}
            building_prs = {st.spec.pr for st in running if st.spec.job_id in ("scope", "build")}
            multi = len(pr_names) > 1
            ready = [
                st for st in states
                if st.started_at is None and deps_ok(st)
                and (not st.spec.compiling or (comp_now < 2 and (not multi or comp_by_pr[st.spec.pr] < 1)))
                and not (multi and run_by_pr[st.spec.pr] >= 4 and any(o != st.spec.pr for o in building_prs))
            ]
            if not ready:
                return None
            return min(
                ready,
                key=lambda st: (
                    run_by_pr[st.spec.pr] if multi else 0,
                    first_order.index(st.spec.job_id) if st.spec.job_id in first_order else len(first_order),
                    st.spec.pr,
                    st.spec.name,
                ),
            )

        while any(st.finished_at is None for st in states):
            for s in range(1, SLOT_COUNT + 1):
                if slots[s] is None:
                    chosen = pick_next()
                    if chosen is not None:
                        chosen.started_at = now
                        chosen.slot = s
                        if chosen.spec.uses_cache and chosen.spec.uses_cache in warm_caches:
                            chosen.cache_hit = True
                        slots[s] = chosen
            active = [(s, st) for s, st in slots.items() if st is not None]
            if not active:
                break
            peak_ram = max(peak_ram, sum(st.spec.ram_gib for _, st in active))
            total_demand = sum(min(6.0, st.spec.parallelism) for _, st in active if st.remaining_overhead_s <= 0)
            cfs_scale = min(1.0, HOST_CPUS / total_demand) if total_demand > 0 else 1.0
            now += dt
            for s, st in active:
                if st.remaining_overhead_s > 0:
                    st.remaining_overhead_s = max(0.0, st.remaining_overhead_s - dt)
                else:
                    st.remaining_work_s = max(0.0, st.remaining_work_s - dt * cfs_scale)
                if st.remaining_overhead_s <= 0 and st.remaining_work_s <= 0:
                    st.finished_at = now
                    if st.spec.populates_cache:
                        warm_caches.add(st.spec.populates_cache)
                    slots[s] = None

        per_host_wall[h] = round(now / 60.0, 1)
        max_wall_s = max(max_wall_s, now)
        max_host_ram = max(max_host_ram, peak_ram)

    return {
        "scenario": scenario_key,
        "hosts": hosts,
        "prs": prs,
        "total_min": round(max_wall_s / 60.0, 1),
        "peak_host_ram_gib": round(max_host_ram, 1),
        "per_host_min": per_host_wall,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Simulate build-1 (or an N-host build fleet) running PRs side by side.")
    parser.add_argument("--cpu-scale", type=float, default=1.0, help="CPU duration multiplier (1.0 = calibrated build-1; 1.25 = conservative)")
    parser.add_argument("--timeline", choices=list(SCENARIOS), default=None, help="Print per-slot timeline for one scenario")
    parser.add_argument("--hosts", type=int, default=0, help="Simulate an N-host lane-pinned build fleet (e.g. --hosts 3 --prs 10)")
    parser.add_argument("--prs", type=int, default=10, help="Number of concurrent PRs when --hosts is set (default: 10)")
    parser.add_argument("--json", action="store_true", help="Emit JSON results")
    parser.add_argument("--assert-target", action="store_true", help="Exit non-zero if any after_parallel scenario exceeds 30 min")
    args = parser.parse_args(argv)

    if args.hosts > 0:
        results = [simulate_fleet(key, hosts=args.hosts, prs=args.prs, cpu_scale=args.cpu_scale) for key in SCENARIOS]
        if args.json:
            print(json.dumps(results, indent=2))
        else:
            print(f"Build Fleet Simulation ({args.hosts} hosts x 12 CPUs / 60 GiB / 6 slots, {args.prs} concurrent PRs, cpu_scale={args.cpu_scale:.2f}x)")
            print(f"{'Scenario':<22} | {'Wall Clock':>10} | {'Peak Host RAM':>13} | {'Status':>6}")
            print("-" * 62)
            for row in results:
                ok = row["total_min"] <= TARGET_MAX_MINUTES and row["peak_host_ram_gib"] <= HOST_RAM_GIB
                print(f"{row['scenario']:<22} | {row['total_min']:>7.1f} min | {row['peak_host_ram_gib']:>9.1f} GiB | {'PASS' if ok else 'FAIL':>6}")
        ok = all(r["total_min"] <= TARGET_MAX_MINUTES and r["peak_host_ram_gib"] <= HOST_RAM_GIB for r in results)
        return 0 if (not args.assert_target or ok) else 1

    if args.json:
        payload = {
            key: {
                mode: {
                    "total_min": round(res.total_wall_s / 60.0, 2),
                    "pr_a_min": round(res.per_pr_wall_s["PR-A"] / 60.0, 2),
                    "pr_b_min": round(res.per_pr_wall_s["PR-B"] / 60.0, 2),
                    "peak_ram_gib": res.peak_ram_gib,
                    "host_oom": res.host_oom,
                    "jobs_run": res.jobs_run,
                    "jobs_skipped_zero_cost": res.jobs_skipped_zero_cost,
                }
                for mode in ("before_serial", "before_parallel", "after_parallel")
                for res in (simulate(key, mode, cpu_scale=args.cpu_scale),)
            }
            for key in SCENARIOS
        }
        print(json.dumps(payload, indent=2))
        ok = all(v["after_parallel"]["total_min"] <= TARGET_MAX_MINUTES and not v["after_parallel"]["host_oom"] for v in payload.values())
        return 0 if (not args.assert_target or ok) else 1

    report, ok = format_report(cpu_scale=args.cpu_scale, show_timeline=args.timeline)
    print(report)
    return 0 if (not args.assert_target or ok) else 1


if __name__ == "__main__":
    sys.exit(main())
