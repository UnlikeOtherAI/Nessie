# Saved CRM record watch review

The eye belongs to the shared DeepCRM record header. It opens the same watch
dialog for people, businesses, locations and custom records. Notifications use
the existing Personal Assistant or selected agent conversation. No storage
choice, CRM onboarding or external-source monitoring is added.

## Browser evidence

On Maxis, the real Vite admin and production React components were exercised
headlessly at 1280×900, 390×900 and 390×660. HTTP fixtures supplied CRM and agent
responses. UI revision `c5ffb8ca01edd746e1f1992a9e7f541de18cfefe` passed 35 captured
states and the complete click journey: start/reload, all four levels, required
criteria, an empty agent list, agent selection, failed save with preserved draft,
conflicting settings/reload, pause/resume, stopped access and failed read/retry.
The short-phone cases assert that Save/Reload is inside the viewport after an
error; Save and Pause are disabled until a conflicting draft is reloaded.

The four matching base headers were rendered from
`99e9f92352cd5f613de25383a04d55f14444806f` with the same fixture, light theme and
viewports. The new test harness was overlaid without changing base UI source.
Images and revision manifests are in `assets/crm-watch-20261104/` and are embedded
side by side in the pull request. New dialog states have no prior equivalent.
Unchanged conversation pages are not included in the screenshot set.

## Functional checks

On Maxis with an isolated, migrated PostgreSQL database outside the checkout,
revision `c5ffb8ca01edd746e1f1992a9e7f541de18cfefe` passed the API/worker record-watch
Turbo gate and six journal/relationship cases. These exercise real preference
writes, current record/schema/owner admission, source revocation, configuration
fences, quiet cursor progress, group deduplication, message/push outboxes and an
agent kickoff/run. The native feed boundary is hermetic in these Nessie tests;
DeepCRM's real SDK/MCP and PostgreSQL feed checks passed in
[DeepCRM PR 9](https://github.com/UnlikeOtherAI/deepcrm.live/pull/9).

The admin menu/cache gate passed 124 cases, focused ESLint and all seven
translation checks passed, and the worker was rebuilt. The API declaration-based
typecheck passed within its unchanged 5 GiB allowance (3,772,045 KB reported by
TypeScript on Node 24). Live Nessie event-to-conversation verification follows
its deployment; local results do not claim that live run or a real model judgement.

## Visual review and dispositions

An Opus reviewer inspected every screenshot as a first-time user in three rounds.
The final review found no blocking defect and considered the changed flow ready.
After integration with main, the same 35 states and both focused database gates
passed again; the watch layout and interactions retain that reviewed design.
Adopted fixes include explicit conflict replacement copy, a primary Reload action,
disabled conflicting writes, automatic recovery-action scrolling, visible
paused/stopped eye labels, single-recipient layout, inline error ownership,
renewed-access instructions, skipped-gap wording, credit disclosure and empty
recipient recovery.

The shared agent privacy pill stays consistent with every other recipient picker.
The dialog keeps its short job title because it is opened directly from a record.
Optional spacing, extra required markers and alternate stopped-action wording
were left within the existing shared control treatment. The final short-phone
click checks prove the recovery actions remain reachable.
