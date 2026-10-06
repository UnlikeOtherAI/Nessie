# Custom themes

Account → Appearance owns theme selection and administration. The page's
Upload Custom Theme action opens the ZIP upload dialog. Uploaded themes share
the built-in grid; their swatches use their authored rail, accent and text.
Organisation palettes remain editable through the existing link on this page.

A member chooses an account theme or Use team default. Team defaults override
organisation defaults; an explicit account choice wins. A choice unavailable
after a team switch or deletion resolves to that team's default. Deleting an
organisation theme clears its default references in every team atomically.
The organisation shares themes as settings; team uploads never cross teams.

Organisation administrators can upload, delete and set defaults at either
scope. Team administrators can manage their selected team's themes. Bound
tenants resolve both roles through a fresh UOA `/org/me` response; local
installations use their own roles. Members see selection without management
controls. Personal text size still scales rem-based theme typography, and
reduced motion overrides uploaded motion durations.

## ZIP format

Download example in the upload dialog supplies a complete ZIP. It contains
one root `theme.json`, UTF-8 JSON, at most 32 KiB expanded, and optionally
its referenced `organization.png` and `team.png`; the entire ZIP is at most
128 KiB. Encrypted archives, duplicate entries, unreferenced assets,
unsupported compression and malformed archives are rejected. Archives are
never extracted or retained; only validated theme data is stored.

The strict version 1 manifest has `version: 1`, a `name` of 1–60 characters,
`appearance` (`light` or `dark`) and `colors` containing every `THEME_TOKENS`
key in `packages/schemas/src/organization-theme.ts`. Opaque values use
`#rrggbb`; uppercase normalizes to lowercase. Transparency is allowed only
on overlay, soft-fill and border tokens as `{ "hex": "#rrggbb", "alpha": 0.0 }`.
`tx`, `tx2` and `tx3` meet 4.5:1 on `main`, `panel`, `sb` and `rail`;
`lnk` meets it on `main` and `panel`, `on-accent` on `accent`, and
`danger-text` on `main`. Accent against `main` meets 3:1. These are the checked
pairs, not a blanket guarantee for every composed translucent surface.
Error messages identify the offending token and surface.

Optional `navigation: { "appearance": "dark", "colors": { ... } }` supplies a
second complete palette using the same token allowlist and contrast checks.
The root palette continues to paint work surfaces and body-portalled overlays;
navigation paints the shared header, rail, lists, navigational pages and native
chrome probe. Omitted navigation uses the root palette. Focus mode overrides
both through its existing neutral scopes. Theme preview artwork and swatches
use navigation colours when supplied.

Optional supported settings:

| Object | Properties | Values |
| --- | --- | --- |
| `typography` | `body`, `display`, `documentTitle`, `mono` | `system`, `sans-serif`, `serif`, `monospace`, `source-serif` |
| `typography` | `baseSize`, `lineHeight` | 0.75–1.25 rem; 1.2–2 |
| `typography` | `normal`, `medium`, `semibold`, `bold` | 100–900, multiples of 100 |
| `radii` | `sm`, `md`, `lg`, `xl`, `panel` | 0–40 px |
| `spacing` | `pageGutter` | 0.5–2 rem |
| `motion` | `fast`, `base`, `easing` | 0–500 ms; `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out` |

The optional `logos` object names either or both fixed root files:
`{ "organization": "organization.png", "team": "team.png" }`. Each image
must be a static PNG, at most 32 KiB, 1–1024 pixels wide and 1–256 pixels high.
The decoder bounds actual inflated pixels, verifies CRCs, rejects animation
and re-encodes pixels without metadata; canonical images also fit 32 KiB.
Logos retain their proportions. The organisation wordmark appears in desktop
chrome and the existing Teams menu header on phones. Theme cards and upload
preview show artwork on its authored rail colour.

The selected theme's organisation logo has no profile override. Its team logo
is a default for the selected team: authenticated UOA uploaded/provider avatars
override it, and generated avatars or a missing avatar yield to it. The relay's
`x-uoa-avatar-source` header determines this, never URL patterns. An unknown
valid avatar conservatively retains the existing image. Existing team-avatar
upload/removal remains in team settings, owned and stored solely by UOA.
Removing an override restores the theme default. Other team rows retain their
own UOA avatars. Switching theme, team or account and deletion retire the skin
logos with the selected theme. Native team chrome accepts only the bounded PNG
data URI produced from the same validated theme; overrides retain URL
revalidation and revision refresh. Native theme logos use contain sizing to
preserve their proportions; uploaded/provider avatar images retain cover sizing.
Web identity tiles and the native bridge reuse `admin/src/lib/team-avatar.ts`,
backed by the existing authenticated blob hook; primitives import no facade.

Unknown properties are errors. Custom layouts, other assets, font files, URLs,
HTML, JavaScript and arbitrary CSS are unsupported. Structural viewport,
native chrome geometry, stacking layers and navigation motion are application
contracts and are not theme properties.

## Storage and API

Parsed catalogs use existing `ScopedSetting` rows at organisation/team scope
under reserved `appearance.themeCatalog`. Each scope has at most 20 themes and
3 MiB total validated JSON, including canonical logo pairs. One organisation advisory transaction lock
serializes upload/default/deletion, including cross-team reference cleanup.
The mutation service writes the audit event in the same transaction. Generic
scoped-setting writes reject this key, including the runtime write boundary;
generic HTTP reads reject it to preserve selected-team listing.

`GET /api/themes` returns organisation themes plus only the selected team's
themes, defaults and permissions. `GET /api/themes/example` returns a base64
ZIP; `POST /api/themes/preview` validates `{ archive }` and returns
`{ manifest, logos? }`, with canonical base64/dimensions per logo. Upload is
`POST /api/themes` with `{ archive, scope, makeDefault }`; defaults use
`PUT /api/themes/default` with `{ scope, value }` (`null` inherits); delete is
`DELETE /api/themes/:id?scope=team|organization`. Archive is bounded base64.
Account preferences use `custom:<uuid>` or `team-default`; custom selection
is verified against the current catalog by the preferences route.

The existing runtime style block, first-paint CSS cache and native palette
observer also carry uploaded themes. Local custom choices never transfer to a
different signed-in account; signed-out canonical pages drop tenant CSS once
session restoration completes. Built-in selection makes uploaded CSS inert.

Focused verification: `DATABASE_URL=… pnpm exec turbo run test:custom-themes
--filter=@nessie/schemas --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/mobile
--concurrency=2`. The browser flow uses `pnpm --filter @nessie/admin
test:e2e:custom-themes` with this worktree's ports and a dedicated migrated
database. It covers upload errors, upload/default/select/reload/delete,
keyboard dismissal, long names and a 390px viewport. It also uploads both
[brand examples](examples/themes/README.md), captures their Channels screens
and checks shell/phone branding and upload/remove avatar precedence. Themes,
channels and messages use the real local API; only the external UOA avatar
response/mutation boundary is stubbed, with its authoritative source headers.
