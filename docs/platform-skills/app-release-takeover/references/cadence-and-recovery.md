# Cadence, review and recovery

Agree timezone, exact recurrence, target window, preparation lead time and
missed-window behaviour. Clarify “bimonthly” rather than guessing whether it
means twice monthly or every two months. Distinguish “start preparing”,
“submit for review” and “make available”. Store review duration is uncertain.

Plan backwards from the window using observed build/check/review durations
and a margin appropriate to the app. Propose the preparation date explicitly.
Before that date, the agent should not invent a need to cut a release branch.
At preparation time inspect eligible changes, choose the candidate under the
agreed branch policy, check copy/screenshots/compatibility and begin authorised
builds. Raise a decision only if something needs the manager's judgement.

Use Nessie's existing schedules for recurring preparation and bounded
check-back reminders for in-progress builds, store reviews and machines that
are temporarily offline. Read back saved scheduling state and next activation.
If a requested calendar rule cannot be expressed, say so and propose supported
dated reminders; never claim a nonexistent recurrence. Do not rely on an open
chat or browser tab as the monitor.

Monitor PRs and changelog entries through verified repository events or an
agreed scheduled scan. Check event delivery as well as configuration. Keep a
last-observed revision and revisit new/changed entries without posting repeated
notifications. GitHub [scheduled workflows](https://docs.github.com/en/actions/tutorials/manage-your-work/schedule-issue-creation)
can be delayed; they are not a precise release clock. Reconcile missed windows
on the next wake under the agreed policy rather than silently publishing late.

Offline computers should leave a resumable record and a future wake. Use an
alternative only if its platform, grants, toolchain and signing custody fit.
Never promise to wake a powered-off machine without an installed, authorised
wake mechanism. Ask the owner to keep required computers available when needed.

For every external write preserve target, operation, attempt and receipt.
If a call times out, read live provider state before retrying. Preserve a stuck
submission while fixing its cause. Do not delete it to hide the failure.
Record review correspondence and fixes against the same release. On rejection,
present the reason and remedy and, where authority is not already settled,
offer “Handle it and resubmit” or “I will intervene”.

After availability, inspect the agreed crash, install, upgrade and API-health
signals with actual access. Unknown health is not zero failures. Apply agreed
thresholds and escalation; never invent numeric thresholds or silently halt a
rollout without authority. Pausing rollout does not downgrade installed apps.
Coordinate a forward fix or a genuinely supported rollback, preserving data.

Close only after verifying intended version/platform/channel and completing
the agreed monitoring, or explicitly record the remaining blocker. Cancel only
obsolete reminders, not active release attempts. Keep release evidence and
decisions; clean up only task-owned temporary workspaces and artifacts after
the retention period. Never delete signing keys or another session's work.
