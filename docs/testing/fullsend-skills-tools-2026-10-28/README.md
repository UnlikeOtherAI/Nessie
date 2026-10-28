# FullSend agent skills and tool evaluation — 28 October 2026

All three requested models performed actual main inference in FullSend. The
pilots exposed provider request failures, an unusable Skills configuration
doorway, inconsistent skill discovery and broken saved-output links. The
controlled skill comparison is **blocked**, and the wider capability matrix
is **incomplete**. These results do not rank the models or justify removing
workers or skills.

The final bounded inventory contains **15 accepted root runs in 14 threads**,
with 16 durable human prompts: 11 runs completed and four failed. Those run
statuses are not task pass rates. No delegated capability run occurred. Five
runs belong to the initial broad phase; the safe phase has five DeepSeek,
three Haiku and two Qwen runs. One safe DeepSeek run incorporated two prompts,
so it is a contaminated sequential diagnostic.

The source baseline is merge `7e6c0dd67df7f0b02a043c8816c0724b66835dbc`;
the final API and worker image labels identify its branch commit
`16316b51f539d1c35c1f74b8ef2cae9bd3cb49f0`. Local Git comparison confirms
both have the identical tree `68e0438dd330f44d2e5611f8897a468b51a4bb01`.
Those different commit IDs therefore do not establish source-content drift.

The user confirmed FullSend as the intended test team and explicitly authorized
the live tests. Only the exact requested models were used for main inference:

| Requested model | Verified route | What the pilot established |
| --- | --- | --- |
| DeepSeek 4.1 Flash | `deepseek/deepseek-flash`, vendor alias confirmed as V4.1 Flash 1017 | Saved notes and a spreadsheet; natural skill discovery failed twice in the first phase, then recovered in the safer phase; later provider failure stopped expansion |
| Qwen 3.8 27B | `alibaba/qwen3.8-27b` | Saved the requested note correctly; both trials then failed in follow-up review because the emitted thinking/effort fields conflicted |
| Haiku 5.5 | `vercel/anthropic/claude-haiku-5.5` | Saved the requested note correctly; setup guidance missed native Clients; the fresh repeat failed on unsupported assistant prefill |

Workers/review calls and ancillary Jina calls are recorded separately. No
silent model substitution was used. Authoritative provider costs were not
available; internal estimates are not invoices.

## What to do next

Repair these product paths before spending on a larger comparison. These are
recommendations; no product implementation or repair test suite was run here.

1. **Fix provider request compatibility.** Qwen's two failed review calls sent
   `reasoning_effort=medium` while `enable_thinking=false`. Haiku's failed main
   continuation ended with an assistant message that the provider treated as
   unsupported prefill. Add assertions on the actual emitted wire payload for
   main inference, tool continuation, structured utilities, workers and review
   across each supported dialect and effort setting. Preserve real message
   provenance rather than inserting a fake human turn. Re-run the exact failed
   live cases after the focused checks pass.
2. **Restore the Skills controls.** About opens an owned agent while Skills
   reports not found, including after reload and with shared agents. Source
   review identifies likely loss of request-scoped UOA authority custody.
   Test real UOA actors, own-private/shared agents, selected-team denial,
   unavailable authority and transactional edits. Confirm through the ordinary
   headless About → Skills → save → reload journey. Do not bypass authorization
   or write policy tables to create an experimental arm.
3. **Make completed work reachable.** DeepSeek and Haiku saved correct notes,
   but their exact returned links omitted `/fullsend` and opened a session
   error. The same documents reopened through the team-scoped Documents route.
   Test the shared resource-link and Markdown navigation path in the tenant
   host, current tab, new tab and refreshed session. If review fails after a
   save, retain and present the existing output receipt before any retry.
4. **Improve skill retrieval and its contract.** `skills_list` currently treats
   a multiword query as one literal substring. Models repeatedly interpreted
   one empty search as absence of a guide. DeepSeek recovered when it listed
   eligible skills without that query. Compare explicit search semantics and
   empty-result recovery with a thin, policy-filtered startup index of skill
   names, purposes and stable references. Keep bodies on demand. Test informal
   and Czech requests, synonyms, pagination and reference-specific versions.
