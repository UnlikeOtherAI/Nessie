# Localization

One `i18next` instance: `admin/src/i18n/i18n.ts` (`LocalizationProvider`). Root `lang` tracks active code. Codes: `en-GB` (source/default), `en-US`, `cs`, `de`, `fr`, `it`, `es` (account menu: emoji flag + native name).

| Mode | Authority | Sync | Hint |
| --- | --- | --- | --- |
| UOA SSO | `global.locale` (never save `User.preferences.language`; drop legacy value atomically on account read) | Server-side via verified UOA domain hash + fresh refresh token (transient memory): `GET /settings/me/global` (`settings.locale`), `PATCH /settings/me/global` (`{"settings":{"locale":"..."}}`, must echo stored value). Write failure keeps renewed session, triggers rollback. | `nessie.language` (localStorage) |
| Non-UOA | `User.preferences.language` (`UserPreferencesSchema`) | `PATCH /api/auth/me/preferences` | `nessie.language`, refreshed post-auth |

- **Pre-login:** 7-lang sign-in picker stages choice in 30d `SameSite=Lax` cookie `nessie.pending_locale` (overrides `nessie.language`). Unset fallback: (1) first supported browser UI lang → (2) GeoJS country lookup (1.5s cap, direct device→GeoJS, nothing stored, skipped if browser matched) → (3) `en-GB`. Auto picks never persist. UOA code exchange writes `global.locale` post-verify before returning session; client clears cookie on confirm (retries/retains on failure). Local login saves via preferences endpoint then clears cookie. SSO provider pages outside scope; completion/bootstrap screens match active lang.
- **Native/desktop:** `nessie:account` carries `language: '<language-code>'` (with avatar/display name/presence/focus) for desktop & pre-core phones; `nessie:locale` sends pre-auth lang. Update prompts wait for locale. App sign-in (`mobile/src/core/sign-in/screens/SignedOutScreen.tsx`) stores `nessie.native-language.chosen`, sends as `locale` on code exchange, retries post-sign-in if failed (`mobile/src/core/services/language.ts`). Push test carries app lang; APNs copy matches server-side.

## Product names in translations

