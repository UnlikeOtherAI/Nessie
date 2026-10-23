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

The fixture source was `21f746710d`. Before restored only the two actual consumer
files from `c004348f7c26cf22320839e6be87bbb18ed1874b`; After used the shared
`AlsoSendToChannel` implementation and final consumer files at `21f746710d`.
Both phases passed headlessly on Windows Maxis using installed Google Chrome.
They checked Space toggling, true/false broadcast request fields, root-message
routing, pending/unknown-result disabling and same-key retry.

`reply/comparison.json` records hashes and pixel differences. All 16 checkbox
state pairs and both completed inbox pairs are pixel-identical. Completed panel
screens differ by 42 pixels on desktop and 11 on phone, with no observed layout,
text or state difference. `reply/verification.txt` records the run scope.

These are real components, feeds, composers and hooks with a synthetic API
client. They do not establish live server acceptance or channel delivery.
The unused event subscription logged connection refusal because no API server
was started; no asserted state depends on that subscription.
