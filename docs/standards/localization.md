# Localization

The admin uses one `i18next` instance, initialized in
`admin/src/i18n/i18n.ts` and exposed through `LocalizationProvider`.
For a UOA session, the account-level choice is UOA's ecosystem-wide
`global.locale` setting. Nessie reads and writes it through the server using
the verified UOA domain hash and the fresh access token produced during the
serialized refresh. That token remains transient server memory. The refresh
uses UOA's namespace contract: `GET /settings/me/global` reads
`settings.locale`, and `PATCH /settings/me/global` writes
`{ "settings": { "locale": "..." } }`; a successful write must echo the
stored locale. The refresh
response carries the locale to the client; a failed write still applies the
renewed Nessie session and reports failure so the language picker can roll
back. UOA sessions never persist `User.preferences.language`; any legacy local
value is removed atomically when the signed-in account is read.

For a deployment without UOA, the account-level choice remains
`User.preferences.language`, validated by `UserPreferencesSchema` and saved
through `PATCH /api/auth/me/preferences`. `nessie.language` in local storage
is only a first-paint hint and is refreshed from the authenticated account
preference. The root document's `lang` attribute follows the active language.
The sign-in screen offers the same seven-language picker before sending a
person to SSO. A pre-login choice is staged in the 30-day, SameSite=Lax
`nessie.pending_locale` cookie on the app origin and takes precedence over
the local-storage first-paint hint. With neither, the picker preselects the
first supported language from the browser's ordered interface languages. If
none match, it looks up the device's country through GeoJS and chooses a
supported language where the country has a clear match. A failed or ambiguous
lookup uses British English. The GeoJS request has a 1.5-second limit and
occurs only when the browser offers no supported language. The device contacts
GeoJS directly, so that service sees its IP; Nessie retains no lookup result.
Automatic suggestions are not saved to the account. A person changing the
selection explicitly stages the cookie.
On UOA code exchange, Nessie writes the choice to UOA `global.locale` after
verifying the login and before returning the session; the client clears the
cookie after a successful write. If that
write fails, the signed-in client retries and retains the cookie until UOA
confirms it. A local login saves the staged choice through the preferences
endpoint and clears the cookie after confirmation. The SSO provider's own
pages are outside Nessie's localization surface. Nessie's sign-in completion
and local bootstrap screens use the same selected language.
The desktop app and phones from before the app core receive the same selected
code in the `nessie:account` message as `language: '<language-code>'`
(for example, `language: 'en-GB'`); the message continues to include the
existing avatar, display name, presence and focus fields.
The `nessie:locale` message publishes the choice before authentication so
their native chrome uses the sign-in screen's language too.
Native update prompts wait until the stored or bridged locale is available.
The apps' own sign-in screen (`mobile/src/core/sign-in/screens/SignedOutScreen.tsx`)
has the same picker. Its choice waits on the device under
`nessie.native-language.chosen`, goes with the code exchange as `locale`, and
is saved after the sign-in when that write failed
(`mobile/src/core/services/language.ts`).
The platform push test request carries the selected app language, and its APNs
notification title and body use the matching server-side copy.

Supported language codes are `en-GB` (source and default), `en-US`, `cs`,
`de`, `fr`, `it`, and `es`. The account menu lists each with a regional emoji
flag and its native language name.

## Product names in translations

