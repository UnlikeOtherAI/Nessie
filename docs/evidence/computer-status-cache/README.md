# Computer status and cached navigation

Base: `56e48b2be8` (actual detached checkout). Both sets use the Dev fixture,
Nessie theme, en-GB, 1280×900 and 390×900 viewports on Maxis Windows 11.
The fixtures contain synthetic computers and subscription readings.

Changed surfaces only:

- Computer menu: online and offline icons now carry green/red dots.
- Computer monitor: its header mark carries the same presence dot.
- Returning menu while inventory is held: saved names remain visible rather
  than being replaced by the loading message. Before has the same held read,
  without saved computer navigation; After starts with a previous successful read.

Each filename in `before/` has a matching file in `after/`. The list, online
monitor, offline monitor and returning menu each have desktop and phone pairs.
No other pages visibly change. Session content and readings are unchanged.

The headless `test:e2e:computer-cache` journey clicks the computer rows, inspects
the resulting monitors and Back, reloads with a held inventory, then releases
additions/removals/renames/status changes. It also checks transient failures,
team isolation and successful empty inventory persistence. The cache uses the
production saved-read engine and projection policy; its HTTP responses and team
identity are fixture controlled. This is browser verification, not a live
executor or production deployment check.

The `test:menu-loading` Turbo gate passed all 140 tests without skips. The full
admin unit run passed 3,028 tests without skips; scoped typecheck and lint also
passed. Translation lint passed all seven languages. No new visible copy was
introduced.

The Opus review inspected all 16 original images. Its small findings were fixed
directly: the header dot is 6 pixels inside a 20-pixel mark box, with a 1.5-pixel
ring using the work surface background. Menu dots use the sidebar background.
The fixed box leaves the existing icon-to-title gap unobstructed.

The selected-row stylesheet was unchanged. Original After shots held the mouse
over the selected row and therefore showed its existing hover fill. Final pairs
move the pointer away and assert the selected row's `aria-current="page"`.
Both revisions now use the same menu-to-monitor/Back journey, mouse input on
desktop and touch input on phone, loaded fonts and settled layout. The original
offline phone pair compared direct entry with a mouse click in a touch context;
its different header geometry was a capture mismatch, not a header height change.

Addition/removal/name/presence reconciliation is asserted in the headless
journey. Separate pictures of renamed rows are omitted because they change only
fixture data, not the rendered interface design.
