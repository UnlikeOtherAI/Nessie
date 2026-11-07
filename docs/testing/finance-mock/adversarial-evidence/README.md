# Finance adversarial screenshot evidence

The [index](index.json) enumerates 1,124 visibly changed page/state/device pairs
and maps each to labelled Before and After sheets. Every enumerated pair appears
side by side in the fixes PR description. Compact mock controls affect the whole
catalog, so these captures include every source page; no unchanged context pages
were added merely to illustrate navigation.

The complete baseline is `8893ce8f5152a573ebe62617c8468a1d993a17ca` and the final
product revision is `745ce145c9653b153b2b3f8c5ce6f5e56970e24d`. Both full sweeps
render 547 desktop and 547 phone layouts at 1280/390 pixels. Another 18 paired
captures cover representative 768/1024-pixel layouts and Midnight theme. Each
source capture uses matching fixture state, viewport and theme preference.

Interaction-state Before captures from the reviewers use
`56e48b2be8cc520b91bebb2fa3948aff9db75d83`, recorded per row in the index. The
Finance renderer and navigation source are identical between that revision and
the full baseline; `git diff` over those paths is empty. The ordinary phone menu
pair shows the previous authored menu and the shared Nessie menu reached by the
same Finance menu action with the same fixture preferences.

The baseline checkout changed only the capture harness: a fresh browser page per
layout, font/image readiness and a separate Vite cache. No baseline product
source was changed. The default layout sweeps each pass all 22 continuous user
journeys. The final Sol and Opus defect replays each pass 27 expectations.
Source comparison covers all 24,992 nodes and source image bytes.

Raw screenshots, expected/observed results and logs remain outside worktrees:
`D:\BuildArtifacts\nessie\finance-adversarial-fixes-20261107`. The original
failing review captures remain under the sibling Sol and Opus audit directories.
The generated JPEG sheets are review evidence; use the raw PNGs to inspect a
particular control at original resolution.

Generate the sheets with `node admin/e2e/finance-mock/review-evidence.mjs`, setting
`FINANCE_EVIDENCE_DIR` to that raw artifact root. After committing the evidence,
set `FINANCE_EVIDENCE_REF` to its immutable commit and use `--body-only` to produce
the PR description without regenerating images. Both scripts and all browser
replays run locally, never in CI.

These are fictional frontend flows with stubbed shell sign-in. They do not
verify live SSO, native installations, Site Agent execution, a financial provider
or database behavior. English imported financial copy is explicitly approved;
Nessie navigation and mock notices are translated into all seven locales.
