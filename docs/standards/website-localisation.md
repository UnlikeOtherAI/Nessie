# Website localisation

nessie.works (`web/`) is published in 41 languages. British English is the
default and lives at the root; every other language lives under its own
lowercase code: `/cs`, `/de`, `/en-us`, `/ja`. There are no regional variants
(no Swiss French, no Austrian German) except English, where British and
American spelling both ship. The docs and the Solutions articles are the
exception: English only ([English-only pages](#english-only-pages)). The admin
app has its own, separate localisation (`admin/src/i18n`); this standard covers
the public website only.

## Languages

`web/src/i18n/locales.ts` is the one list: code (URL segment and catalog
directory), BCP 47 tag (`<html lang>`, `hreflang`), the language's own name,
its English name, a flag and the text direction. Arabic is the one
right-to-left language. Serbian is published in Latin script (`sr-Latn`),
Chinese in Simplified characters (`zh-Hans`), Norwegian as Bokmål (`nb`, URL
`/no`).

Adding a language is one entry there, one country mapping in
`web/src/i18n/suggest.ts` and a full catalog directory.

## English-only pages

The docs (`/docs` and every `/docs/…` page) and the Solutions articles
(`/sales`, `/crm`, `/browsers`, …) are written in British English only and are
never translated. `isEnglishOnlyPage` in `web/src/pages/registry.ts` is the
rule, and `web/test/english-only.test.ts` keeps it, the page list and the
catalogs in agreement.

- **Words.** A page's own catalogs exist only in `locales/en-gb/` and are named
  in `web/src/i18n/english-only.json`; every language reads them from there,
  and `pnpm lint:translations` rejects a translation of one. Each page's
  title, summary and nav label, and the docs sidebar's and search's words, are
  in `web/src/i18n/english-pages.json`, bundled because the header, the footer
  and the sidebar name these pages in every language.
- **Under another language.** `/cs/dokumentace/…` keeps the Czech header,
  footer, cookie bar and addresses, so the reader stays in their language; the
  page's body and sidebar render inside `EnglishCopy`
  (`web/src/i18n/locale-context.tsx`), which makes every catalog inside them —
  shared demos included — read British English, and carry `lang="en-GB"`.
- **Search engines.** Each copy names the British English address as its
  canonical and `hreflang` alternate; only that address is in the sitemap.
- **Addresses.** A new English-only page needs no `routes.json` segment: a
  missing one keeps its English spelling under every language
  (`/cs/dokumentace/clients`). Segments already published stay, so their
  addresses keep working.

## Docs search

The build writes one search index, `docs-search/en-gb.json`, from the
prerendered docs pages and Solutions articles themselves
(`web/scripts/prerender.mjs`); every language searches it, and a result opens
at the reader's own language's address. Headings with an `id` are linked to
directly; a heading without one gets a positional anchor (`s-<n>`) in the index
and in the browser alike.

## Catalogs

Every word on the site lives in `web/src/i18n/locales/<code>/<namespace>.json`.
`en-gb` is the source; its shape is the TypeScript type of every catalog
(`web/src/i18n/catalog.ts`), so code reads typed objects — `useCopy('common').footer.privacy`
— and a missing key is a compile error. `pnpm lint:translations` holds every
other language to the same shape: the same keys, the same array lengths, the
same `{{placeholders}}` and the same markup tags, with nothing empty.

- **One namespace per page or homepage area**, registered in the `Catalogs`
  type. A page names the namespaces it reads in `pages/registry.ts`
  (`namespaces`), the homepage in `App.tsx` (`homeNamespaces`), so the browser
  loads them before it adopts the prerendered markup.
- **Whole sentences and paragraphs**, never fragments glued around a link.
  Emphasis, code and links are tags inside the string —
  `See the <link>privacy policy</link>.` — rendered by `<Rich>`
  (`web/src/i18n/rich.tsx`), which supplies `strong`, `em`, `b`, `code` and
  `br` itself and takes any other tag from the page. The link's address stays
  in code, out of a translator's reach.
- **Values are `{{name}}` placeholders**, filled with `fill()`.
- **What stays out of the catalog:** code samples, commands, URLs, email
  addresses, product and company names used as names, and anything a test
  pins as data. Brand names inside a sentence stay in the sentence.
- **Structure stays in code.** Icons, hrefs, ids and image paths live in the
  TypeScript module; the catalog holds only words, keyed so the code can join
  them back (by stable id where the data has one).

## Product windows

The animated Nessie windows on the homepage and the sales page come from
`@nessie/sign-in-surface`. Their words are one typed `StoryCopy` object (English
in `story/copy-en.ts`, the default the admin sign-in page uses). The site's
`scenes` catalog has the same shape; `SceneCopy` (`web/src/i18n/scene-copy.tsx`)
hands it to the package through `StoryCopyProvider`. Add a word in the type, the
English default and `scenes.json` together. The scenes' milestone callouts live
in `hero.json`. Names of people, email addresses, times and ticket keys stay in
the scenes.

## Addresses

Code names a page by its English path (`/sales`, `/docs/installation`).
Each language's `routes.json` maps every English path segment to its own —
`prodej`, `営業`, `vertrieb` — in that language's script, lowercase, hyphenated,
unique within the language. `localizePath()` builds an address;
`<LocalLink to="/sales">` and `Button` use it, so no component writes a
localised path by hand. Homepage anchors (`#pricing`) and section ids are
never translated.

## Static pages

`pnpm --filter @nessie/web build` runs the browser build, a server build of
`web/src/entry-server.tsx`, and `web/scripts/prerender.mjs`, which writes every
page in every language as `dist/<path>/index.html` with `<html lang dir>`, the
title and description, a canonical address, an `hreflang` alternate for every
language plus `x-default`, and `sitemap.xml`. nginx serves those files as they
are (`try_files $uri $uri/index.html =404`); any other address is a real 404
with `404.html`. A local check can prerender a subset:
`NESSIE_PRERENDER_LOCALES=en-gb pnpm --filter @nessie/web build`.

Anything that depends on the visitor — consent, sign-in state, region — is
decided in the browser after hydration, never during render, so the
prerendered markup and the first browser render are identical.

## Choosing a language

- **The header menu** opens from a flag-only button with an accessible language
  label and a 44 px touch target. It lists every language by its own name,
  alphabetically, with its flag to the left, and filters as you type (by own
  name, English name, name in the current language or code, accents ignored).
  The panel stays inside the phone viewport. Windows has no flag emoji, so
  the site ships a flag-only font for the regional-indicator range.
- **Automatic selection.** On an unprefixed address, a saved manual language
  choice takes priority. Otherwise `GET /api/homepage-region` returns the
  visitor's country from the API's bundled GeoIP database, and `suggest.ts`
  selects a supported local language. Browser preferences choose between a
  country's languages. After hydration the browser replaces the address with
  the same page in that language, preserving the query and section. There is
  no offer dialog. Unsupported countries and failed lookups leave the page
  usable in British English. Automatic selections are not stored as manual
  choices. Explicit language-prefixed links and unknown pages keep their
  requested addresses. A manual menu selection is remembered on the device,
  even when the visitor selects the current language during a pending lookup.
  If storage cannot save and read back the choice, the menu carries it through
  the full page load in a validated `nessie-language` query parameter. That
  explicit choice survives reloads of that address and overrides a late country
  response; it is also held in memory for navigation within the current tab.

The local, headless `pnpm --filter @nessie/web test:e2e:language` journey checks
these flows and the desktop/phone menu. Set `LANGUAGE_SCREENSHOTS` to preserve
visual evidence; `LANGUAGE_CAPTURE_BEFORE=1` captures the prior offer behavior
when the runner is used against the base revision. This journey never runs in CI.

## Legal pages

Terms and Privacy are translated. In every language except English they carry
a notice that the English text applies where the two differ.

## Writing and translating

English copy follows the Unslop skill. Translations are written by Claude
agents (Haiku for interface and documentation, Sonnet for homepage and legal
prose) from the British English catalog, then reviewed. A translator keeps
every tag and placeholder, translates for meaning and a native reader rather
than word for word, uses the formal or informal address that language's
business websites use, and leaves product names (Nessie, Slack, WhatsApp, MCP)
alone. Local conventions — quotation marks, number and currency formats,
date order — follow the target language.
