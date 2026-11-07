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

The `test:menu-loading` Turbo gate passed all 140 tests without skips; scoped
admin typecheck and lint passed with 47 successful tasks. Translation lint
passed all seven languages. No new visible copy was introduced.
