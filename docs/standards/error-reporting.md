# Error reporting

Nessie uses the standard Sentry SDKs for errors and Firebase Crashlytics for
mobile crashes. The hosted page keeps the same reporter in browsers and native
WebViews. Diagnostics are machine-only: operators investigate them in Sentry
and Firebase, while people continue to use the existing error and recovery screens.

## Coverage

| Component | Reporter | Events |
| --- | --- | --- |
| Hosted admin and native WebView content | Sentry Browser | Uncaught exceptions, rejected promises, React errors, handled query/mutation failures, console errors, HTTP 400–599, and missing pages |
| API | Sentry Node | Unhandled exceptions, Pino errors/fatal logs, console errors, and every HTTP error response, including handled 404s |
| Worker | Sentry Node | Unhandled exceptions and console errors |
| Local administration CLI | Sentry Node Core | Unhandled exceptions, command failures and console errors; no product analytics |
| Nessie Computer CLI and daemon | Sentry Node Core | Unhandled exceptions, command failures and console errors; no product analytics |
| iOS and Android shell | Sentry React Native and Firebase Crashlytics | Native/RN crashes and handled WebView loading, HTTP and process-termination failures |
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

API and worker entry points preload instrument.js before application dependencies.
The embedded worker reuses the API process's Sentry client. SDKs keep the existing
process exit behavior; short CLI commands flush pending reports for up to two seconds.

Mobile's Expo plugin and Metro configuration use Sentry's standard symbol and
source-map upload integration. Configure SENTRY_AUTH_TOKEN, SENTRY_ORG,
SENTRY_PROJECT and EXPO_PUBLIC_SENTRY_DSN in the existing EAS preview/production
environments as well as the protected GitHub Android release job. The upload
credential is a secret, not an EXPO_PUBLIC_ value. Keep the existing ignored
Firebase Apple/Android client files and Crashlytics Expo plugin.

The existing first-party product-count collector exports to Google Analytics;
see [product counts](../testing/product-usage.md). Its live production/export
status must be checked in the connected account before adding another Analytics
SDK or property. Native Firebase Analytics has not been added by this change.

## Verification

Run focused package tests through Turbo with DATABASE_URL exported, as required
by [the testing standard](testing.md). The reporting tests use no database and
must not be described as database coverage.

- Admin: test:error-reporting, plus the local headless test:e2e:error-reporting journey.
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

## Additional setup

Complete readable browser source-map uploads and native symbol uploads for each
release, tag events with the actual source revision, and set alerts for new and
regressed issues. Add uptime checks for the public entry points and alert on
sustained API failures. Define a small number of actual journeys before measuring
abandonment. Consider Sentry Session Replay separately for diagnosing confusing
navigation; it is not enabled by this error-reporting change.
