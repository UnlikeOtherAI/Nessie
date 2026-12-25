# Error reporting

Nessie uses the standard Sentry SDKs for errors and Firebase Crashlytics for
mobile crashes. The admin keeps the same reporter in browsers and the desktop
app. Diagnostics are machine-only: operators investigate them in Sentry
and Firebase, while people continue to use the existing error and recovery screens.

## Coverage

| Component | Reporter | Events |
| --- | --- | --- |
| Admin in browsers, the desktop app and phones older than the native core | Sentry Browser | Uncaught exceptions, rejected promises, React errors, handled query/mutation failures, console errors, HTTP 400–599, and missing pages |
| API | Sentry Node | Unhandled exceptions, Pino errors/fatal logs, console errors, and every HTTP error response, including handled 404s |
| Worker | Sentry Node | Unhandled exceptions and console errors |
| Local administration CLI | Sentry Node | Unhandled exceptions, command failures and console errors; no product analytics |
| Nessie Computer CLI and daemon | Sentry Node | Unhandled exceptions, command failures and console errors; no product analytics |
| iOS and Android apps | Sentry React Native and Firebase Crashlytics | Native/RN crashes, faults the app core reports and faults of Admin controllers in the app |
| Desktop shell and Windows Computer tray/service | Sentry Rust | Rust panics; the service also reports terminal startup failures |
| macOS Computer menu bar app | Sentry Apple | Native crashes and uncaught NSExceptions |

The SDKs retain their standard event processing, stack traces, breadcrumbs and
deduplication. There is no custom anonymity filter or ten-event page cap.
Browser history breadcrumbs show navigation leading to a 404. A 404 remains a
warning, and the existing Back to channels action still works. Expected 4xx
responses are included because operators requested visibility into all failures;
use Sentry's project quotas and issue management to control noise.

An SDK cannot report every process termination. SIGKILL, a Windows forced
process termination, power loss and some out-of-memory exits cannot execute a
reporter. The Rust SDK reports panics; it does not add Crashpad for native access
violations or segmentation faults. Crashlytics and Sentry's supported mobile
crash/hang mechanisms depend on the platform. A missing or abandoned journey is
not automatically evidence that a person was confused.

The API never attaches a request body to an event
(`httpIntegration({ maxRequestBodySize: 'none' })`, `api/src/lib/sentry-options.ts`).
The SDK's default attaches up to 10 kB of the body of the request an event was
raised in, and the API reports every 4xx: a refused sign-in would have carried
its password, a failed `POST /api/v1/workflows/secrets` its value, and a wrong
sign-in-again before showing a secret the person's password. Method, route and
status are what a report needs. `api/test/secret-reveal-error-reporting.test.ts`
proves no envelope carries them; its `-control` sibling turns bodies back on and
sees the password arrive, so the first cannot pass by reporting nothing.

The SDKs' defaults are not a guarantee of mathematical anonymity. This setup
does not attach Nessie profiles or call setUser/setUserId. SDK-generated
installation/session identifiers and diagnostic context remain governed by the
providers' standard configuration.

## Configuration and credentials

No account password, API access token or actual ingestion identifier belongs in
source. GitHub workflows reference Secrets; local values stay outside Git.

| Secret or environment value | Use |
| --- | --- |
| NESSIE_SENTRY_DSN | Existing hosted admin image build; exposed to Vite as VITE_SENTRY_DSN |
| NESSIE_SERVER_SENTRY_DSN | API/worker runtime environment on the deployment host |
| NESSIE_CLI_SENTRY_DSN | Local administration CLI runtime environment |
| NESSIE_MOBILE_SENTRY_DSN | Mobile release build; exposed as EXPO_PUBLIC_SENTRY_DSN |
| EXPO_PUBLIC_SENTRY_ENVIRONMENT | Optional standard environment label for native preview, production and diagnostic builds |
| NESSIE_COMPUTER_SENTRY_DSN | Computer release build; embedded in the packaged Node runtime and native apps |
| NESSIE_DESKTOP_SENTRY_DSN | Desktop native release build |
| NESSIE_SENTRY_AUTH_TOKEN | Scoped build/upload credential; never a runtime client value |
| NESSIE_SENTRY_ORG | Sentry organization for mobile symbol uploads |
| NESSIE_MOBILE_SENTRY_PROJECT | Mobile project for symbol/source-map uploads |

Client DSNs and Firebase client configuration remain extractable from released
applications even when supplied through Secrets. They grant ingestion, not
account administration. Keep privileged upload tokens separate. Firebase API-key
restrictions and supported Sentry project filters/quotas are the standard abuse
controls; hiding a public identifier in Git does not authenticate submissions.

Handled HTTP responses use message events, so their issue names and default
grouping describe the method, route and status. They do not inherit the
reporting hook’s synthetic stack. Exceptions retain the SDK’s normal stack traces.

