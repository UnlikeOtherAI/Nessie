# Nessie Family focused checks

Every focused gate added for Nessie Family is listed here, so
[the catalogue](../focused-gates.md) carries one line for all of them. Add a
new family gate to this file, never to the catalogue.

## The team interface

A team's interface (`work` or `family`): [focused checks](team-interface.md).

## The family shell

The family shell, its section registration and the scoped family
translations: [focused checks](family-shell.md).

## The family address

A family's address, creation and sign-in from the family website:
[focused checks](family-address.md).

## Sections and capabilities

Each tranche keeps its own gates and its headless journey:

- Chat and a family's starting set: [focused checks](family-chat.md).
- Calendar, calendar visibility and Microsoft calendar:
  [focused checks](family-calendar.md).
- Helpers, recruit audience and the household assistant:
  [focused checks](family-helpers.md); the access a helper is granted when it
  is added: [focused checks](family-helper-tools.md).
- Lists: [focused checks](family-lists.md).
- Me, a person's colour and form of address: [focused checks](family-me.md).
- Supervised members: [focused checks](family-supervision.md); guidance, agent
  hours and allowed agents: [focused checks](family-rules.md); tell a
  supervisor and the safeguarding review: [focused checks](family-outcomes.md);
  the member's own assistant under supervision, and the read starting at the
  mark: [focused checks](family-assistant-supervision.md).
- Parents (each child, people and invitations, the plan):
  [focused checks](family-parents.md).
- Notes and the Safe: [focused checks](family-notes-safe.md); showing and
  editing a saved login or key: [focused checks](family-safe-secrets.md).
- Setup, the hosted sign-in page and connection alerts:
  [focused checks](family-setup.md).
- Home, the family's own addresses for work links, and the consent return
  path: [focused checks](family-home.md).

The journeys share one local team. Run the calendar, supervision and outcomes
journeys each on a freshly migrated database: they count the team's people or
expect a work team, and the shell journey leaves the team a family.

## Native app-name copy

Changes to the native catalogue app-name placeholder use the mobile Turbo
`test` task (`--filter=@nessie/mobile`, with `DATABASE_URL` exported),
including `mobile/src/lib/native-app-copy.test.ts` for catalogue key/token
parity and both display names, and `mobile/src/lib/variant-config.test.ts`
for names from generated Expo configs. Run the local headless
`test:e2e:connection-recovery` journey with its existing preview runtime to
check both names on the recovery screen. Check the update prompt and recovery
screen in each native variant on devices when available; a pure test pass does
not establish native visual verification.

## Native family tabs

With `DATABASE_URL` exported, run `pnpm exec turbo run test:appearance-navigation
--filter=@nessie/mobile` for the closed work/family lists, icons, translated
titles, member omissions, refused payloads, home fallback and phone overflow.
The cases live in `mobile/src/lib/navigation-tabs.test.ts`, beside the existing
bridge, native shell and compact-tab tests selected by that gate. Run mobile
lint and typecheck too. On iOS and Android, open a family team as a parent and
as a member, select direct tabs and More destinations, and switch back to a
work team. These checks require the native runtime; parser tests alone do not
establish native visual verification.
