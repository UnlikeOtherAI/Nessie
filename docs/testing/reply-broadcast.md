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
pending and unknown-result disabled gates, and retry with the same message key.
It captures the complete consumer in unchecked, checked, pending, unresolved
and completed states at 1280×900 and touch-enabled 390×844. Date is fixed and
screenshot animations/caret are suppressed for comparison.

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
