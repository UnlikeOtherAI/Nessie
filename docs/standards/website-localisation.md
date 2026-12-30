# Website localisation

nessie.works (`web/`) is published in 41 languages. British English is the
default and lives at the root; every other language lives under its own
lowercase code: `/cs`, `/de`, `/en-us`, `/ja`. There are no regional variants
(no Swiss French, no Austrian German) except English, where British and
American spelling both ship. Docs and Solutions text is translated in every
language. The admin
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

## Docs and Solutions

Every docs and Solutions page has a catalog in every language, including
metadata in `pageMeta.json`, sidebar labels, search text, image alt text and
captions. Image and video pixels remain unchanged. Existing route maps keep
their published segments; a missing segment retains its English spelling.
Each language has its own canonical address, hreflang alternates and sitemap
entry. Missing catalogs are errors, never a reason to fall back to English.
`pnpm --filter @nessie/web test:e2e:docs-sections` (local and headless, never
CI) checks that the supervision, hiring-access and Your settings sections keep
their stable ids in English and Czech and fit a phone.

The Solutions pages are grouped into five areas: Sales, Development,
Marketing, Communication and Support. `solutionAreas` in
`web/src/home/content.ts` places each page in one area, leading page first,
and the header's Solutions menu, the homepage band under the hero and the
footer all draw that list. An area's name and one-line promise are
`common.json` → `nav.solutions.areas`; a page's menu label is
`nav.solutions.items`. A new Solutions page joins an area there, or it is not
in the menu; `web/test/industries.test.ts` pins the five and their leading
pages.

Each homepage card uses its area's colour for the top stripe, category label
and lead link. Its illustration shows one scene, from
`web/public/media/areas/home/<area>.webp`. The leading Solutions pages
use the scenes in `web/public/media/areas/<area>.webp`. The `/new-business`
page has its own drawing. The artwork serves every language. A chart or
diagram with words is drawn in code under `web/src/pages/area-visuals/`,
and its words live in the page's own catalog like any other copy.

## Docs search

The build writes `docs-search/<locale>.json` from each language's prerendered
docs pages and Solutions articles (`web/scripts/prerender.mjs`). Search opens
results at that language's address. Headings with an `id` are linked directly;
a heading without one gets a positional anchor (`s-<n>`) in the index and in
the browser alike.

## Catalogs

Every word on the site lives in `web/src/i18n/locales/<code>/<namespace>.json`.
`en-gb` is the source; its shape is the TypeScript type of every catalog
(`web/src/i18n/catalog.ts`), so code reads typed objects — `useCopy('common').footer.privacy`
— and a missing key is a compile error. `pnpm lint:translations` holds every
other language to the same shape: the same keys, the same array lengths, the
same `{{placeholders}}` and the same markup tags, with nothing empty.

- **One namespace per page or homepage area**, registered in the `Catalogs`
  type. A page names the namespaces it reads in `pages/registry.ts`
  (`namespaces`; a `/docs/` guide in `pages/docs-pages.ts`), the homepage in
  `App.tsx` (`homeNamespaces`), so the browser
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

## Two sites

The package builds nessie.works and family.nessie.works. The family site's
pages are listed in `web/src/family/pages.tsx` and written by the prerender to
`dist/_family`, which nginx serves as that host's root
(`infrastructure/docker/web-nginx.conf`). Every document names its site in
`data-site`, and its canonical address, `hreflang` links and sitemap use its
own origin. The dev server serves the family site with
`VITE_NESSIE_SITE=family`. Its headless journey is
`pnpm --filter @nessie/web test:e2e:family`; it also opens the Help page
(`web/src/family/help.tsx`, `/help` and `/cs/napoveda`, catalog `familyHelp`)
from the header in both languages. Help is written for a parent: it names the
family app's own labels and never says team, organisation, agent, channel,
board, project, member or secret.

