# Tablet sidebar navigation verification

Tablet sidebar navigation: `pnpm --filter @nessie/admin test:e2e:tablet-sidebar`
checks the production router with a tablet/phone native bridge, section changes,
portrait/landscape/narrow windows and keyboard-height resizing. Native shell
metadata is covered by `@nessie/mobile#test`; compile the mobile TypeScript
and run native device checks when the wrapper changes.

The admin unit suite (`@nessie/admin#test` through Turbo) also pins native shell
bar publication and creation controls to phone/legacy wrappers, excluding
tablets that advertise the web sidebar. Export DATABASE_URL for Turbo runs.