A Docs spreadsheet is "Spreadsheet" in every language: the English word, kept
as a product name and inflected only as the language inflects a loanword
("Nový spreadsheet", "das Spreadsheet", "lo spreadsheet"). A table in Docs ›
Tables uses the language's own word (Tabulka, Tabelle, Tabla, Tableau,
Tabella). Before 19 November 2026 several languages called a spreadsheet by
their word for table, which made "New → Table" and "New → Spreadsheet" read
the same. The website follows the same rule
([website localisation](website-localisation.md#writing-and-translating)).

## Server-generated push copy

The worker localizes built-in push titles and body templates per recipient for
no-IdP accounts, using the validated `User.preferences.language` value. Dynamic
names, channel labels, task/page titles and message content remain unchanged.
Unknown or absent local language values use `en-GB`.
The worker push catalog is checked by its exhaustive `UiLanguage`/key types and
by a test for nonempty copy and matching placeholders across all seven locales.

UOA recipients use `global.locale` as the sole language authority. The
background worker currently has no safe fresh-read path: UOA locale reads need
an access token produced by the API's serialized session refresh, and rotating
the stored upstream credential from a worker delivery would race that owner.
Until the API exposes a safe recipient-locale read to queued deliveries, UOA
push copy uses `en-GB`; it must not read or persist `User.preferences.language`
for an SSO recipient. This is a delivery-path limitation, not a second locale
preference.

## Catalog contract

Catalogs live at
`admin/src/i18n/locales/<language>/<namespace>.json`. A namespace belongs to a
feature, and its source catalog is British English in the `en-GB` directory.
Every non-scoped namespace must be registered in `admin/src/i18n/namespaces.ts`.
There are no per-locale `catalog.ts` registries: `admin/vite.locale-assets.ts`
discovers each language directory under `admin/src/i18n/locales/` and merges
every `*.json` namespace file present in that directory at build and dev time.
Translation lint checks `namespaces.ts`, `admin/src/i18n/catalogs.ts`,
`admin/src/i18n/interface-languages.json`, and every JSON namespace file across
all supported languages, and rejects leftover `catalog.ts` files.

### Loading one language at a time

Each language is emitted as its own static fingerprinted JSON asset
(`admin-assets/locale-<code>-<hash>.json` in the production build, with `.br.json`
and `.gz.json` precompressed copies), so a browser downloads only the language
it shows without compiling locale data into Rollup JS chunks. The seven catalogs
together are several megabytes and grow with every feature; they once made up
most of the admin's 10.5 MB entry script. `admin/vite.locale-assets.ts` exposes
`virtual:nessie-locale-urls` (resolved via
`new URL(import.meta.ROLLUP_FILE_URL_<refId>, import.meta.url).href` in production
so nested SPA routes resolve cleanly, and served live from disk at
`/__nessie_locales/<code>.json` with `Cache-Control: no-store` in Vite dev),
while `admin/src/i18n/locale-catalog-loader.ts` reads the JSON files directly
from disk in Node `tsx` unit tests without entering the Vite browser bundle.
`admin/src/i18n/catalogs.ts` memoizes one in-flight `Promise<LocaleCatalog>` per
language and evicts rejected promises so retries work cleanly. `i18n.ts` gives
i18next a small backend that reads namespaces from that loaded catalog. `main.tsx`
still resolves the starting language exactly as described above and awaits
`initializeLocalization()` before the first render, which waits for that one
JSON catalog. Every `i18n.changeLanguage()` — the language picker, the account
preference, a site-agent frame's host language — loads the new catalog first
and switches only once it has arrived, so the previous language stays on
screen meanwhile and no raw key is painted. Only exact supported codes are
loaded (`load: 'currentOnly'`), and there is no fallback language
(`fallbackLng: false`): translation lint keeps every catalog complete against
`en-GB`, so loading British English beside another language would only double
the download. A key missing from the active catalog renders as the key.
A small number of presentation helpers import one `en-GB` namespace JSON
directly as a safe default for copy needed outside i18next. The build gives
each such namespace a small chunk of its own (`i18n-en-GB-<namespace>`) that
only the helper's lazy chunk loads. Keep such imports to the few that need them;
every one adds to the initial download wherever its helper is loaded.
Tests that compare catalogs read all seven from `admin/test/support/catalogs.ts`.
A locale JSON asset that 404s or returns an invalid payload after a deploy
dispatches a `vite:preloadError` `CustomEvent` on `window` and reloads or prompts
through `admin/src/lib/build-freshness.ts` and
`admin/src/lib/native-admin-cache.ts`, like any other stale-release asset.
`admin/scripts/check-bundle-budget.mjs` verifies that every supported language
ships a precompressed static `admin-assets/locale-<code>-<hash>.json` asset and
no compiled `locale-*.js` chunks exist.

### Interface-scoped namespaces

An interface published in fewer languages than the admin declares itself in
`admin/src/i18n/interface-languages.json`: a namespace prefix and its
languages, British English first. Today that is the family interface,
`family-` in `en-GB` and `cs`; the website does the same for its family site in
`web/src/i18n/site-languages.json`. Every namespace whose name starts with the
prefix is then:

- required in the interface's languages and optional in the others. A language
  that carries one anyway is checked against `en-GB` like any other catalog;
- included automatically when present in `admin/src/i18n/locales/<language>/`,
  and never in `translationNamespaces`, so a work session never loads it;
- loaded on demand by the screen that uses it (`useTranslation('family-home')`).
  A language without it reads it from the interface's first language through
  the same catalog backend, so a family member reading German still sees
  English family words rather than keys.

`scripts/lint-translations.mjs` reads the declaration through
`scripts/lint-translation-scopes.mjs`, so a new namespace with the prefix is
covered without changing the check; `scripts/lint-translation-scopes.test.mjs`
holds the rules. The family's language choice (`LanguageSelect`) offers the
interface's languages only (`interfaceLanguages`). The family namespaces are
`family-shell` (the rail, tab bar and More) and one per section,
`family-<section>` ([the family shell](../navigation/overview.md#family-shell)).

Catalogs are JSON objects whose leaf keys and value types match across all
seven languages. Prefer short semantic keys, for example:

```json
{
  "title": "Projects",
  "created": "Created by {{name}}",
  "item_one": "{{count}} item",
  "item_other": "{{count}} items"
}
```

Use `useTranslation('<namespace>')` in React components. Non-component code
building header actions receives the owning component's bound translator, so
its labels, tooltips and accessible names follow the viewer's language.
Other non-component code
imports the shared `i18n` singleton and calls
`i18n.t('key', { ns: '<namespace>', name })`. Interpolation uses i18next's
`{{name}}` form; plurals use i18next's locale-aware suffixes such as `_one`,
`_other`, `_few`, and `_many`, with the `count` option. Keep interpolation
variables consistent across translations.
Format dates and relative times with the active locale through `Intl`;
`admin/src/i18n/formatters.ts` provides the shared short relative-time form.
The shared `status-sentences.ts` keeps status codes and tones stable while its
labels and remedies come from the `statusSentences` catalog at display time.
Schedule descriptions use the trigger catalog; custom timing is detected from
the expression, not by comparing translated copy.
Conversation list timestamps use the same active locale for weekday and date
labels; model-written conversation text and suggested questions remain data.
Conversation records mark an absent stored title with `titleIsDefault`; the
client translates that generated label while preserving every authored title,
including one that happens to match the English default.
Server-generated run failures persist a stable key as content and an
`agentFailureNotice` metadata record; optional provider/model identifiers remain
structured data. No English notice is stored beside the key. The shared message
row resolves the viewer's current catalog at display time, as do copy actions,
message-reference excerpts and conversation-list previews. `stream.done` carries
the same metadata so the immediate reply does not expose the key while waiting
for a refetch. Conversation records carry `lastMessageNotice` independently of
plain authored previews. Unknown notice keys show the localized generic failure;
model and human content remain unchanged. Failure pushes use the existing generic
reply notification, keeping keys out of OS notifications. Locale remains client/
UOA-owned; no locale mirror is introduced by notice persistence.
The iPhone's native conversation resolves the same record in
`ChatAgentFailureNotice.swift`, from `agentFailure.*` copy kept verbatim in
`NativeChat.xcstrings`, for assistant messages that are not person-authored;
`mobile/src/lib/native-agent-failure-notice.test.ts` keeps its table equal to the
schema's keys and the web copy in every locale, and the `agent-failure-notice`
suite of `test:ios-chat` checks the presenter. The phone shows `work_idle`
without the idle minutes.

Pause, cancel, budget, approval and access message notices use the same typed
presentation contract. Existing `runStop` and `approvalGate` metadata carries a
`notice` with `version: 1`; exact resource waits use `accessNotice.notice`. The
message body stores original partial model output alone, or the key when no
answer exists. The client appends a translated suffix, formats work counts in
the viewer's locale, and preserves model-authored review reasons. Historical
rows without that explicit envelope retain their exact existing content; no
English suffix is detected or stripped. Delegated owner posts retain their
attribution and may carry a mixed notice only with both valid server-stamped
delegation IDs and no person-authorship marker. Ordinary human messages do not
opt in. The same eligibility check governs previews and push rereads. These
message notices do not localize unrelated approval-request headlines/reasons
or other card payloads; remaining paths are recorded in the
[conversation notice audit](../testing/conversation-notice-audit.md).

All user-visible application text belongs in catalogs: navigation, forms,
validation, empty/loading/error states, dialogs, notifications and accessible
labels. Dynamic user content, code, user-authored documents, provider output,
protocols, logs, and system/developer prompts are data or instructions rather
than application UI and remain untranslated. Do not translate stable machine
identifiers, API values, or user-authored content.

## Clients bilingual conversation messages

When conversation translation is active in Clients, every message leads with
the operator's selected language. An inbound provider message uses its cached
model translation as the primary body and keeps the customer's exact words
below it. An automatically translated reply persists the operator's source
body and the source and target language tags on the outbound message; the
exact body sent through email, SMS or a connected social channel remains the
message's provider body. This retained pair lets the operator's wording remain
primary after a reload or an idempotent send recovery.

The other participant's language appears directly below the primary body in
smaller text, led by the regional emoji flag derived from that text's language
tag. Unknown languages omit the flag rather than guessing a country. The text
is limited to two lines by default and offers localized Show more and Show less
controls only when it overflows. The row says whether the customer wrote it or
it was sent to the customer and names the language. The message menu's
original-language view shows the provider body by itself. Copy uses the body
currently presented as primary. Turning conversation translation off returns
the timeline to provider bodies alone.

Moving copy into a catalog translates it; it does not rewrite it. A status
label translates the reviewed label, never the code it maps from: ticket work
a limit ended is `failed` on the wire and reads “stopped”. A shortened line
keeps what the reader decides on — who acted, what did not happen or who was
not woken, and a remedy's exact condition: starting ticket work takes the
right to edit the board, so “a person with board access” is wrong. Where a
protocol sentence exists (`TICKET_TRIGGER_SKIP_SENTENCES`,
`DOCUMENT_TRIGGER_SKIP_SENTENCES`), the catalog line says no less than it.
The New message address book localizes the built-in agents' displayed names
and roles from `agentKind` or `systemSlug`; custom agent names and roles stay
as their authors wrote them.
When a panel displays text drawn from model context, give the displayed text
its own catalog copy and keep decisions tied to stable identifiers rather than
translated labels.
User-visible errors must map known structured error codes to catalog messages;
unknown server or exception prose uses a localized generic fallback. Keep raw
diagnostic detail in existing safe logs only, never as UI copy.
Phone route-parent labels are resolved centrally by
`PhoneNavigationProvider` through `navigation/route-back-labels.ts`; keep
route descriptors' English labels as stable lookup values and add corresponding
translations under `shell.navigation.parents`. Labels registered by a live
overlay owner are already localized by that feature and must pass through
unchanged.

New namespaces should keep their files feature-owned and focused. Avoid one
global catalog per language: independent page work can then add a namespace
without creating conflicts in unrelated features. CI verifies matching key
paths, nonempty values, and that each runtime locale map imports its own
catalog. A locale may add plural categories reported by `Intl.PluralRules`
beside an English `_one`/`_other` pair, including Czech `_few` and the
supported locales' `_many` forms. The advanced audit checks their placeholders
against the English `_other` form.
Run `pnpm audit:translations` on demand for interpolation, copied English
sentences, and missing Czech `_few` forms. These checks can flag intentional
copy, so human review remains responsible for accuracy and wording that fits
the control.
`pnpm audit:raw-ui-strings` uses the TypeScript parser to find literal JSX
text, conditional and interpolated JSX copy, and presentation attributes.
Resolve each reported string by translating it or confirming that it is a
technical example; `--check` exits nonzero while candidates remain. Strings
constructed outside JSX and native wrappers need separate review.
The root `pnpm lint` CI job runs that check and its parser tests alongside
catalog completeness and native-wrapper key checks.
The remaining legacy computer-management copy is exempted by exact filename
in the raw-string checker, never by a directory or page-name prefix. Remove
each exception as that surface is translated; new computer pages and panels
are checked from their first commit.
Connected accounts and their provider permissions, project-tool links, model
subscriptions, device pairing, and settings-owned model and paired-agent
controls use the `settingsConnections` namespace. Google capability IDs remain
stable keys under `googleCapability`; only their labels and descriptions are
translated.
The `common` namespace contains controls reused across features, such as
dialogs, pickers, pagination and attachment previews.
Choose idiomatic short labels for constrained controls, especially the 65px
desktop rail. Check every supported language in a rendered browser at the
control's real width; a complete catalog alone cannot prove the words fit.
The English rail calls the Knowledge section “Docs”; its full section name
remains “Knowledge” where there is room.
The rail also uses `navigation.projectsRail` for a short visible project label;
its link keeps the full `navigation.projects` name for accessibility and hover.
The admin passes localized copy to the shared `@nessie/sign-in-surface`
components, including their download links and illustrative showcase. The
public website may continue to use the package's British English defaults.

Operational usage and budgets translate their modes, scope labels, warnings,
spending summaries and unknown-price state through `opsBudget`. Presentation
helpers resolve the shared i18n language when called, not when imported, so an
open screen follows a language change. Number and currency formatting uses the
same active locale; estimated USD remains USD. Budget identifiers, enforcement,
periods and stored amounts are unchanged.

Automated-review transport and format failures carry structural fallback reason
keys. Conversation notices translate those application-authored reasons; genuine
model-review reasons remain authored text. Approval-request card reasons are a
separate presentation contract recorded in the conversation notice audit.

Literal concatenated translation keys such as t('states.' + state) are checked as
catalog subtrees. The literal prefix must have translated descendant leaves; missing
prefixes still fail. A bare literal t('states.') is not a leaf and fails. Dynamic
suffixes remain the caller's typed responsibility, while every locale must retain
the complete leaf set and required interpolation tokens.
