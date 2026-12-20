# Nessie Mobile UI — Screenshot & Component Catalogue

Open **[`index.html`](index.html)** in any browser to inspect every component, complex screen flow (including chat, chat actions, threads, open overlays and attachment previews), phone and tablet layout, production usage across Nessie, and tracked component change history.

## Keeping the catalogue up to date

Every change to a component, token, icon or gallery screen in `packages/mobile-ui` must update this catalogue:

```sh
# 1. Capture phone + tablet screenshots (light and dark)
#    iOS (via Builderella on a Mac):
bella submit -C packages/mobile-ui --project nessie --lan-only ios
#    Android Jetpack Compose (against a connected emulator/device):
pnpm --filter @nessie/mobile-ui snapshots:android

# 2. Rebuild catalogue-data.json, optimize screenshots and regenerate index.html
pnpm mobile-ui:catalogue -- --ios-snapshots <ios-snapshots-dir> --android-snapshots <android-snapshots-dir>

# 3. Verify parity and freshness (also run by pnpm lint)
pnpm lint:mobile-ui
```

`catalogue-data.json` records every component's deterministic source fingerprint across SwiftUI, Jetpack Compose and React Native, its production screen usages in `mobile/modules/nessie-chat/`, its approval status (`proposed` vs `approved`), and its tracked revision history. `pnpm lint:mobile-ui` fails if any component source changes without updating the catalogue.

See [docs/standards/mobile-design-system.md](../../standards/mobile-design-system.md) for the mandatory design system rules.