API and worker entry points preload instrument.js before application dependencies.
The embedded worker reuses the API process's Sentry client. SDKs keep the existing
process exit behavior; short CLI commands flush pending reports for up to two seconds.
Both CLIs disable SDK process sessions and performance sampling, including when
a release or tracing environment variable is present, so successful use sends nothing.

Deploy installs the server DSN from Actions Secrets over SSH stdin into the
host-only Compose environment. The installer validates input, preserves other
settings and never prints the value. Browser builds use the standard Sentry
Vite plugin to upload hidden source maps, then delete them from the output.
The upload token is a BuildKit secret and never enters the shipped image.

Mobile's Expo plugin and Metro configuration use Sentry's standard symbol and
source-map upload integration. Configure SENTRY_AUTH_TOKEN, SENTRY_ORG,
SENTRY_PROJECT and EXPO_PUBLIC_SENTRY_DSN in the existing EAS preview/production
environments as well as the protected GitHub Android release job. The upload
credential is a secret, not an EXPO_PUBLIC_ value. Keep the existing ignored
Firebase Apple/Android client files and Crashlytics Expo plugin.

Firebase project `nessie-509313` already has Android and iOS registrations and
live Android Crashlytics events. Mobile now includes the standard Firebase
Analytics SDK for automatic native lifecycle events and Crashlytics breadcrumbs.
The existing first-party product-count collector remains separate; see
[product counts](../testing/product-usage.md). CLI reporting remains error-only.

## Verification

Run focused package tests through Turbo with DATABASE_URL exported, as required
by [the testing standard](testing.md). The reporting tests use no database and
must not be described as database coverage.

- Admin: test:error-reporting, plus the local headless test:e2e:error-reporting journey.
  Add `--production` to build and serve the diagnostics fixture with the real
  production Vite configuration, including removal of internal Sentry SDK debug
  statements. This verifies exception, console, HTTP and navigation capture in
  the compiled output. The fixture uses a local collector and sends no live events.
- API: verify handled 404/500 responses and error logs against a test collector.
- Computer: use the real CLI entry for success and failure, and verify an SDK
  uncaught-exception report against a local collector.
- Native: compile on the owning OS, run the actual release candidate without a
  debugger, cause a disposable test crash, relaunch, and verify the event and
  readable symbols in the correct provider project.

The browser journey exercises an uncaught error, a rejected promise, a console
error, HTTP 404 and 500, twelve distinct handled failures, navigation into the
real missing-page component, its breadcrumb, and recovery through Back to channels.
It is local and headless; it must not run in GitHub Actions.

Account provisioning, Secrets, production delivery, native installed crashes,
symbol readability and alert rules are separate verification steps. A successful
compile or a locally accepted envelope does not prove any of them.

## Bug tickets

Route signed Sentry issues into native board epics through the existing agent
webhook editor. Modes, costs, permissions and focused checks follow
[Sentry issue triage](sentry-issue-triage.md).

## Additional setup

Native release jobs upload debug files to their matching Sentry projects;
Rust release builds retain line tables and use the build SHA as their release.
Verify readable frames after an installed crash, and set alerts for new and
regressed issues. Add uptime checks for the public entry points and alert on
sustained API failures. Define a small number of actual journeys before measuring
abandonment. Consider Sentry Session Replay separately for diagnosing confusing
navigation; it is not enabled by this error-reporting change.

## External sign-in launch failures

The shared external-auth launcher records client-attempt-scoped stage breadcrumbs
and one terminal failure message through Sentry Browser. Fields are limited to a
random attempt ID, switch/reconcile/address/handoff/provider-launch stage, allowlisted code,
bounded HTTP status, elapsed milliseconds, reason and source disposition. The
original switch code/status survives into a launch failure. Disposition stays
unknown unless a missing local launch credential, reconciliation with no session,
or a definitive source-session refusal establishes that the source cannot carry
the handoff. This does not assert revocation.
Raw exceptions and messages, URLs and identity fields are never forwarded by
this reporter. Reporting is synchronous and best effort; it adds no requests to
the auth protocol. Expected interaction-required and cancellation failures do not
produce an application error. Existing SDK HTTP reporting remains independent.
No attempt identifier is added to network headers or authorize URLs, so correlation
across server requests is outside this contract.

To investigate a report, find `External sign-in launch failed` in the hosted
admin's Sentry project and filter by release and the reported time. The
`auth_stage`, `auth_code` and `auth_reason` tags distinguish an address outage
from an invalid source handoff or provider-launch failure. Inspect the event's
`switch_code`, `switch_http_status`, elapsed time and same-attempt breadcrumbs
to see the failure that started recovery. A `HANDOFF_SESSION_INVALID` verdict
means the source cannot be transferred; it does not prove the person was logged
out. Repeated `UOA_AUTHORIZATION_UNAVAILABLE` events point to a service outage.

The added fields exclude raw credentials and profiles; the SDK's existing
diagnostic context remains unchanged. No new success events or cross-origin
tracking identifiers are sent. This provides failure-stage evidence, not a
latency benchmark or proof of the cause of an incident without its event.
