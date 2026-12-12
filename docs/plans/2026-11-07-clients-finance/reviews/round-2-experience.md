# Round 2 — User journeys and product completeness

The revised plan closes the main round-1 design failures. Three gaps remain: cold links cannot yet preserve the promised authority identity, saved drafts lack a defined owning list and route, and the reciprocal Clients doorway has no explicit rollout rule. These are documentation findings, not demonstrated product defects. P1 is coherent as a restricted read-only foundation; it is not yet useful accounting and should be described that way.

## Scope and evidence

Reviewed exact base aa2ea5e3b3189e58835c1eb71f74cd04d537913e on 7 November 2026. Assigned worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-42e7cfd2; branch: t3/experience-journey-review. Read AGENTS.md, all seven discovery documents, round-1-experience.md and the prior-finding dispositions in decisions.md. Applied UnlikeOtherAI/nessie-skills Unslop through the GitHub connector after local gh reported missing authentication.

Rechecked admin/src/pages/FinancePage.tsx, admin/src/navigation/finance-surfaces.ts and admin/src/navigation/section-feature-flags.ts. FinancePage still always renders FinanceMockScreen; the navigation registry currently defines only the root and one-segment mock detail; Finance remains superuser-gated. Proposed live routes and components are therefore future contracts. No browser, account, provider, native, accessibility or translation execution occurred. No build, server or subagent was started. All evaluation additions below remain unchecked.

## R2-EXPERIENCE-01 — high — Cold links lose the immutable authority anchor

Plan evidence: experience.md, First useful release, proposes /finance/live/clients/:provider/:teamId/:objectId/:recordId with the validated authority binding in registered route state. Navigation and recovery promises reload and expired-session recovery of the same reference. architecture.md, Reference contract, includes authorityBindingId in identity and expressly forbids resolving an old native ID in a replaced namespace. P1 has no required persistent binding table; P2 establishes its lifecycle later.

Concrete sequence: authority A contains business object 7, record 42. A person copies the live context URL. The connection is replaced by authority B, which also has object 7, record 42. A fresh browser opens the copied URL after sign-in. It has neither the original navigation state nor A's binding. Resolving against current B selects a different customer; refusing every state-less URL defeats the promised valid cold-link recovery. Browser reload preserving history state does not establish copied-link behavior.

Existing source evidence: finance-surfaces.ts has no live parser or reference persistence to settle this; FinancePage has no alternate live resolver. This is an unresolved target contract rather than proof of a currently shipped misrouting bug.

Coordinator decision: choose a cold-link representation that carries or resolves the immutable binding without depending on session history, and establish its identity lifecycle before W04. An identifier in the URL is allowed by the existing privacy rule; document explicit refusal for retired bindings. If P1 cannot guarantee durable binding identity, narrow its cold-link promise and make the limitation visible rather than resolving against whichever namespace is current.

- [ ] R2-EXP-001 Extend UI-005/REF-003: copy a link under A, replace authority with B reusing object/record IDs, then open it in a new browser and after expired-session sign-in. Expect A-bound resolution or binding_changed refusal. Assert no B label, action or assistant observation. Record URL, binding generations, route parser outcome and requests. Repeat unchanged-authority cold entry to prove valid links still work.

## R2-EXPERIENCE-02 — high — A durable draft has no specified way back in

Plan evidence: experience.md, Surface and action matrix and P2 create and return, defines invoice draft editing, receipts and reload. implementation.md W06 owns persistence and create-return, while W08 client lists depend on relevant W07 capabilities. No exact live draft list, draft route, resume entry or deletion doorway is assigned. The only concrete live routes identify clients. architecture.md says draft deletion differs from invoice cancellation but does not give that action a home.

Concrete sequence: save a GBP 120 draft for customer A, leave Finance, close the tab, then return from Finance home on another browser. Reload of an already-open server draft is no longer available. P1 client context says records unavailable; the later shared list is tied to W07/W08. A person can create durable work in P2 without a specified list from which to resume it. Creating another draft to recover the first would undermine the duplicate/recovery policy.

Coordinator decision: make P2 include a minimal authorised draft inventory and stable draft detail route, reachable from Finance home and the initiating client's shared component. Define status, resume, deliberate discard/delete, and an unknown-operation entry that survives leaving the original tab. Do not make issuance or W08 financial balances prerequisites for finding drafts. The route must identify the document independently of a still-readable CRM label, since links survive CRM outages.

- [ ] R2-EXP-002 Add W06 acceptance: save drafts of GBP 120 and GBP 80 for two clients, close all tabs, sign in afresh and resume each through its real list doorway. Expect exact server revisions and amounts, no new draft. Repeat CRM unavailable, revoked draft access and deletion while another tab edits. Expect permitted recovery, safe refusal and a conflict respectively; never disappearance presented as successful save. Retain route traces, draft IDs, receipts and observed state.

## R2-EXPERIENCE-03 — medium — Clients can become an unintended rollout bypass

Plan evidence: README Safe transition and implementation.md Permission matrix preserve platform-superAdmin rollout independently of organisation administration and Finance grants. experience.md adds a Finance section to business/person/generic CRM surfaces but states rollout-denied behavior only for Finance home. W04 cites broad UI cases; none explicitly exercises the reciprocal tab for a non-superAdmin CRM reader.

Source evidence: section-feature-flags.ts gates the finance navigation section with superuser. A Finance component mounted inside Clients belongs to a different navigation section, so that constant alone does not specify its exposure. This is not a claim that today's unimplemented tab bypasses anything.

Concrete sequence: an ordinary organisation admin opens a business URL with section=finance, or a generic mapped-person equivalent. Should the section be absent, refused, or read-only? If component availability follows CRM permissions alone, P1 is quietly exposed outside the retained rollout policy. If hidden only in tabs, a direct section URL remains ambiguous.

Coordinator decision: state a shared capability predicate for every reciprocal doorway, direct section route and live endpoint. Define a safe destination/message for a stale bookmarked section after rollout removal. Exercise organisation owner/admin separately from platform superAdmin and separately from Finance grants. This does not require expanding rollout.

- [ ] R2-EXP-003 Extend UI-001/002 and W04: test business, mapped-person and generic-person Finance sections for ordinary CRM reader, organisation admin, platform superAdmin without required grant, and fully entitled pilot. Click and cold-open each. Expect consistent documented exposure/refusal, no demo fallback and no protected request before admission. Record role/capability matrix and route/network evidence.

## Prior findings and remaining gates

R1-EXPERIENCE-01 is design-resolved by separate typed live/demo dispatch; -02 by reciprocal business/person/generic sections; -03 by independent billing roles; -04 by deferred creation and exact callback/receipt recovery; -06 by typed unavailable versus empty states; -07 by explicit seven-locale, phone, keyboard and bridge requirements. None is implementation-verified. R1-EXPERIENCE-05 is partially resolved: registered navigation and server draft intent are accepted, but cold authority identity and draft re-entry remain open as findings 01 and 02. Rollout consistency qualifies the closure of -02.

Before W04, settle cold-reference identity and reciprocal rollout behavior. Before W06, assign draft inventory/routes and recovery entry points. W05 should also turn mandatory commercial fields into stage-specific form requirements with linked errors and editable draft saving; issuance validation alone is not usability evidence. Existing UI-011/013 and MONEY-010 should cover those states when exact jurisdiction requirements exist. No extra speculative workflow is requested. Keep every evaluation box unchecked until its supported interface and observed result exist.
