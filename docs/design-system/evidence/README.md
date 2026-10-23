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
in the integrated final revision.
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

Source `8eb8043b30` passed headlessly on Windows Maxis using Google Chrome,
Nebula/Classic light theme and reduced motion. All 22 captures were individually
visually reviewed. Field error association, checkbox selection, Escape dismissal
and absence of uncaught page errors passed. The later `9b5f3ced6f` changes only
the nonempty source-tuple type. The previews use production components with
local demonstration data; feature-specific business logic stays in its own
consumer journeys. The fixture is absent from ordinary production builds and
product navigation.
