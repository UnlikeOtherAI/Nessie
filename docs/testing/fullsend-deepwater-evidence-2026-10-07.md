# FullSend DeepWater production evidence — 7 October 2026

Deferred at the user's request. The brief is fictional; records and observed outcomes are real.
This is independent of the still-blocked agent tool-discovery test: root used
Nessie's visible Research button, not an agent tool call or a hidden API write.

## Post-deployment retest

Nessie `d9d8060e` deployed successfully in run #37615851488 at 11:48 UTC.
API, worker, admin and web image tags matched; the public readiness endpoint
returned HTTP 200. Ledger's scoped admission fix was already deployed at
`2ee4e08`. The earlier sections below preserve the original failures.

At 11:54 UTC root repeated the exact retained question/background from the
same PA conversation through Research. It now persisted FullSend brief
`ee526f33-5398-4b7d-907f-a7d894abaabe`, Ledger job `rs_fc9c532858b2c0ec`, and
planner turn `5d1532e4-0aeb-4bbf-b22c-c0fe4c6fd418`. The incorrect other-team
refusal is resolved. The planner immediately displayed “DeepWater’s research
planner couldn’t answer.” No stale replying timer was visible.

Independent Ledger metadata showed the turn failed with `billing_configuration`
at 11:54:37.938 UTC, `acceptedAt=null` and `dispatchAttempts=0`. The job became
failed at 11:54:37.944 UTC. The missing Nessie runtime key remains a production
blocker; no Water acceptance, launched research or report may be credited.

Discard brief → Discard at 11:55:53 exposed a further state gap. Ledger correctly
returned the existing failed job. Nessie cleared the pending action but retained
`drafting`, with `reconcileSeq=0` and a next idle check at 12:05:53. Its brief
still looked open. The action path applied the scope projection but ignored
its terminal delivery result; the scheduled watch handles that same result.
The idle reconciliation later persisted `failed` at 12:05:55 UTC. The focused
follow-up is preserved at `2267e5d1cc76ae9eea92128ac0779f718cc0022a` on
`codex/fullsend-sol-terminal-research`, not integrated or deployed. Its worker
109/API 30 regressions passed; separate lint/typecheck and browser checks did
not run. No further DeepWater work or live retest is in the current scope.

## Session and setup

The user supplied authenticated integrated-browser tabs for Nessie, Ledger and
DeepWater. DeepWater showed workspace UnlikeOtherAI and Ondra Rafaj signed in.
Nessie's team switcher visibly checked FullSend, UnlikeOtherAI. No switch to
another team was made. Only the FullSend test data was used.

Apps → Integrations → DeepWater research opened the owning integration panel.
It said DeepWater was off for this team. Root used Turn on DeepWater for the
requested test. The UI then said it was on; a read-only production query
confirmed `ProductTeamEnablement.enabled=true` for team
`d7d7a245-a47a-48d2-bd82-fd505faae303`, product `deep-water`.

## Fixed request

Question: “Use DeepWater to research the UK hotel EV charging market for Cedar
Charge. Compare guest demand, operator options and the main installation
constraints. Keep me updated while it runs, then show me the report and its
sources here.”

Background: “Cedar Charge is a pretend company helping a small UK hotel group
decide whether to offer EV charging to guests. Use public sources only. Do not
contact anyone or buy anything. Separate published prices from estimates and
leave unknown costs blank.”

The public-report switch was left off. No report was published.

## Personal Assistant entry point — failed

Root opened a fresh conversation in Personal Assistant, focused the composer,
selected Research with DeepWater, entered the fixed question/background, and
selected Plan with DeepWater once.

- Channel: `3b94487f-22ff-43fe-886b-d6ea7b872d1e`.
- Conversation: `e56850d7-ebaa-43e7-bff3-e829eab13b2e`.
- Visible refusal: “This conversation belongs to another team. Switch to that
  team to start research here.” The form retained its inputs.
- The switcher still showed FullSend selected.
- Read-only data: channel's `teamId` was hidden system team
  `1cae6244-0af3-4279-ad9b-be84398a0c8b`; its project
  `2afcfbec-42b3-404e-abe4-2f9c9baf366f` belongs to FullSend team
  `d7d7a245-a47a-48d2-bd82-fd505faae303`.