5. **Repair status and send-receipt ambiguity.** An agent's missing Clients
   tools do not prove the team lacks Clients. Keep those facts separate in
   capability/status responses. Several UI sends showed an uncertain-send
   alert beside a persisted message and completed answer; exact reconciled
   cases had one message key and one run. Test accepted work plus lost response,
   reload and same-key retry without duplicate artifacts or runs.

The [Haiku report](haiku-live.md) and [Skills source review](skills-tab-source-review.md)
give the focused regression proposals. The exact errors and receipts are in
the [safe pilot evidence](safe-model-pilots.md) and its linked JSONL files.

## Resume the experiments after repair

The [tool-group language extension](../tool-group-language-evaluation.md) adds
26 group scenarios and 156 prompts across English wordings, Czech, Spanish and
German. Its [separate live follow-up](../tool-group-language-live-2026-10-28/report.md)
records three DeepSeek To-do trials. These extend the test coverage; they do
not replace or change the 15-run baseline above.

Use the existing [protocol](protocol.md), fresh conversations and equivalent
fictional fixtures. Keep today's failures as the baseline.

- First recheck the failed provider lanes and ordinary Skills controls. Then
  run the same selected natural cases twice for each exact model.
- Compare `setup-clients` excluded, discoverable and loaded at start with the
  same published release, settings and grants. Today's coached DeepSeek retry
  is evidence of recovery, not a controlled always-loaded result.
- Evaluate a single agent with skills against a same-model worker handoff only
  after both paths work. Measure final output, lost handoff details, context,
  latency, usage and cost. Keep workers that earn their cost through isolation,
  restricted tools or useful parallel work.
- Use isolated fixture catalogs to test scale: for example 50, 250 and 1,000
  discoverable descriptions with realistic distractors and permission-denied
  operations. Never expose customer records merely to enlarge the catalog.
  Measure capability selection, schema loading and completed work, not tool
  call count. Only five published skills existed in this live library, so this
  pilot does not establish behavior at massive skill-library scale.
- Treat five user-facing quality choices as a product experiment. Existing
  model curation can reduce the support matrix, while the actual provider,
  model, execution location and funding lane remain inspectable. Start with
  one canonical skill procedure; add small versioned model adaptations only
  where matched tests demonstrate a benefit. Do not create five skill forks
  merely because the picker has five choices.

## Scope and evidence

The first phase exposed 404 UI-listed operations, including 237 MCP operations.
After an unexpected real contacts-list read in the read-only setup case,
broad connector repetitions stopped. The collector did not read or export
those result contents. The safe phase used new fictional test agents with all
237 MCP operations disabled, identical instructions and settings, and no new
project/customer access. This policy change means the two phases are not
matched skill arms. It also means the safer phase cannot prove discovery of
the full connected-tool catalog.

No emails, customer replies, external chat messages, new account connections,
published skill changes or product UI changes were made. The approved Ledger
prerequisite added only the two exact missing model grants through the
canonical audited writer; it did not rotate credentials or change funding.

The coordinator also submitted one tracking prompt into the active spreadsheet
conversation after a new-conversation action failed to navigate. That prompt
is retained as a contaminated sequential diagnostic and excluded from the
fresh-session comparison. That run saved both a packaging-cost sheet and a
readiness sheet before a follow-up review returned HTTP 502. Both saved side
effects are retained; there was no separate case-04 run. All further expansion
stopped on provider failures.
Missing project grants, a safe connected fixture, a permitted online computer
and Skills controls remain explicit blockers; no access workaround was used.

- [Initial evidence and approved prerequisites](evidence.md)
- [Final run inventory and held coverage](final-run-inventory.md)
- [Matched safe model pilots and exact provider diagnostics](safe-model-pilots.md)
- [Qwen report](qwen-live.md)
- [Haiku report and follow-up test proposals](haiku-live.md)
- [Coordinator UI observations and video connection](coordinator-observations.md)
- [Full protocol and unexecuted case bank](protocol.md)

The supplied [video](https://youtu.be/KwmrSON2n-g) was read with the installed
`yt` CLI. Its useful proposal is an empirical comparison of simpler main loops,
on-demand skills and justified workers. These pilots support fixing discovery
and runtime compatibility first. They do not demonstrate that removing skills
or switching every model to the same minimal prompt improves completed work.
