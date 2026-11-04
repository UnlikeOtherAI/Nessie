# CRM person experience verification

People now open on an Overview with permitted contact facts, open follow-ups,
the latest note or interaction, and directional relationships. Timeline adds
notes and records interactions in DeepCRM. Follow-ups reuse Nessie’s existing
task, assignee, reminder and Alerts flow. No customer data is copied into a
second CRM store.

## Scope and entry points

- Clients → People → person opens Overview. Add note opens its form in Timeline.
- Manage relationships (Add relationship when empty) opens the shared native
  relationship editor. Standard employment links work without profile mapping.
  Company stays protected in Details; existing employment must be unlinked
  before a different company is linked. Hidden and derived references stay
  protected, including through the inverse direction.
- Add follow-up opens the existing task form. Reminder defaults to the due time;
  the summary names its assignee, due time, overdue state and reminder time.
- Admin Clients has channels, saved replies and translation. The Customer records
  storage entry, lifecycle setup gear and profile-setup links are removed.
- Old storage URLs redirect to the DeepCRM app. Old profile-setup URLs redirect
  to People. Automatic connection recovery rereads People; it does not open a
  wizard. Fields and Record types manage custom data, not storage providers.
- HubSpot remains an agent connector. It is not a record authority or a storage
  option. Advanced profile proposal APIs remain machine-only.

The Monica comparison is in [the repository analysis](2026-11-04-monica-crm-analysis.md).
This change adopts interaction patterns; no Monica source code is imported.

## Rendered verification

The browser journey runs headless Chromium on Windows Maxis, with the real
Nessie router/components and synthetic HTTP fixtures. Desktop is 1280×900;
phone is 390×900. Matching Before captures use actual base `13a700451c`.
Candidate code is `873e557eec`; its product code is identical to `b56a94b64b`.
Both widths passed with zero page errors or horizontal overflow. There are
37 After and 20 matching-base screenshots in [the evidence directory](assets/crm-person-20261104).

The journey uses the person doorway, follows a related company, unlinks and
relinks employment through the picker, adds a note, preserves a failed-save
draft and retries it, confirms a native write, logs a call, reloads the
saved timeline, creates a reminder-bearing follow-up and completes it. It
also checks read failure/Retry, empty states, retired routes, and removed
setup doorways. HTTP fixtures establish rendered behavior; they do not prove
live DeepCRM writes or actual reminder delivery.

The base and candidate use separate Vite caches because they share dependency
junctions. A first capture stalled in dependency prebundling before the page
loaded. Isolating those caches resolved it. One runner navigation race was
fixed by waiting for the destination's section control before selecting it.

## Focused checks

- Maxis: `pnpm exec turbo run test:crm-journal --filter=@nessie/api --concurrency=2`
  passed 6 tests with zero skips against isolated PostgreSQL on port 55473.
  Exact-human/team/schema confirmation reauthorization, redaction, cursor
  forwarding, anchored directional relationships, email logging without sending,
  and native employment-link policy are covered. A preceding retry used the
  wrong database port and failed explicitly; it was rerun on the verified port.
- Translation lint passes for all seven supported locales. Focused ESLint on the
  final person, timeline, relationship UI/API and native-link contract check passes.
- Navigation and native-input regression gates passed earlier in this change.
  Browser-only schemas are not native build inputs. No native app was built,
  installed or released for this work.

## Visual review

The UI-design skill's required Opus review examined desktop and phone images.
Adopted changes include direct Add note, clear save actions, readable frozen
confirmation inputs, a single confirmation row, localized dates without seconds,
overdue wording, assignee labels, time-zone labels, directional relationship
labels and chevrons, shorter read-error spacing, and specific failed-save copy.

Review dispositions:

- The connection repair link does retry the automatic authority read by opening
  People. Its label is now Try linking again. It does not require provider setup.
- The apparent connected/empty-tools contradiction came from an incomplete
  screenshot fixture. It now uses the existing native tool-group fixture.
- Record types is retained under Custom data: it manages native custom objects,
  not storage or profile onboarding.
- Shared error alignment and tabs remain shared components. They were not forked
  to address preferences in this one screen.
- Cancel closes the note draft; Keep editing would misstate its behavior.
  DeepCRM's confirmation text remains provider-owned rather than promising that
  every team member can read a potentially restricted record.
- Existing People-list channel wording, unrelated app counts, navigation labels,
  and synthetic channel/avatar differences are outside this change.
- Unchanged Follow-ups/task pages are exercised but not captured merely because
  they are steps in the journey. Details and Relationships are captured where
  their rendered header/footer or controls change.

## Live verification

Live browser checks use the internal browser and synthetic records, never the
native app or real customer records. Before deployment, a FullSend person and
company were created through Add contacts and Add business. Their employment
picker was absent; this prompted the native link fix above.

The existing reminder flow was also exercised live: a self-assigned verification
follow-up produced an Alert at its scheduled time, the Alert opened its task,
and Mark done showed Completed. That is evidence for the existing reminder
engine, not yet a claim that this revision is deployed.

A live team-switch attempt returned to FullSend after UOA sign-in rather than
staying on the selected team. Cross-team live verification remains unclaimed
until that flow can be exercised. No other session was signed out.
