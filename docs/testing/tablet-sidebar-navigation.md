# Tablet sidebar navigation verification

Tablet sidebar navigation: `pnpm --filter @nessie/admin test:e2e:tablet-sidebar`
checks the production router with a tablet/phone native bridge, section changes,
portrait/landscape/narrow windows and keyboard-height resizing. Native shell
metadata is covered by `@nessie/mobile#test`; compile the mobile TypeScript
and run native device checks when the wrapper changes.
