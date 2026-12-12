# Account-specific personal model discovery

Personal model adapters currently expose fixed arrays. Kimi offers only the coding
alias; selection validation uses the same array, and the runtime metadata reader
cannot enumerate models. Worker compaction also uses model-name estimates rather
than the selected account's capabilities.

## Delivery

- A shared runtime reader normalizes provider model listings; Kimi combines its
  live listing with documented coding IDs (`k3`, `k3-256k`, `kimi-for-coding`,
  `kimi-for-coding-highspeed`). A missing documented ID is advertised, never
  described as account-confirmed. Missing plan-specific capacity remains unknown;
  execution uses a conservative window until the provider advertises it.
- Subscription adapters declare discovery at code-owned endpoints. Kimi, GLM,
  DeepSeek and Grok use authenticated model listings; providers without a supported
  listing retain a documented catalogue explicitly marked unverified.
- An account-scoped resolver reads credentials only through the coordinator,
  with live ownership/membership checks before any cache read. Five-minute bounded
  in-memory metadata caches use subscription ID and credential epoch; failed reads
  are not cached, and a relink/disconnect cannot reuse a prior generation.
- The subscription routes, agent picker, shared selection validator, Designer,
  PA account read and task processors use the same resolver. One broken account
  must not hide other accounts. Failures are returned as uncertainty rather than
  an empty successful inventory.
- The account detail surface lists models, reported context and access evidence,
  with Refresh models; existing agent Settings and New agent model pickers remain
  the in-context selection doorways. No parallel model-management surface.
- Worker context planning takes the selected account's reported capability and
  keeps it for tool-catalogue replanning. No Ledger fallback, changed account,
  guessed entitlement or arbitrary model ID is allowed. Kimi model restrictions
  must not mark the entire credential invalid; provider error classification uses
  structured codes and exact documented protocol diagnostics, not user-language
  intent heuristics.

## Verification

Tests cover parsing, the four Kimi IDs, unknown entitlement/context, malformed
responses, transient failures/retry, cache expiry and epoch separation, cross-user
reads, independent account failures, exact model selection, K3 context propagation,
provider restrictions and no billing fallback. Headless Playwright renders account
models and picker choices at phone/desktop widths and refresh/error states.

Live personal-key access is a separate proof tier; fixture passing never establishes
that the owner's production key has 1M entitlement. Finish with lint/typecheck,
focused Turbo suites, worker rebuild, one pushed green PR and merge/cleanup.

Sources: https://www.kimi.com/code/docs/en/kimi-code/models.html and
https://www.kimi.com/code/docs/en/kimi-code/error-reference.html (2026-09-30).

## Kimix review dispositions

The initial review required concrete mechanics; all are adopted:

- `@nessie/runtime` owns the normalizer and Kimi documented supplement. All
  metadata requests, including the existing Kimi reader, use `safeFetch` with
  credentials present, zero redirects, a timeout and a bounded response body.
- Kimi-specific protocol codes pass through `ProviderHttpError` and the worker
  forwards structured failure details to the adapter. Remove status extraction
  from error prose. Documented provider diagnostics may normalize a protocol
  code; user messages are never classified deterministically.
- Model/context entitlement restrictions are surfaced in the failed run and
  account-scoped model metadata (blocked model with an explicit reason), while
  the link remains active. Authentication failures alone require relinking.
- A documented Kimi ID omitted by a nonempty valid listing remains selectable
  as unverified. Runtime metadata uses a conservative 262144-token snapshot for
  such an ID; no 1M entitlement is inferred. An empty listing remains empty.
- A listing transport/format failure refuses new selections and returns an
  explicit discovery error. Absence of a configured vault exposes only the
  documented, unverified catalogue; it never allows inference without vault
  credentials. No failed discovery is cached as successful metadata.
- Pin `Run.modelContextWindowTokens` with the subscription epoch at admission;
  a crash replay uses the pin. Tool replanning, inline delegates and history
  lookups inherit it when they use the same subscription lane. New runs resolve
  refreshed metadata. Older runs without a pin use conservative defaults.
- Additive migration only; existing migration files remain untouched.
- Providers whose subscription backend has no verified listing (currently
  Codex) retain documented unverified options, explicitly reported as such.
- Update the personal subscription standard/spec, run-budget standard and
  provider fixture evaluations in the same change. Test uncertainty, restriction
  scope and actual picker selection alongside metadata rendering.

Implementation refinement: the published Codex native models endpoint was verified
in current primary source. All five adapters now discover live account models;
Codex normalizes its native visible model rows rather than keeping the documented
catalogue on a configured credential store. Protocol fixtures cover the shape.
