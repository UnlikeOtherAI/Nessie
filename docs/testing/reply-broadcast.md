# Reply broadcast verification

The local-only headless `@nessie/admin test:e2e:reply-broadcast` journey renders
`ThreadInboxCard` and `ThreadReplyPanel` with their production message feeds,
composers, query hooks and draft state. It substitutes the API client; no
production component or hook is replaced. It needs no database or native build.

Run with `NESSIE_REPLY_BROADCAST_E2E_FIXTURE=1` and an absolute
`REPLY_BROADCAST_EVIDENCE_DIR` outside the checkout. The runner starts and stops
its own worktree's Vite server. Set this worktree's `NESSIE_API_PORT` and
`NESSIE_ADMIN_PORT` to an unused fixed pair. Use `CHROMIUM_PATH` if the installed
Chromium executable is outside Playwright's cache. Keep it headless.

The journey checks the native checkbox's accessible label and keyboard Space
activation, true and false `alsoSendToChannel` extras, root-message routing,
pending and unknown-result disabled gates, and retry after reload with the same
message key and visible destination. After delivery the next reply must have
its checkbox cleared. For manual testing, add `&delivery=retry` to either
`?surface=inbox` or `?surface=panel` to fail the first send and accept the next.
It captures the complete consumer in unchecked, checked, pending, unresolved
and completed states at 1280×900 and touch-enabled 390×844. Date is fixed and
screenshot animations/caret are suppressed for comparison.

After delivery, both surfaces also exercise `&scenario=root-error` and
`&scenario=replies-error`. Retry must fetch only the failed part. On desktop,
edit a reply, cancel its deletion, then confirm and check that only this reply
disappears. The fixture records edits and deletions in memory. The
`read-only`, `deleted` and `announcement` scenarios keep the replies visible
and remove both the composer and its channel-copy option at both widths.
In the announcement, open **View confirmations** and check for one acknowledgement
from Morgan Example. **Hide confirmations** must leave the seeded reply visible.
Close the panel to return to the Design channel. In
`?surface=inbox&scenario=earlier`, **Open 1 earlier reply** opens all four
replies in the Review plan conversation. **Back to channel** should return to
Review plan. The card's **Open thread** still opens that conversation directly.
Repeat the divider and heading checks on iOS and Android using a named
conversation with at least four replies to one message.

For paired captures, run the identical fixture against the base consumer source
with `REPLY_BROADCAST_PHASE=before`, then against final consumer source with
`REPLY_BROADCAST_PHASE=after`. Names are
`<phase>-<inbox|panel>-<1280|390>-<state>.png`.

On 2026-10-23 both phases passed on Windows Maxis using installed Google Chrome.
Base consumer files came from `c004348f7c26cf22320839e6be87bbb18ed1874b`;
final files were the `AlsoSendToChannel` extraction. Forty screenshots were
saved outside the worktree. Scoped fixture ESLint and the runtime prerequisite
builds for schemas, client-core and billing-statement-protocol passed there.
The synthetic API does not establish live server acceptance or channel delivery.
The fixture's unused real-time event subscription can report connection refusal
because no API server is started; it is not used by any asserted state.

## Human reactions in the reply panel

Run the same command with `--reactions-only` to exercise the production panel's
emoji picker and reaction pills for both the root message and a reply at both
widths. The synthetic API records each toggle and returns detached read
snapshots, so mutating its server records cannot accidentally update React's
cache. No realtime event is supplied: the successful mutation itself must
refresh the message list, reply pages and exact message detail. This keeps a
person's own reaction visible without waiting for an agent SSE event or reload.
The test selects an emoji by keyboard and removes it through the rendered pill.
It proves client behavior, not live server persistence or another viewer's feed.
`REPLY_BROADCAST_PHASE=before` asserts that the unfixed build still shows no
reaction after the server accepts the toggle; `after` asserts that the active
pill appears and that pressing it removes it.