Docs spreadsheet = `"Spreadsheet"` in all languages (loanword inflection: `"Nový spreadsheet"`, `"das Spreadsheet"`, `"lo spreadsheet"`). Docs › Tables table = localized noun (Tabulka, Tabelle, Tabla, Tableau, Tabella). Matches [website localisation](website-localisation.md#writing-and-translating).

## Server-generated push copy

- No-IdP: worker localizes built-in titles/bodies via validated `User.preferences.language` (else `en-GB`); dynamic names/labels/titles/content unchanged. Exhaustive `UiLanguage`/key types + test check nonempty copy & placeholders across all 7 locales.
- UOA: `global.locale` is sole authority, but worker lacks safe fresh-read path (refresh rotation would race API owner) → uses `en-GB` until API exposes safe read; never read/write `User.preferences.language`.

## Catalog contract

`admin/src/i18n/locales/<language>/<namespace>.json` (source `en-GB`, feature-owned). Non-scoped namespaces register in `admin/src/i18n/namespaces.ts`. No per-locale `catalog.ts`; `admin/vite.locale-assets.ts` merges `*.json` per dir. Lint checks `namespaces.ts`, `admin/src/i18n/catalogs.ts`, `admin/src/i18n/interface-languages.json`, all JSON files, and rejects leftover `catalog.ts`.

### Loading one language at a time

- Emits static `admin-assets/locale-<code>-<hash>.json` (+ `.br.json`, `.gz.json`). `virtual:nessie-locale-urls` resolves via `new URL(import.meta.ROLLUP_FILE_URL_<refId>, import.meta.url).href` (prod) or `/__nessie_locales/<code>.json` w/ `Cache-Control: no-store` (dev).
- `admin/src/i18n/locale-catalog-loader.ts` reads disk in Node `tsx` tests (never bundled). `admin/src/i18n/catalogs.ts` memoizes one `Promise<LocaleCatalog>` per lang, evicts rejections.
- `main.tsx` awaits `initializeLocalization()` pre-render. `i18n.changeLanguage()` fetches target catalog before switching. `load: 'currentOnly'`, `fallbackLng: false` (missing key renders raw).
- Direct `en-GB` JSON helper imports emit lazy `i18n-en-GB-<namespace>` chunks — keep minimal. Comparison tests read `admin/test/support/catalogs.ts`.
- 404/bad payload fires `vite:preloadError` `CustomEvent` on `window` → `admin/src/lib/build-freshness.ts` & `admin/src/lib/native-admin-cache.ts`.
- `admin/scripts/check-bundle-budget.mjs` enforces precompressed `admin-assets/locale-<code>-<hash>.json` and forbids `locale-*.js`.

### Interface-scoped namespaces

- Declared in `admin/src/i18n/interface-languages.json` (prefix + langs, `en-GB` first): `family-` → `en-GB`, `cs` (website: `web/src/i18n/site-languages.json`).
- Required in declared langs, optional in others (checked vs `en-GB` if present); auto-included from disk, never in `translationNamespaces`; lazy-loaded (`useTranslation('family-home')`), missing lang falls back to first lang via same backend.
- Checked by `scripts/lint-translations.mjs` + `scripts/lint-translation-scopes.mjs` (`scripts/lint-translation-scopes.test.mjs`). `LanguageSelect` lists `interfaceLanguages` only. Family: `family-shell` (rail/tab bar/More) + `family-<section>` ([family shell](../navigation/overview.md#family-shell)).

**Usage & notices:**
- Matching leaf keys/types across 7 langs. React: `useTranslation('<ns>')`; header-action builders take owner's bound translator; else `i18n.t('key', { ns: '<ns>', name })`. Interpolation `{{name}}`; plurals `_one`/`_other`/`_few`/`_many` w/ `count` (`Intl.PluralRules`; audit checks vs English `_other`).
- Dates/relative times via `Intl` (`admin/src/i18n/formatters.ts` for short form). `status-sentences.ts` keeps codes/tones stable, pulls copy from `statusSentences`. Trigger custom timing detected from expression, not text. `titleIsDefault` translates absent titles only (authored titles kept verbatim).
- Run failures: persist key + `agentFailureNotice` (provider/model IDs structured, no English stored). Resolved at display time (row, copy, excerpts, list previews); `stream.done` carries same metadata; `lastMessageNotice` independent. Unknown key → generic localized failure; push stays generic. iOS: `ChatAgentFailureNotice.swift` maps `agentFailure.*` from `NativeChat.xcstrings` for non-human assistant msgs (`mobile/src/lib/native-agent-failure-notice.test.ts`, `test:ios-chat` `agent-failure-notice`; `work_idle` drops idle minutes).
- Stop/approval/access notices: `runStop`/`approvalGate` carry `notice` (`version: 1`); exact waits use `accessNotice.notice`. Body stores partial model output or key alone; client appends localized suffix, formats counts, keeps model review reasons. Legacy rows w/o envelope unchanged. Delegated owner posts allow mixed notice only w/ both server-stamped delegation IDs and no person-authorship marker; human msgs excluded. Same rules for previews/push rereads; card/headline reasons excluded ([audit](../testing/conversation-notice-audit.md)).
- Never translate user content, code, docs, provider output, protocols, logs, prompts, or machine/API IDs.

## Clients bilingual conversation messages

Active translation shows operator lang first (inbound: cached model translation primary, customer text below; auto-translated outbound: stores operator source body + source/target tags, provider body holds exact sent text). Secondary block below: smaller font, regional flag from lang tag (none if unknown), 2-line clamp + Show more/less on overflow only, direction + lang name. Menu original view shows provider body; Copy copies primary; off = provider bodies only.

**Fidelity, namespaces & gates:**
- Translate reviewed label, not wire code (`failed` limit stop → “stopped”). Preserve actor, skipped work/agent, exact remedy condition. Match `TICKET_TRIGGER_SKIP_SENTENCES` / `DOCUMENT_TRIGGER_SKIP_SENTENCES`.
- New-message address book localizes built-in agents from `agentKind`/`systemSlug`; custom agents unchanged. Model-context panel text uses catalog copy; logic uses IDs.
- Errors: map structured codes to catalog; unknown prose → generic localized fallback (raw details to safe logs only).
- Phone route-parent labels: `PhoneNavigationProvider` + `navigation/route-back-labels.ts` (English descriptor labels as lookup keys → `shell.navigation.parents`); live overlay owner labels pass through.
- Checks: `pnpm audit:translations` (interpolation, copied English, missing Czech `_few`); `pnpm audit:raw-ui-strings --check` (TS parser on JSX & attrs; legacy computer-management exemptions by exact filename only; included in `pnpm lint` w/ catalog completeness & native-wrapper keys).
- Namespaces: `settingsConnections` (connected accounts, perms, project-tool links, subscriptions, pairing, model/paired-agent controls; Google IDs under `googleCapability`); `common` (shared dialogs/pickers/pagination/previews); `opsBudget` (modes, scopes, warnings, summaries, unknown-price; resolved at call time, USD stays USD, IDs/limits unchanged).
- Verify constrained controls (65px rail) across all 7 langs: rail uses “Docs” (`navigation.projectsRail` visible, `navigation.projects` a11y/hover). Admin passes localized copy to `@nessie/sign-in-surface` (website keeps `en-GB`).
- Auto-review transport/format fallbacks carry structural keys; model-review reasons stay authored.
- Concatenated keys (`t('states.' + state)`) validated as subtrees: prefix needs leaf descendants; bare `t('states.')` fails; full leaf set + tokens required per locale.
