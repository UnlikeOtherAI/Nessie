# T3 catalog page tools

The existing `T3CatalogDirectory` owns one page-tool registration per rendered
directory. Its actual computer/environment pairs are the allowed targets.
Computer Sessions, the Dev catalog and sidebar reuse that component and its
canonical GET. Source filtering, selected-team generation, route identity and
directory replacement retire the registration. Hidden, private, disabled or
removed target containers cannot dispatch. Empty or unadmitted directories
advertise no catalog tools.

Mounted catalog views refresh every 15 seconds while the browser is focused.
Covered views pause reads, and closing a source unmounts its query. Refreshes
use the same current selected-team and source admission as an explicit read.

Session page-tool registrations and transport-dependent definitions live in
`admin/src/facades/executors/`. Shared rendering-free session-request rules
remain in `admin/src/lib/`; neither layer imports a feature component.

`createT3CatalogTransport(api, context?)` extracts the existing GET from the UI;
the infinite query and tools both call `read(query, {signal})`. It uses shared
`T3CatalogQuerySchema` / `T3CatalogResultSchema` and the ordinary authenticated
`ApiClient` at `/api/executor-sessions/catalog/t3`, checking matching response
targets. It accepts no actor, token, source grant or readiness flag.
`ApiClient.get` currently lacks wire cancellation: the facade fences late success
and failure locally. It introduces no alternative fetch path and does not claim
that cancellation stopped a server read.

`createT3CatalogSiteAgentCapabilities` derives every definition from
`T3_CATALOG_TOOL_OPERATIONS`. JSON schemas come from those strict Zod objects;
their parsed output feeds `projectT3CatalogToolResult`. No method inventory,
original codec, mapping validator or authority policy is copied into the
browser. The existing SDK feeds the same registration to hosted
`page_tool_execute` and native WebMCP; native API absence never installs a shim.

| Tool | Canonical operation / input | Internal grant key |
| --- | --- | --- |
| `t3_catalog_http_orchestration_shellSnapshot` | Original HTTP shell; active view and exact executor/environment | `t3_session_http_orchestration_shellSnapshot` |
| `t3_catalog_rpc_orchestration_getOlderSettledThreads` | Active continuation with the exact opaque cursor | `t3_session_rpc_orchestration_getOlderSettledThreads` |
| `t3_catalog_rpc_orchestration_getArchivedShellSnapshot` | Archive view and exact executor/environment | `t3_session_rpc_orchestration_getArchivedShellSnapshot` |
| `t3_catalog_rpc_orchestration_getThreadFamily` | Family view and exact original thread ID | `t3_session_rpc_orchestration_getThreadFamily` |

All are finite, read-only, receipt-none and `retry: read_again`. The shared
table names `coding_sessions_read`; the server independently admits the actual
human UI read. Internal/external MCP use their canonical actor grant pipeline,
not the human browser transport. The browser neither mints nor passes an
internal grant. Whole-source authority is currently required. No stream handles,
execution, enrollment, UOA verification or local-owner confirmation tools are
introduced. Catalog availability does not assert live-thread readiness.

Results retain the original encoded reply/order, exact Watch UUID mappings,
publication/capture/selection/runtime fence, snapshot sequence and continuation.
There is no flattened model, identity substitution or browser join of tool
pages. The server owns cursor admission; stale continuation needs a fresh active
read. Canonical denied/offline/stale/unavailable states remain explicit.
HTTP 401/403 becomes denied; other transport errors become unavailable without
exception text. Retry performs a new GET with the original input and fresh
admission, never an automatic replay.

The shared projector enforces 131072 bytes including the MCP text envelope.
The page bridge has a smaller budget, so an otherwise valid result over 24000
UTF-8 bytes becomes `{state:'unavailable',reason:'page_result_too_large',
limitBytes:24000}`. Canonical `tool_result_too_large` remains unchanged. Neither
path truncates rows, strips fences or invents a cursor. The source archive and
family transport's 8 MiB limit is separate.

## Parent qualification pending

Seven registered-dispatch unit cases use the real registry, client and facade
over controlled HTTP. They cover every shared method, exact query encoding,
failure states, wrong targets/injected authority, same-cursor retry, corrupt
mappings/methods, both size limits, and late success/error across caller,
registration, page and team retirement. A local-only UI fixture mounts the
actual hook and checks route/source replacement, private/disabled ancestors,
removed source containers, team retirement and disposal. Synthetic fixtures
cannot prove source, runtime or UOA admission.

After preparing this revision's dependencies in the parent's serial Maxis lane,
with its isolated `DATABASE_URL`, `TZ=UTC`, concurrency 1, at least 12 GiB free,
compiler heap at most 5120 MiB and test heap at most 512 MiB:

```sh
pnpm exec turbo run test:site-agents --filter=@nessie/admin --concurrency=1
pnpm exec turbo run test:ui:t3-catalog --filter=@nessie/admin --concurrency=1
```

The existing catalog gate and admin typecheck also cover the factored UI GET.
No suite, compiler, server, browser, native job or installation ran in the
worker's SOURCE/TINY window. Builtin syntax probes are not typechecks.

The durable headless journey reuses the routed Dev/Computer fixture and actual
hosted/native dispatchers. Root supplies a local fixture server and sets
`T3_CATALOG_WEBMCP_URL` to `/e2e/t3-catalog-webmcp/index.html`,
`T3_CATALOG_WEBMCP_EVIDENCE` outside the checkout, and exact
`T3_CATALOG_WEBMCP_REVISION` / `T3_CATALOG_WEBMCP_PUBLIC_REVISION`. Run
`pnpm --filter @nessie/admin test:e2e:t3-catalog-webmcp`, then repeat with
`SITE_AGENT_NATIVE_WEBMCP=1` and root's installed Chromium path. The runner
starts no server. This fixture is a local dev entry, excluded from production
inputs. It covers all four reads, original mappings/fences, denial/offline/stale
recovery, response loss, wrong source, size refusal, source and team retirement
at 1280 and 390 px. Native mode refuses a missing actual browser API.

Both catalog and retained-import journeys wait for the routed computer's
controls after the bridge installs. Select **Computer sessions** in the
strip or the **Computer view** menu. Choose **Codex** in **Session source**
and check that T3 tools disappear. Switch back to **T3** before testing
team retirement.

In the synthetic catalogue, choose **Load older settled threads** once.
The fixture repeats the same rows and opaque cursor on its continuation.
Check that the button disappears and **Unsorted original title** remains
once. The registered older-threads operation must still accept and return
the exact fixture cursor. This is a malformed fixture response. The server
normally derives the next cursor from the last settled thread when the
continuation contains 50 rows. The two-row mock does not show a live loop.
The catalogue unit tests cover longer cycles, a shorter sequence on refresh,
and different applications using the same cursor independently.

Real qualification still needs an admitted original source, actual private
owner/team, installed signed runtime and live retained catalog. Exercise all
four operations through hosted page tools and native WebMCP, follow an exact
Watch mapping, consume older cursors, inspect archive/family order, revoke source
permission during a read, change source/team and retry after recovery. Exercise
internal/external MCP through worker21's actor path. Record exact revisions and
observed outcomes; controlled HTTP and directory metadata establish none of
these authority prerequisites. No visible layout or wording changed in this
tranche, so no new screenshot pair is required.
