# Chat virtualization implementation evidence

Every growing admin chat uses one shared transcript engine. Histories of up to
40 renderable rows stay in normal flow; larger histories enable TanStack
measurement/windowing without replacing the component or its existing rows.
Fixed inbox previews remain static through the same row contract. The complete
surface/doorway map and deliberate exclusions are in the
[chat transcript standard](../../standards/chat-virtualization.md#surfaces).

## Verified revisions

| Revision | Verification | Result |
| --- | --- | --- |
| `4d278487a` | `pnpm --filter @nessie/admin test:e2e:chat-virtualization`, local Minis Chromium headless, 1280×844 and 390×844 | Full shared-engine 2,000-message journey, warmed benchmark, threshold cases, 20 production-adapter cases, four media cases and six mail scope/policy cases passed |
| `2d09bb4de` | `node admin/e2e/chat-virtualization/scope-run.mjs`, same host/viewports | Threshold, mail scope/policy, same/earlier-day top prepend, pre-collapsed day, fixed-date mid-history prepend and four channel/preview adapter cases passed |
| `35dab7c89` | `node admin/e2e/chat-virtualization/scope-run.mjs --date-focus`, same host/viewports | Eight same/earlier/pre-collapsed date and A→B→A focus cases passed, including an already-focused SVG chevron click before reparenting |
| `35dab7c89` | Maxis Windows, `pnpm exec turbo run typecheck test:chat-virtualization test:ui:chat-virtualization --filter=@nessie/admin --concurrency=2` | 22/22 tasks passed, 19 dependency cache hits, 33.627 s; eight unit tests and seven UI tests passed, zero skipped |
| `35dab7c89` | All changed admin TypeScript/TSX/MJS ESLint; `pnpm lint:translations`; combined `git diff --check` | Passed; all seven supported languages |

Browser runs used this worktree's fixed API/admin pair 5484/5485 and a fresh,
owned Vite server. The runner checked HTTP and `@vite/client`; fixture APIs are
mocked, and no dev API or new database was started. UI gates ran locally only.
Maxis tests received the existing development Postgres URL through private stdin and
an owned loopback tunnel; these selected admin suites made no database changes.
All owned servers, Chromium processes and temporary tunnels were stopped.
No native component changed, so no local native bundle was built.

The full run preceded the final narrow date-prefix/focus corrections; the
follow-up rows above state exactly which final-source behavior was rerun.
Independent read-only review verified exact form/portal/footer DOM identity,
focus, values and anchors at both widths, then reviewed the final mail scope,
measurement policy and date-prefix/focus seam. It closed with no remaining
source findings. Accessibility evidence is DOM semantics, keyboard/focus and
live-region ownership assertions, not verification of screen-reader speech.

## Measured work and cost

Primary raw data: [final-measurements.json](final-measurements.json), captured by
the successful full run at `4d278487a`. A single browser context warms both modes
across all counts before three alternating measured trials per mode/count.
Each number is React Profiler render work summed across the mount or append
commits. Parentheses show the three-trial minimum–maximum, in milliseconds.
Network loading and animation-frame settling are excluded from these timings.
This synthetic development fixture is not a production latency guarantee.

| Messages | Full DOM mount | Shared mount | Full DOM append | Shared append |
| --- | --- | --- | --- | --- |
| 5 | 3.1 (2.5–3.2) | 4.4 (3.8–5.7) | 1.4 (1.3–1.5) | 2.3 (2.0–2.3) |
| 20 | 10.1 (8.7–10.5) | 15.2 (14.5–15.6) | 3.2 (3.1–3.9) | 4.4 (4.4–6.3) |
| 40 | 19.4 (18.5–19.9) | 27.2 (23.2–28.5) | 7.6 (6.3–7.7) | 7.9 (6.8–8.0) |
| 41 | 19.5 (17.6–21.7) | 18.3 (16.5–19.9) | 6.3 (5.5–7.6) | 5.4 (4.6–5.6) |
| 2000 | 474.1 (365.4–488.9) | 23.3 (10.8–25.8) | 82.4 (69.0–112.3) | 6.6 (5.9–8.2) |

The shared path adds measurable small-history work: median mount differences
were 1.3 ms at five rows, 5.1 ms at 20 and 7.8 ms at 40; median append differences
were 0.9, 1.2 and 0.3 ms. The 40-row append crosses the windowing threshold.
The largest individual shared mount/append commit for the short histories was
13.0 ms in this run; for 2,000 rows it was 9.6 ms. These measurements do not
support a claim of zero overhead. Keeping small histories in normal flow and
fixed previews static avoids unnecessary windowing observers and preserves the
large-history benefit. The 2,000-row fixture mounted 10 message rows on desktop
and nine on phone after reset, versus 2,000 in the full-DOM baseline. Idle
production-adapter checks enforced fewer than 60 rows; active forms, overlays,
selection and playback intentionally retain their owning rows beyond that range.

The separate two-frame append wall-clock diagnostic was 25.1 ms desktop and
18.2 ms phone. It includes browser frame scheduling and is not a settled-render
or production interaction latency measurement.

The explicitly declared `@tanstack/react-virtual` 3.14.21/core 3.19.6 dependency
has an isolated minified module estimate of 34,108 bytes, or 10,346 bytes gzip.
[Library size method](library-size.json): esbuild ESM bundle/minify, ES2022,
`useVirtualizer`/`defaultRangeExtractor` exports, React/ReactDOM external. This is
not the final application chunk delta; a prior transitive copy does not imply
zero bundle cost.

Earlier diagnostic datasets are retained for transparency, not used as final
performance claims: [initial](measurements.json), [memo](memo-measurements.json),
[adaptive](adaptive-measurements.json), [adaptive commits](adaptive-commits.json),
[per-count warmup](warmed-measurements.json) and
[global warmup](warmed-global-measurements.json). Early iterations exposed extra
small-history renders and a content-sized mail bootstrap failure; those were
fixed and the final green runs above supersede them.

## Covered behavior and limits

The durable journey covers prepend/trim and stable owner scopes, pinned and
unpinned append/stream growth, dynamic iframe measurement, viewport resize,
message reveal/highlight outside the window, keyboard traversal, reader
expansion/image choices, optimistic rows, portalled actions, dirty secret form
retention, and requested/playing/paused/removed/failed video. Threshold checks
verify the same form, picker, media and footer nodes survive 40↔41 crossings.
The leading date is a bounded control outside the engine, reused from the same
divider renderer; earlier-day prepends retain collapse state and semantic focus
when the old divider moves into virtual history. No identity DTO, entitlement,
selected-team boundary, navigation framework or product UI was added.

Above 40 rows, native browser Find and Select all only see mounted content.
Channel product search/message links still load and reveal message IDs;
per-message Copy uses complete message content. Mail readers do not necessarily
have equivalent full-thread search. Selected rows remain mounted for supported
native copy selections. Adapter permission/server behavior remains covered by
its existing suites; the synthetic fixtures do not establish real-provider
network or production-device performance.

## Selected rendered evidence

These screenshots are tracked so they survive worktree cleanup. All 20 adapter
cases rendered at both widths during the full run; this selection covers each
adapter and the fixed preview surface. The channel/preview images were refreshed
by the focused `2d09bb4de` run; other images are from the full `4d278487a` run.

| Desktop 1280 px | Phone 390 px |
| --- | --- |
| [Channel](1280-channel-adapter.png) | [Channel](390-channel-adapter.png) |
| [Designer](1280-designer-adapter.png) | [Mailbox](390-mail-adapter.png) |
| [Research planner](1280-brief-adapter.png) | [Connected mail](390-connected-adapter.png) |
| [Clients conversation](1280-clients-adapter.png) | [Live voice](390-voice-adapter.png) |
| [Clients sender](1280-sender-adapter.png) | [Dirty secret form](390-form-adapter.png) |
| [Bounded inbox previews](1280-preview-adapter.png) | |