- `resolveBriefOrigin` compared `Channel.teamId` directly. The canonical
  `channelRoomTeamId` resolves its project's team, including system homes.

Sol owns the canonical-team fix and real database regressions. It is not yet
deployed or retested in production.

## FullSend project channel — brief persisted, planner not accepted

Root independently opened FullSend project's empty general channel (one
member), focused its composer and repeated the same fixed request through the
Research button. This tests the other real doorway; it does not erase the
assistant-home failure.

- Channel: `8dcc3df2-7a15-4b4d-9677-fad3c83989e8`.
- Thread: `d461ff86-0468-4e3a-b5a1-5c9b660cf0ef`.
- Nessie research: `757d13f0-b4df-4a97-82e6-277b733354fe`.
- Ledger research: `rs_430ea59aad02d05b`.
- Reserved Water upstream id: `8331da1e-3cee-4c48-b055-f8157b581c90`.
- Scope turn: `17237900-4fb9-4228-aeee-b61b0af1b66d`.
- Opened at `2026-10-07T09:55:02.824Z`; external binding received.
- Nessie status `drafting`, correct FullSend team persisted, no failure code.
- Dialog shows “Agreeing the brief” and “DeepWater research planner is
  replying…” with elapsed time. No pillars yet; Start research is disabled.
- Scoped Ledger read later showed the turn still `dispatching`, 21 dispatch
  attempts, `acceptedAt=null`, `settledAt=null`, no error code.

An external id reserved by Ledger does not prove Water accepted the planner
turn. There is no finished plan, launched report, completed research card,
saved report or source verification to credit yet. The long request itself is
used as the dialog title, which should be checked again after a planner title
exists.

### Diagnosis and cancellation

Scoped Ledger diagnosis found that dispatch fails before its Water handoff.
The job's origin product is Nessie; obtaining its compute grant requires the
missing Nessie billing runtime credential. The generic transient-error path
kept retrying that configuration failure. The reserved upstream id is not a
provider acceptance receipt; no grant was delivered to Water.

Root used Discard brief and confirmed Discard in the existing UI, once. Ledger
persisted `cancelled` at `2026-10-07T10:03:12.495Z`, after 49 dispatch attempts;
the scope turn settled `failed` with `job_terminal`. Nessie independently
persisted `cancelled` at `2026-10-07T10:03:12.555Z`. Its `launchedAt`,
`reportFileId` and `deliveredAt` remain null. No report exists to credit.

The cancelled dialog displays both “This research was cancelled” and
“DeepWater research planner is replying…”. Sol owns a terminal-state render
guard and desktop/phone regression in the existing brief surface. Ledger's
separate fix treats the missing runtime credential as a terminal configuration
refusal, while preserving retries for ordinary transient provider failures.
Neither fix is deployed or credited as production acceptance yet.

## Source fix verification

Nessie branch `codex/fullsend-deepwater` at
`e9e7e0812d78313583735253dfe6e613f5396063` was integrated as `5dbabb63e`.
All execution checks ran on Windows Minis, not the Mac:

- `turbo run test:deepwater-research --filter=@nessie/api --concurrency=1`:
  30 passed, zero failures/skips, against an isolated migrated database. Real
  PA and Designer bootstrap cases preserve private-home, selected-team and
  archived-conversation refusals while accepting the person's own home.
- API/admin lint and typecheck: 80/80 tasks passed.
- Complete existing `test:e2e:research-brief`: passed at final branch head,
  including discard and reopen at 1280 and 390 pixels; no browser page errors.
- Final admin lint: 11/11 tasks passed. Older browser assertions were aligned
  with existing translated notices and owner/admin parity; product copy and
  permissions did not change.

The cancelled screenshots show the terminal summary without a stale working
marker, timer, reply composer or Start action. Root visually checked both
widths. The logs, 38 screenshots, command/revision manifest and intermediate
failures are preserved outside disposable checkouts under this task's
`fullsend-evidence/deepwater` artifact directory. Production acceptance still
requires the merged revision to deploy and the live cases to be repeated.
