# Manual live site-agent verification

`node scripts/site-agent-live/run.mjs` drives the real hosted login, installation
setup and Help/Chat frame using headless Chrome. It is manual-only and refuses
`CI`. It does not mock API responses, fabricate claims, inject authentication
storage, export browser storage or write traces, HAR files or videos.

Use this only for an authorized live evaluation: it creates or reuses the
**Nessie Help** installation and spends the selected team's existing AI credits.
It deliberately publishes one reviewed generic procedure. The source installation
and approved guidance remain available for the Nessie pilot after the browser closes.

## Start and transfer the normal grant

Run on the development host with the integrated checkout's existing dependencies
and Chrome. Choose an evidence directory outside all disposable worktrees:

```powershell
$env:SITE_AGENT_LIVE_EVIDENCE_DIR = 'C:/Users/ondre/Projects/Nessie-Site-Agent-Live-Evidence'
node scripts/site-agent-live/run.mjs
```

`SITE_AGENT_LIVE_ADMIN_ORIGIN` defaults to `https://app.nessie.works` and must
be an exact HTTPS origin. `SITE_AGENT_LIVE_TEAM` defaults to `UnlikeOtherAI`;
the current team's translated switcher title must match before setup or a paid
turn. `CHROMIUM_PATH` may select an installed Chrome executable; otherwise the
driver uses Playwright's `chrome` channel. `DEBUG` and `PWDEBUG` must be unset,
because verbose tool diagnostics can expose form arguments.

The driver opens the actual LoginPage's **One-off login code** dialog, then prints
an `intake_ready` record containing a random loopback URL. The intake binds only
`127.0.0.1`, requires its exact Host and Origin, expires after 15 minutes, accepts
one valid submission, and sends no-store responses. Open that URL in the normal
browser. In the already signed-in production app, use Account menu → One-off
login code or Advanced → Session debug to create a normal grant. Copy it directly
to the local form and choose **Transfer once**. Do not print the textarea value,
paste it into chat or shell commands, or put it in environment variables or files.
The form clears its field before sending and uses fetch rather than a form-history
navigation. Close the intake tab after transfer; the listener closes immediately.

The grant stays in process memory only and is entered into the real sign-in
dialog. UOA and the existing redemption owner validate it normally. The driver
never reads the redemption response body. Bearers, cookies and app storage stay
inside a fresh, nonpersistent browser context, which is closed on completion or
failure. No session snapshot is saved. Follow [the debug-login contract](../standards/debug-login.md)
for expiry, one-use and independent recipient-session behavior.

## Installation and enabled pilot

The driver verifies the selected team through its visible team control, opens
Site agents, and reuses only one row matching both **Nessie Help** and the exact
admin origin. If absent, it creates that setup through the normal form with blank
instructions. Ambiguous matches fail instead of editing an arbitrary installation.
It reports only the installation ID and public ID, then waits up to 45 minutes
for this installation's enabled, teacher-authorized pilot response on normal page
reloads. Enable `NESSIE_SITE_AGENT_PILOT_INSTALLATION_ID` through the normal
deployment configuration using that ID. The driver does not change deployment.

After admission it opens a new, unsaved site-agent form. The real agent must first
inspect the page, then fill its Product name field with a generic test value. The
driver checks the visible value and the returned `page_inspect`/`page_fill` action
names, captures the test field, and clears it through the normal control. During
this phase a browser network guard blocks unrelated API writes; exact POSTs for
normal auth, the installation's page/chat/procedure endpoints, and the shell's
presence and push-surface heartbeats remain live. Heartbeats are recorded only
as counts in two fixed categories. Activity WebSocket/SSE traffic is read-only;
preference changes, read acknowledgements and business writes stay blocked.
The matching installation row opens through its actual trailing **Open Nessie Help**
button, which uses the existing row navigation handler. It never submits
the draft. A second turn asks for generic preparation steps, then the driver uses
**Save procedure** and waits for the actual reviewed publication result.

## Evidence and limits

The external directory receives `receipts.json` and cropped or masked screenshots.
Receipts contain finite stage/status values, response HTTP statuses, UUID request
and observation references when supplied, closed action names and saved/refused
results. They omit credentials, request bodies, prompts, replies, candidates,
page text and full network URLs. Screenshots show the test-owned heading/field,
save confirmation and chat controls with transcript and candidate masked. Failure
output omits exception messages because Playwright can include private arguments.

`live_ui_complete` means this real UI path returned a saved procedure and the
visible action was independently checked and reversed. The operator must still
correlate the receipt times/IDs with real UOA/Ledger selected-team usage and the
stored sanitized procedure and Jev outcomes. The script cannot establish privacy
accuracy from a saved status or claim commercial subscription/trial activation.
Record that readback separately without copying private model inputs into logs.

The loopback and request boundaries have focused, credential-free tests:
`node --test scripts/site-agent-live/intake.test.mjs scripts/site-agent-live/requests.test.mjs`.
They cover structural app binding, Host/Origin refusal, one-use admission,
no-store, timeout, exact background POST/method admission and business-write
refusal. Receipt tests make auth body/header access and complete response-header
access fail; only a site-agent response's individual `x-request-id` header may be read. They
do not establish live UOA, billing or model behavior. The broader controlled
[pilot](site-agent-pilot.md), [SDK](site-agent-embed-sdk.md) and
[privacy](site-agent-procedure-privacy.md) journeys remain separate proof tiers.
