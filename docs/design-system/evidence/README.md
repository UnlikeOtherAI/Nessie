# UI consolidation evidence

These captures document the production consumers and the new developer catalog.
They are evidence for this change, not a claim that every mapped app screen was
tested. The PR description embeds each image with its screen, state, device and
Before/After label; this directory preserves the files after worktree cleanup.

## Reply broadcast

`reply/` contains 40 captures: Threads inbox card and channel thread panel,
unchecked → checked → pending → unknown-result error → completed send, before
and after at desktop 1280×900 and touch-enabled phone 390×844. Both runs used the
Nessie theme, en-GB, fixed time and the same fixture.

Primary reproducible product revisions are base
`c004348f7c26cf22320839e6be87bbb18ed1874b` and integrated final `3830a2070b`.
The actual fixture checkout was `21f746710d`: Before restored only the two
consumer files from the base revision; After used the shared
`AlsoSendToChannel` implementation. Those final consumer files are unchanged
in the integrated final revision. The fixture checkout differs from the base
in only those two production consumers, the new shared component, fixture
files and documentation. The helper is not imported by the restored Before
consumers, so Before uses the base render path and After uses the integrated
final render path.
Both phases passed headlessly on Windows Maxis using installed Google Chrome.
They checked Space toggling, true/false broadcast request fields, root-message
routing, pending/unknown-result disabling and same-key retry.

`reply/comparison.json` records hashes and pixel differences. Eighteen of 20 screen pairs are pixel-identical: all 16 checkbox
state pairs and both completed inbox pairs. Completed panel
screens differ by 42 pixels on desktop and 11 on phone, with no observed layout,
text or state difference. `reply/verification.txt` records the run scope.

These are real components, feeds, composers and hooks with a synthetic API
client. They do not establish live server acceptance or channel delivery.
The unused event subscription logged connection refusal because no API server
was started; no asserted state depends on that subscription.

## New developer catalog

`catalog/` contains 22 new previews: nine families (controls, selection, status,
identity, containers, lists, feedback, navigation, overlays) plus open Dialog
and open Menu, each at desktop 1280×900 and touch-enabled phone 390×900.
This developer fixture has no previous customer screen or Before equivalent.

Primary final product revision is integrated `3830a2070b`. The final catalog
recapture used `aca91d38800af8186d4b35e02326590af10ee2d2`, which includes that
revision, and passed headlessly on Windows Maxis using Google Chrome,
Nebula/Classic light theme and reduced motion. All 22 captures were individually
visually reviewed. Field error association, checkbox selection, Escape dismissal
and absence of uncaught page errors passed. Compared with the initial capture,
21 of 22 final previews are byte-identical; the desktop containers preview
differs by 28 pixels with maximum channel delta 1 and no observed geometry or
content change. `catalog/comparison.json` records the hashes. These are final
source previews with no customer-facing Before equivalent. They use production components with
local demonstration data; feature-specific business logic stays in its own
consumer journeys. The fixture is absent from ordinary production builds and
product navigation.


## Embedded dashboard tables

`tables/` contains 80 captures: Before/After at 1280×900 and 390×900 for
project dashboard, channel dashboard, channel message embed and document embed.
Each host shows a populated table inline → scrolled → expanded, then an empty
table inline → expanded. The populated fixture has 12 rows with an 8-row limit,
long truncated text, formatted dates and a remaining-row notice.

Base product source is `c004348f7c26cf22320839e6be87bbb18ed1874b`; integrated
final product source is `3830a2070b`, including the embedded caption fix.
The Before run restored the bounded product files from the base into an owned
warm validation checkout and retained the actual-route fixture and harness;
it was not a pristine full base checkout. The final run used product sources
at `1c71309ed3` and settled-overlay harness `1e4d7eb679`. The affected render
path files are identical at that revision and integrated final. The fixture
supplies controlled API data while navigating the production project,
channel, thread and document routes: each rendered table goes through
`DashboardWidgetCard` → `TableWidgetView` → `DataTable`, and the document
embed through `EmbeddedWidget`. Both phases passed headlessly on Windows
Maxis, installed Google Chrome, Nebula theme, en-GB. `tables/comparison.json`
preserves image hashes and pixel counts: 23 of 40 pairs are exact; the
remaining pairs differ by 1–81 pixels. Both document populated inline pairs
are exact after the caption fix.
These controlled data/API fixtures do not establish live source synchronization.

## Channel and private-assistant Files

`files/` contains 12 captures: shared channel and private-assistant conversation
Files at desktop 1280×900 and phone 390×900, plus a scrolled Scope view on each
phone host. The extra phone views show the entire old description box and final
unboxed explanation above the bottom navigation. The initial views retain the
full page context. Before/After use the same base and integrated product sources
as the table captures, with the final runner's additional scrolled-Scope captures.

All six states in each phase passed headlessly on Maxis using Chrome, Nebula and
en-GB. The expected visual change removes nested fact boxes and uses the shared
Card/KeyValueList hierarchy; both facts and the explanation remain visible.
`files/comparison.json` records the expected pixel changes. This remains the
existing Files placeholder screen; no upload backend or live file behavior is
claimed by these captures. The fixture opens the production
`/channels/:id?tab=files` route and controls API data only. Before uses the same
bounded c004 product-file restoration as the table captures; final uses the
integrated `ChannelFilesPanel` → `Card`/`KeyValueList` source. Failed
diagnostic captures remain outside this passing evidence set.
