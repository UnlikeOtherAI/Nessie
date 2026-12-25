---
name: nessie-admin-ui-and-navigation
description: >-
  Nessie admin UI architecture, first-load code splitting, single navigation
  framework, screen bars and native iOS/iPad/Android shells, design system
  tokens, Stitch Design Skills, setup flows, startup appearance, public website
  localisation (web/), and Site Agent Toolbox / embed SDK. Use before designing,
  editing, or testing anything in admin/, web/, or native shell navigation.
---

# Nessie Admin UI, Navigation & Website

## UI design & admin architecture

- Before designing, building, or changing any user-facing interface, consult [Google Labs' Stitch Design Skills](https://github.com/google-labs-code/stitch-skills) — start with [Generate Design](https://github.com/google-labs-code/stitch-skills/blob/main/plugins/stitch-design/skills/generate-design/SKILL.md) for screens and [Design MD](https://github.com/google-labs-code/stitch-skills/blob/main/plugins/stitch-utilities/skills/design-md/SKILL.md) for design systems — and follow [the Nessie UI design skill](../../../skills/ui-design/SKILL.md).
- Follow [admin architecture](../../../docs/standards/admin/architecture.md) and load feature code on demand, never from the shell ([admin first load](../../../docs/standards/admin/first-load.md), gated by `pnpm lint:admin-first-load`). Tracked gaps/criteria: [admin architecture review](../../../docs/reviews/2026-10-16-admin-architecture-review.md).
- Follow [architecture guardrails](../../../docs/architecture.md), [provider system and frontend architecture](../../../docs/provider-system-and-frontend-architecture.md), and [implementation phases](../../../docs/implementation-phases.md).
- **Theming & design system:** All colour lives in `admin/src/styles.css` as tokens; one tab bar (`components/primitives/TabBar.tsx`), one identity tile (`components/primitives/IdentityTile.tsx`), one composer, one dialog shell, no nesting; switches save on press; pass-through pages use menu colour rather than work-surface colour. Read [design system](../../../docs/standards/design-system.md).
- **Related groups:** Use the single `RelatedPanel` component (`pnpm lint:related-surfaces` and [the Related sweep](../../../docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md)).
- **Setup flows:** Anything a person connects to Nessie (a computer, an AI app, an account) follows [setup flows](../../../docs/standards/setup-flows.md).

## Navigation & native shell

- Native screens and components on iOS and Android are built from the mobile design system: load [`nessie-mobile-ui`](../nessie-mobile-ui/SKILL.md) before adding or changing one.
- Navigation, overlays, and Back use one framework, including Admin's Agents tabs and Workflows entry — read [navigation overview](../../../docs/navigation/overview.md) first (and [work team section visibility](../../../docs/navigation/overview.md#work-team-section-visibility)).
- Person actions use `useOpenRoute`; automatic redirects use `useRedirect`. Route composition/action and browser-prerequisite gates run with `pnpm lint:navigation-surfaces`.
- A new route with a fixed address joins `APP_PAGES`, the page map agents send people with, or the exclusions in `admin/test/app-pages.test.ts`: [help and navigation](../../../docs/standards/help-and-navigation.md).
- Screen bars share the `@nessie/screen-bar` descriptor across web and native renderers; read [native shell contract](../../../docs/navigation/native-shell.md) (desktop shell and [file export](../../../docs/navigation/native-shell.md#file-export)) and [native stack](../../../docs/navigation/native-stack.md) (100% native iOS/Android navigation and screens, including native Admin/Settings) before changing data, publishers, actions, or layout.
- **Web, iOS & Android native parity:** Every web change in `admin/` touching Channels (`/channels*`, `/threads`, `/unread-messages`, `/alerts`), Clients (`/comms*`, `/mail*`, `/calendar`, `/compose/clients-*`), Dev, Projects, Finance, or Admin/Settings must ship the matching native app change in the same PR across `mobile/modules/nessie-chat/ios/` (`ChatPath.swift`, `ChannelsHome*.swift`, `ChatPage.swift`, `NativeAgentCard.swift`, `Clients/ClientsRoute.swift`, `Clients*.swift`, `Admin/*.swift`) and `mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/` (including `admin/`), keeping `admin/src/navigation/native-clients-routes.ts`, native string catalogues (`NativeChat.xcstrings` and `Admin.xcstrings`), and tests in sync.
- **Tablet & startup appearance:**
  - Tablet native chrome, Android Gradle pin, and local-only simulator/HTTP fixture: [tablet navigation verification](../../../docs/testing/tablet-sidebar-navigation.md).
  - Appearance must resolve before screen data and first content paint: [startup appearance](../../../docs/testing/startup-appearance.md).
  - Appearance tabs, personal team navigation, and native tab publication: [Appearance navigation](../../../docs/testing/appearance-navigation.md).
  - General switch and project pictures: [project shortcuts](../../../docs/testing/project-shortcuts.md).

## Public website (`web/`) & user docs

- `web/` is the public landing page, prerendered in 41 languages (docs and Solutions included), and also builds `family.nessie.works` ([Nessie Family](../../../docs/plans/2026-11-17-family-teams/overview.md)). Read [website localisation](../../../docs/standards/website-localisation.md) before changing copy, addresses, or build.
- Ship user-visible changes with their `nessie.works/docs` section in the same PR per [product docs skill](../../../skills/product-docs/SKILL.md) (catch up undocumented touched areas and immediate neighbours; ask whether major features get a website article; no private data in screenshots/videos).

## Site Agent Toolbox, Page Help & embed SDK

- Site agent script, Help/Chat pilot, selected-team inference billing, current-page WebMCP index, single-event field fill + explicit focused-field blur, ephemeral screenshots, and reviewed procedures follow [Site Agent Toolbox](../../../docs/site-agent-toolbox.md).
- Shared control adapters & local checks: [capability verification](../../../docs/testing/site-agent-capabilities.md); manual-only live driver: [live driver](../../../docs/testing/site-agent-live.md) (commercial subscription activation stays separate).
- Reusable host-session handoff, frame-only storage, cookie-free renewal/disposal, and typed funding recovery: [embed SDK contract](../../../docs/testing/site-agent-embed-sdk.md#inheriting-the-hosts-selected-team).
- Helper doorway availability, deployment-origin recovery, and desktop/phone retry journey: [helper pilot guide](../../../docs/testing/site-agent-pilot.md).
- Page-assistant resizing, greeting, composer rules, and loading: [layout journey](../../../docs/testing/site-agent-gates.md); shared page specialists: [Page Help](../../../docs/testing/focused-gates/page-help.md).