A site may be published in fewer languages than the package has. The family
site is in British English and Czech. `web/src/i18n/site-languages.json`
names its languages, the catalogs that belong to it (`family`,
`familyStart`) and the address segments only it uses (`start`). Those
catalogs and segments are required in the site's languages and optional in
the others; `pnpm lint:translations` reads the same file, so a missing Czech
string still fails and a missing German one does not. The prerender writes
the site only in its languages, its language menu offers only those, and the
automatic language choice never leaves them. Publishing the family site in
another language is its two catalogs, its segment and one entry in that file.
Every other rule in this file applies to both sites.

## Choosing a language

- **The header menu** opens from a flag-only button with an accessible language
  label and a 44 px touch target. It lists every language by its own name,
  alphabetically, with its flag to the left, and filters as you type (by own
  name, English name, name in the current language or code, accents ignored).
  The panel stays inside the phone viewport. Windows has no flag emoji, so
  the site ships a flag-only font for the regional-indicator range.
- **Automatic selection.** On an unprefixed address, a saved manual language
  choice takes priority. Otherwise `GET /api/v1/identity/homepage-region` returns the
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

## Hosting-region badge

The homepage tells a visitor where their data would live, when Nessie has a
region for them: a quarter disc in the far corner under the header, the
region's flag at its centre, that opens into a disc of words on hover, tap or
Enter (`web/src/home/region-badge.tsx`). It reads the same
`/api/v1/identity/homepage-region` answer as the EU headline, after hydration, and draws
nothing for a visitor no region serves or when the lookup fails.

- **Regions** are rows in `web/src/home/hosting-regions.ts`: the EU (the API's
  `region: 'eu'`), the United Kingdom (`GB`) and the United States (`US`). The
  first row that serves a visitor wins. Another country is one row there, one
  flag in `region-flags.tsx` and one `region.regions.<key>` entry in every
  language's `hero.json`.
- **Flags are drawn, not borrowed.** Each is an SVG made for the quarter disc
  and for the corner it sits in; right-to-left pages get the left corner's
  drawing rather than a mirror image.
- **The words follow the disc's edge.** They are ordinary paragraphs shaped by
  two floats (`shape-outside`); the script grows the disc's radius until they
  end inside it, so a longer language gets a larger disc, never clipped text.
  A region's `more` path links the page that backs its claim; a region without
  one shows no link.
- **Looking at it locally.** `pnpm --filter @nessie/web dev` has no API beside
  it, so in development only the address stands in for the lookup:
  `/?region=eu`, `/?country=GB`, `/?country=US`, or both (`/?region=eu&country=CZ`
  also moves the page to Czech). A build never reads these.

The local, headless `pnpm --filter @nessie/web test:e2e:region-badge` journey
covers who sees which region, mouse, touch and keyboard, that the words stay
inside the disc and add no sideways scroll, long translations on a phone, and
Arabic. Set `REGION_SCREENSHOTS` to keep pictures. It never runs in CI.

## Supporters row

Under the hero the homepage thanks the companies whose startup programmes back
Nessie (`web/src/home/supporters.tsx`): one row of logos under the heading
"Received most generous support from", the same wording as the DeepTest site.
A company is listed only when Nessie uses what it gave, or is moving onto it.
Adding one is a row in
`supporters`, its logo from the company's own brand assets in
`web/public/media/supporters/<key>.svg`, and a `supporters.items.<key>` caption
in every language's `home.json`: three to five words on what the company
provides for us, never its slogan. Use the company's own artwork unchanged.
Read its terms before a logo goes up: where they require written permission
(Nimble and Mixpanel do), the logo waits for it.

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
alone. **Spreadsheet** is one of those names: a Docs spreadsheet is "spreadsheet"
in every language, in Latin letters, inflected only as the language inflects a
loanword. A **table** (Docs › Tables) takes the language's own word (tabulka,
Tabelle, tabla), so the two never share a word. Local conventions — quotation marks, number and currency formats,
date order — follow the target language.
