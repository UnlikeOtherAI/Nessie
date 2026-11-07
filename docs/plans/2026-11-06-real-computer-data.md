# Live Computers data and coding sessions

The Computers menu and each computer monitor are the owning surfaces. Computer
rows stay inside Computers; selecting a session opens the shared session view.

## Scope

- Replace preview-only machine snapshots with executor-observed CPU/GPU history,
  RAM, disk, uptime and top process readings. Missing measurements remain unknown.
- Keep the last 60 seconds on each executor and upload only when an entitled
  person opens its monitor. Send the cached minute first, then renew the live
  feed while the monitor remains visible; abandoned views expire automatically.
- Discover Claude Code and Codex locally, report the actual account/plan and
  provider-reported remaining usage windows and reset times per computer.
- Match T3's Claude/Codex saved-session discovery and history rather than only
  listing a small page of currently registered processes.
- Continue into session interactions and chat: message history, send, streaming
  responses, interrupt and provider-supported interactions through the same
  authenticated executor path. Existing sessions retain distinct native ownership;
  acceptance, provider consumption and completion are different states.

## Reference implementation

Reviewed pingdotgg/t3code at 6577c6b6185167c0e502fa01f9e8e8f2dee6ff25
(MIT, copyright T3 Tools Inc.). Reference checkout is development-only.

- apps/server/src/resourceTelemetry/HostResources.ts samples native CPU deltas
  and available memory; it does not infer load from session counts.
- apps/server/src/provider/CodexProvider.ts reads account/read and
  account/rateLimits/read through the native app-server.
- apps/server/src/provider/ClaudeProvider.ts probes SDK initialization and
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET with a never-yielding
  prompt, so discovering accounts/limits sends no inference prompt.
- provider/{claudeUsageLimits,codexUsageLimits}.ts preserve provider windows,
  plan differences and unavailable results. Session history is not a quota source.
- project/AgentSessionScanner.ts reads native saved transcripts with bounded
  streaming discovery/import and explicit provider-profile homes.

## Authority and privacy

Provider credentials remain local and are never sent to Nessie. Browser clients
receive explicit bounded summaries, not credential files, tokens or local paths.
Selected-team and computer/session entitlements remain authoritative. Personal
account details and native private history must not become visible merely because
a computer is shared. No UOA identity/profile data is copied into another server
identity store. Local permission and installed credential custody remain enforced.

## Verification

Exercise native collectors and provider read-only probes on the actual hosts,
then the signed relay and entitled API reads. Cover missing programs, expired
login, unsupported usage, stale/offline measurements and revocation. Verify the
computer/session entry points headlessly at desktop and phone widths, and keep
fixture data out of normal product execution. Record exactly which installed
and live-provider paths were exercised; compilation does not prove custody.

## Implemented scope and limits

The public [computer data contract](../../executor/docs/computer-data.md) now
defines the shipped paths. Host readings and provider quotas replace production
mock data. Recent native sessions page through discovery and the sidebar; bounded
conversation history, managed Send/Interrupt and native Queue/channel Push use the
signed relay. Shared viewers remain read-only. This starts interaction parity;
new-session creation, native thread takeover/resume, attachments, approval dialogs
and the rest of T3's workspace features are not implemented by this change.

On Maxis (Windows 11), read-only probes returned real host counters, Claude Ultra
and Codex promax plan/window data, 21 Claude conversations and 129 Codex threads.
Sample history contained 54 Claude and 73 Codex messages. No inference prompt was
sent to a real provider and no existing conversation was modified. Installed
package/custody and macOS/Linux live-provider verification remain unclaimed.
Automatic executor installation is not active; signed rollout is still governed
by the existing public release gates, independently of merging this source.

The server also retains provider-reported managed turn counts, cumulative costs
and turn-end timestamps alongside inventory metadata. Missing facts stay absent;
they are neither quota estimates nor invented zeroes. The Linux-specific gate on
Fedora 44/Node 22 passed 29 tests at public executor f8ca7bf, including the real
MCP/host Send, deduplication, independent observer and Interrupt flow. Fedora
ran only this bounded Linux verification; no application services were hosted.
