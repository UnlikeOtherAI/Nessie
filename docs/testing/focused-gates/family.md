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
