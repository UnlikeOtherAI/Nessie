# Classic palette verification

Classic now follows the user's open Slack reference: plum navigation, warm
lavender labels, a pale selected row with dark plum ink, and neutral charcoal
content on a near-white work surface. Other themes and typography are unchanged.

The reference was inspected in the integrated browser on 22 October 2026 at
1007 × 1037. Only appearance measurements were used. The private reference
captures are excluded from this repository; every committed screenshot uses
synthetic people, projects and API responses.

| Role | Observed reference | Classic |
| --- | --- | --- |
| Content text | `#1d1c1d` | `#1f1e1f` |
| Secondary text | `#454447` | `#474649` |
| Muted text | `#5e5d60` | `#605f62` |
| Reading surface | `#ffffff` | `#fdfdfd` |
| Plum action | `#83388a` | `#853a8c` |
| Selected row | `#f9edff` | `#fbeffd` |
| Selected ink | `#39063a` | `#3b083c` |
| Content link | `#1264a3` | `#1466a5` |
| Sidebar | Gradient plus translucent lavender, near `#542b55` | Flat `#562d57` |

The rail uses `#3d123e`, a representative shade near the observed gradient.
The offset is about two RGB steps, with white channels moved down rather than
clipped. Functional status colors keep their established roles. Nessie's
system font stack, weight, scale controls and personal scale preference stay
unchanged; Slack's measured body used its own Lato face at 15px.

## Captures

The Before UI sources match `30f9d27e89`; the After sources match `8bf8f1b6cf`.
The same browser harness, data, viewport and default text scale were used for
both. The reference-size captures show the same synthetic Profile screen;
the original live Nessie comparison used the person's existing small text scale.

There are 30 matching pairs:

- Reference size, 1007 × 1037: Profile, account menu, status dialog.
- Desktop, 1280 × 900: Profile, account menu, status dialog, Appearance,
  channel, project list loading/error/recovered, board empty state, People,
  Clients dashboard and document reader with tree navigation.
- Phone, 390 × 844 with touch: Profile, Appearance, channel, project list
  loading/error/recovered, board, People, Clients, document reader, and the
  Channels, Projects, Admin, Settings and Clients menu roots.

Images are in `before/` and `after/`. The PR embeds every pair directly.
The local-only journey is `pnpm --filter @nessie/admin test:e2e:classic-theme`;
its switches are documented in [focused gates](../../testing/focused-gates.md).
The loading/error/retry sequence holds the directory response, returns 503,
then supplies valid rows when Retry is pressed.

## Checks

Maxis ran the headless Chromium journeys and the focused Turbo
`@nessie/admin test:custom-themes` task: 99 passed, none skipped. Its explicit
unused frontend database URL does not claim PostgreSQL coverage. The browser
checks assert no page errors and AA contrast for body, muted, navigation,
selected-row and navigation recovery-action text. Measured ratios are 16.3:1,
6.2:1, 8.0:1, 14.7:1 and 6.9:1.

Translation lint passed for all seven locales. All eleven other built-in
palette blocks are byte-for-byte unchanged and override every changed root
color token. Native app inputs are unchanged; no native build or installation
is needed. The hosted sign-in palette payload mirrors Classic's new content
colors; external UOA login rendering is not covered by the local fixture.
