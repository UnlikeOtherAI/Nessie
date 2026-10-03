# Browser Team content retirement

The team picker and existing call, chat-tool and connection controls remain the
entry points. Voice installation references, usage reports and buffered call
transcripts use the admitted API origin, human, organisation and Team storage
namespace. Closing a retired call preserves its transcript only in its original
namespace. Returning to that Team may replay its own queue; another Team cannot.
An in-flight queue submission cannot clear a replacement generation's snapshot.
Legacy unowned queues are preserved without being adopted.

Chat-tool choices, selected tool agents and shared-browser banner dismissals use
the same namespace. Session debug exports only an app-bound one-off login code; no content storage.
Returning from external connection consent checks the original content generation
before invalidating its captured query client or opening a provider URL.

Browser notifications display the existing translated generic new-message text.
Retiring their Team closes them and rejects a later click. Retiring a browser
voice call closes capture, playback and transport and prevents late state updates.

This frontend release is compatible with the current API and installed native
shell contract. Database ownership, API authorisation and native generation
protocol changes require their separately verified cutover. Client generations
are presentation fences, never server or database authority.

Verification uses the ordinary admin tests through Turbo and the headless
`@nessie/admin test:e2e:team-content` desktop/phone A–B–A evaluation. The browser
evaluation controls HTTP responses while using the real picker and session
coordinator; it does not establish production API or PostgreSQL RLS isolation.

The release passed 2,978 admin assertions with zero skips, admin type checking,
focused lint and all seven translation catalogues. The headless desktop and phone
flows both passed and saved screenshots outside the disposable checkout under
`~/.local/share/nessie/testing/team-content-20260930/client-followup/`.
