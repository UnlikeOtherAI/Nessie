# Help and navigation — agents that know Nessie and can take you there

Authoritative standard, routed from [`AGENTS.md`](../../AGENTS.md). Read it
before changing `nessie_help`, `nessie_open_page`, the page map
(`packages/schemas/src/app-pages.ts`) or how either reaches an agent, the page
assistant or a browser agent.

Somebody asks an agent "How do I add a colleague?". The agent reads the
published guide, gives the steps in their language, links the page and, when
asked, opens it on their screen. After the steps, offer to perform the task
when authorised and equipped, or offer the closest available form. For team
invitations the member chooses the recipients and sends from Invite people.

## Two verbs, one implementation

- **`nessie_help`** answers from two sources: the published guide and the page
  map. `query` is a few English words the model wrote for the task, `section`
  reads one section an answer named, `language` is the language of the person
  asking, and no arguments lists every page and topic. It returns up to three
  guide sections with their words, up to five more headings, and up to four
  pages with name, menu path, what they are for and who may use them.
- **`nessie_open_page`** takes the person to a page: one of the map's
  addresses, or an address another tool returned.

Both are read by three callers with the same code behind them
(`packages/runtime/src/nessie-help/`): an agent in chat, the page assistant and
browser agents (WebMCP), and `GET /api/v1/identity/nessie-help` for the page.

## The guide is the one text

The help is nessie.works/docs, read from the index the website already builds
for its own search (`https://nessie.works/docs-search/<locale>.json`,
`web/scripts/prerender.mjs`). There is no second copy to keep in step: what a
change documents for people ([product docs](../../skills/product-docs/SKILL.md))
is what agents answer with once the website is deployed.

- **Found in English, shown in the person's language.** Every edition has the
  same sections under the same ids, so the search runs over the English text and
  the answer comes from the person's edition, whose button names match their
  screen. A language with no edition gets English.
- **What is sent.** Only a request for a whole edition leaves Nessie. The
  question, the person and the team never do.
- **When the website is away**, the last copy keeps answering and is asked for
  again after five minutes. With no copy at all, the page map still answers and
  `guideAvailable: false` tells the agent to say what it could not check.
- **Links** use the edition's own address (`address` in the index). An index
  built before that field links the English page.
- **Ranking is a word search, not intent matching** (`search.ts`): the model has
  already understood the question and written the query. A page and the section
  that explains it raise each other, because either alone misses words the other
  knows.

## The page map is total

`APP_PAGES` lists every page with a fixed address that somebody can be sent to.
`admin/test/app-pages.test.ts` compares it with the real router: a new route is
added to the map, or named in that test under the reason nobody is sent there.
The same test holds each name equal to the menu's label and each address to a
screen of its own. `web/test/app-page-guides.test.ts` renders the guide and
checks that every `guide` reference exists, so renaming a guide section fails
there instead of going quiet.

Write `does` in the words a person would use for the task ("invite or add a
colleague, coworker…"), because it is what the search reads. A project, a
document or a chat has no place in the map; its own lookup tool finds it and
`nessie_link` links it.

The map says where a page is, never that this person may open it. `who` tells
the agent whom to mention when not everybody can.

## Who holds the tools

Every agent holds both, whatever its tool policy, the registry switch or a
narrowed selection says (`HELPING_HAND_TOOL_IDS`, `tool-policy.ts`). Each run
then decides (`run-setup-toolset.ts`): only a run answering a live member of the
team, never a Clients reply, website chat or Clients service run, and never in a
family team, whose app has its own pages. A run that holds them has them loaded
from the start, with the report offer and `memory_save`
(`holdStartupTools`, `startup-tools.ts`). They go beside what the run already
holds and never displace it: on a small model, what does not fit the schema room
waits in the catalogue. One prompt line (`NESSIE_HELP_INSTRUCTION`) names them
without depending on them, so the shared prompt stays the same for every run.

## Opening a page

`nessie_open_page` publishes the realtime event `page.open` to the asking
person's own user scope, carrying the id of their newest message in this
conversation. It writes nothing and grants nothing: the page loads as it would
had they pressed its link, with their own access.

- **Only the window they wrote from goes.** Each window remembers the messages
  it sent and where it was (`sent-from-window.ts`); `PageOpenBridge` follows the
  event only for one of those, while the window is visible and still at that
  conversation. Another device, another tab, or somebody who has moved on is
  left alone.
- **Nothing reports back** whether it opened, so the tool asks the agent to link
  the page in its reply as well.
- **An address, never an action.** `isAppPagePath` allows only one query, `/admin/people?invite=1`, for the empty
  invitation form behind the roster’s add-member permission. It refuses a host,
  other queries and a
  fragment, and the app opens only an address its own screen registry knows
  (`matchSurface`), through `useOpenRoute` like any other navigation.

## On the page (WebMCP)

`HelpPageTools` publishes the same two verbs as page tools of the content area
on every screen, so the page assistant and a browser agent can find help and go
there. `nessie_help` is `pageIndependent`: it returns written text and reads
nothing from the page. On live Finance pages the page assistant is limited to
Finance's own tools, so it keeps `finance_page_help` there.

## Tests

- `packages/runtime/test/nessie-help.test.ts`: search, languages, outages, links.
- `worker/test/nessie-help-tools.test.ts`: who holds the tools, what they return.
- `worker/test/db/nessie-open-page.test.ts` (Postgres): whose screen is asked.
- `admin/test/nessie-help-navigation.test.ts`: which window follows; page tools.
- `admin/test/app-pages.test.ts`, `web/test/app-page-guides.test.ts`: the map.
- `api/test/nessie-help-route.test.ts`: the route.
- `admin/e2e/nessie-help/run.mjs`: the journey in a browser with a scripted
  model. `admin/e2e/nessie-help/judgement.mjs`: a real model, on request
  ([evaluation guide](../testing/agent-capability-evaluation-guide.md#help-and-answer-preferences)).
