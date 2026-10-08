# FullSend production evaluation — 7 October 2026

This is an in-progress real-provider evaluation, not a completion report. The
companies and input figures are fictional; successful tool execution, saved
records, model routing and rendered results must be real.

## Table of Contents

- [Tracked acceptance checklist](checklist.md)
- [Method and fixed business scenarios](method-and-scenarios.md)
- [Production evidence](production-evidence.md)
- [Everyday production retest — 8 October](everyday-retest-2026-10-08.md)
- [Repair verification and completion criteria](repair-verification.md)
- [Full tool inventory](../fullsend-tool-coverage-2026-10-07.md)
- [Apps evidence](../fullsend-apps-evidence-2026-10-07.md)
- [Expanded Goal and context fixture proof](../fullsend-goals-context-completion-2026-10-08.md)

## Current release gate

The completed repair release merged through
[PR #1158](https://github.com/UnlikeOtherAI/Nessie/pull/1158) at
`23e6600eececf5813a99c79f0aef2f8e7569453c` on 8 October at 09:16 UTC.
All required checks passed on branch head `3b1759bdd`: CI `37753336604` and
Desktop CI `37753336679`. Normal Deploy workflow `37755496942` succeeded.
Independent inspection confirmed healthy API/admin/web and the running worker
on the merged image tag and the verified identical-tree OCI revision.
The follow-on integration branch is `codex/fullsend-evaluation-completion`.
It contains the independently verified OAuth recovery and expanded Goal/context
fixtures, typed provider-refusal handling and the verified parallel context
evidence repair (focused database gate 7/7, zero skips). Memory usability and
the production progress card are completing their gates.
Ledger's companion repair merged as PR #63 (`1b769cf`); normal Deploy
`37758724692` succeeded and both running containers are healthy. Its images
do not carry a source-revision label, so the workflow supplies revision evidence.

The initial release does not close the outstanding acceptance cases. Production
card wiring, live Goal/context proofs, app authentication, industry workflows and
memory usability/learning remain tracked in the checklist. One small DeepWater
job completed; no further paid DeepWater job is planned. The user's instruction
to finish authorizes the previously previewed Setup-first card wiring.
