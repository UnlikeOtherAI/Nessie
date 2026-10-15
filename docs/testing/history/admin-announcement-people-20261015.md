# Completed announcement nullable-person evidence — 2026-10-15

Preserved intact from [the Admin audit evidence](../admin-audit-remediation.md#announcement-confirmation-people). The completed source, timer correction and nullable-person verification below are unchanged.

## Announcement confirmation people

Reviewed prerequisite e73b520d5 / parent 9698b4fef makes confirmation-status
displayName nullable while retaining each subject/local-user ID and receipt
facts. The owning surface and doorway remain AnnouncementConfirmationControl
inside the announcement message and its existing View confirmations button.
No extra roster enumeration, avatar, surface or status group is added.

The single production consumer's inline Person type now accepts string|null,
and its existing list renders userDisplayLabel for canonical null. The shared
localized Unknown user caption replaces blank text. IDs, group sizes, receipt
timestamps, eligible/live intersection, visibility-driven Seen, acknowledgment
and manual reminder authority/actions stay in their existing paths. Reminder
ACKs contain queued counts only; no copied person data enters the status query.

The authored exact-one-file local-only UI gate
test:ui:announcement-confirmation-people mounts the actual control and its
query, opens View confirmations, refreshes named data to null for the same
three IDs and compares unchanged DTO facts/group counts. It then checks the
same reminder POST/body and queued/pending behavior. It is a UI test excluded
from the ordinary unit/CI runner. The authored headless entry
test:e2e:announcement-confirmation-people plans four named/null cases at
1280/390, named-to-null refreshes, retained group IDs/counts, one visible Seen,
one acknowledgment and one reminder action with unchanged message ID/body.
Runs use unique external directories and nested browser/server/context
cleanup; startup status 200 plus @vite/client is captured explicitly.

Source lint/whitespace checks pass; no UI-test/compiler/server/browser task has
run for this checkpoint. Runtime allocation and combined review remain
pending. The successful Clients proof was not repeated: its completed assignee
section is preserved exactly in linked history to keep this active guide
within its size limit. Clients message proof and its archived call history
remain unchanged. No broad announcement/audit suite or UOA/Store work is added.

### Announcement UI fixture timer correction

The first allocated UI gate froze clean ed0f5a072e9943eeb42a563bb1f18fc8ac1dc8e4,
tree 8f65d49bf896a41eb4b2cdf87975724c757990ea identical to parent db09adc4d.
Its one actual-consumer test printed an assertion pass (1038.254 ms), but the
runner did not exit, so this is not a completed green gate. The original log
is retained externally as announcement-confirmation-people/gate-ed0f5a072-ui.log.
Admin typecheck and the browser journey did not start.

Source inspection of the installed TanStack implementation identified the
fixture's browser mutation GC timers: mutation observer removal schedules the
default five-minute timeout, while MutationCache.clear clears its sets without
destroying those timers. The fixture had set query gcTime to Infinity only.
It now also sets mutation gcTime to Infinity, preserving normal unmount/cache
cleanup without a blanket process force-exit or product change.

Before repair, the exact owned PNPM wrapper/task and descendant worktree
ancestry were verified and saved as gate-ed0f5a072-owned-hang.json. Only that
ephemeral test tree was stopped; the interrupted runner exited 1. Follow-up
inventory found zero recorded-tree survivors, zero owned worktree children
and zero listeners on 5584/5585. The slot was explicitly released before the
test-only correction. Unrelated processes and the held UOA reservation were
untouched. No runtime retry occurred at this correction checkpoint; source
lint/whitespace checks pass and fresh review/allocation precede a rerun.

### Completed announcement consumer verification

The corrected allocation froze clean e42b1330de5b1a6a09333c410de947314bd03013,
tree acbd8f3cdf07a90d04d38033cf784aee4f2b1f35 identical to parent d7f9fa662.
The one-case local-only actual-consumer UI gate passed with zero skips and
exited normally: all 10 Turbo tasks successful, 9 cached, 4.249 seconds,
exit zero. The mutation timer correction fixed fixture cleanup without a
forced process exit. Serial Admin typecheck passed all 11 tasks, 10 cached,
35.346 seconds, exit zero; Admin actually ran. Both used Maxis, normal Turbo
dependencies, concurrency 1, a 5 GiB heap, TZ=UTC and an exported frontend
dummy DATABASE_URL. Source stayed frozen through every check.

All four authored named/null headless cases passed at 1280/390, exit zero.
All ten screenshots in external announcement-confirmation-people/run-fekTUk
were inspected: status, named-to-null refresh and reminded/acknowledged states.
The existing View confirmations doorway rendered three honest groups with
the same stable subject IDs and counts. Null names used Unknown user while
reminder markers remained. Each case issued one visibility-driven Seen, one
acknowledgment and one manual reminder POST to the same message ID with the
same empty bodies. Queued feedback, pending-reminder button removal and the
disabled acknowledged control remained intact. The run's health.json records
HTTP 200 and @vite/client startup verification. Controlled API fixtures are
not PostgreSQL or live UOA/eligibility proof.

Logs use the gate-e42b1330d prefix under that external evidence root. The
original interrupted ed0 timer-hang log and owned-tree diagnostic remain
preserved. No old Clients/call suite, broad announcement/audit suite, native
task or UOA work was repeated. After normal runner/browser/Vite exit, the
scoped command-line, gate-window and ancestry audit reported zero owned
children, zero scoped-shell descendants and zero listeners on 5584/5585.
The compiler/browser slot was explicitly released before this evidence-only
commit; unrelated processes and the held UOA reservation were untouched.

