# Personal project shortcuts

Project settings → General owns the personal “Add to sidebar/tab bar” switch.
It uses the shared Switch and saves the same `navigationSections[teamId]` order
as Appearance → Sections through `/api/auth/me/navigation-sections`.
Any reader who can open the project can choose their
own shortcuts; shared project-edit permission is not required. The preference
maps stable team IDs to at most eighty section/project references, without project identity data.
Saving cleans inaccessible IDs in the selected team while retaining other teams'
choices, so revoked projects cannot exhaust the team's shortcut slots.

The selected team's live project list resolves those IDs. Missing, archived or
inaccessible projects do not become navigation entries. Names and pictures come
from that same list and change with the project. The shared ProjectAvatar draws
the uploaded picture, emoji or default folder in the rail, browser tabs and More.
A 6 px corner arrow identifies the shortcut while preserving the project's mark.
The Appearance table and project picker use the same saved identity.
New shortcuts follow the first two saved sections; Appearance can reorder them.
The existing order is retained when removing a shortcut. Overflow keeps other sections reachable.
Turning a shortcut off removes the personal doorway, not the project.

Native phone shells advertise `projectShortcuts: true`. The hosted UI publishes
`nessie:project-shortcuts` with at most eighty project IDs, names, canonical
project paths, current selection and inline PNG pictures. Pictures are rasterized
at 72 × 72 for directly visible project slots; overflow uses the shared
web avatar without a second native picture read. The native parser accepts at
most 48 KiB and 96 × 96 pixels per PNG and rejects external/blob addresses, duplicate IDs and
non-project paths. This message supplies picture bytes only; the existing
`nessie:navigation-tabs` message owns tab ordering, destinations and selection.
iPhone retains four tabs plus More; Android uses More above six destinations.
The enabled Computers section remains reachable in its saved position.
Android's compact More tab displays the summed attention badges of the
sections moved into it; the original six-tab layout retains its section badges.
Shortcut taps use the existing route dispatcher; section taps retain the tab
ledger. Authentication routes clear native shortcuts. Older wrappers expose
shortcuts through their existing More menu until updated.

The pinned `react-native-bottom-tabs` CocoaPods source patch preserves original
colours by loading asset UIImages with `.alwaysOriginal`. SF Symbols keep their
native selection tint. Rebuild the iOS native container after changing this patch;
replacing JavaScript alone cannot change UIImage rendering. The native shortcut
journey checks orange image/emoji pixels so a monochrome tab cannot pass.

## Verification

Export DATABASE_URL and run `pnpm exec turbo run test typecheck lint
--filter=@nessie/mobile --concurrency=2`. Native parser and projection tests cover
malformed payloads, limits, selection, retained sections and the empty list.

Run the local headless `pnpm --filter @nessie/admin exec node
e2e/navigation/project-shortcuts.mjs` with `PROJECT_SHORTCUT_EVIDENCE` outside
the checkout. It exercises the real General settings route, persistence,
picture/emoji/folder rendering, shortcut navigation, save failure and retry,
access removal and native bridge/More behavior at desktop, tablet and phone
widths. `PROJECT_SHORTCUT_BASELINE=1` captures matching General screens on the
base revision. Attach captures to the PR; do not commit them.

Native wrapper changes also require checking the installed simulator/native
phone bar: turn the switch on, tap the project, check its photo/emoji, open More,
then remove it and confirm the original sections and selection remain available.
