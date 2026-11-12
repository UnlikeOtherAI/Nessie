# Native document and browser authority

These checks cover the mobile bridge and Windows browser withdrawal. They do
not require a server migration or database suite. Package tests still run
through Turbo with the verification environment's `DATABASE_URL` exported.

## Portable checks on Maxis

- Run `pnpm exec turbo run lint typecheck test --filter=@nessie/mobile` with
  bounded concurrency. The new `native-document-bridge.test.ts` executes
  bootstrap and delivery scripts in distinct JavaScript contexts: early
  messages, foreign/opaque frames, raw legacy Android messages, stale nonces,
  outgoing callbacks and exact connection-proof query delivery.
- `native-api-origin.test.ts` covers production and configured self-hosted API
  origins and rejects credentials, paths and destination changes.
  `call-external-url.test.ts` includes the absent Android frame field.
- Run existing `test:file-download`, `test:document-link-share` and
  `test:appearance-navigation` Turbo tasks for `@nessie/mobile`, and root
  translation, release-note, navigation and markdown gates. No UI copy changes.
- Use a frozen dependency install to validate the updated WebView patch hash.
  The pinned 13.16.0 adapter must apply cleanly; do not substitute another version.
- Run `pnpm --filter @nessie/mobile test:e2e:native-admin-document` for the
  browser cache transport, and `test:e2e:connection-recovery` with its configured
  React Native Web fixture runtime. These are local headless checks, never CI.

## Android on umac

Build the mobile candidate with the pinned Android SDK/Gradle configuration and
exercise its actual WebView in an isolated test app/device. Do not replace the
person's daily app. Start from a conversation and try an external main-frame
link and redirect, a blob download, Google Meet/Jitsi links, and an embedded
frame. The main document must remain Nessie; meeting links open externally,
export uses the existing picker, and embedded content remains usable. Exercise
both native frame metadata and the legacy event-and-load path without promoting
a subframe to the main document.

In the test document, call the raw native bridge from a cross-origin or opaque
frame, including a forged route, external-auth request, call, export, Kelpie
message and cache-ready message. None may reach its handler. Repeat old envelopes
after reload. The real top document must publish its route and dismiss boot
recovery. Try Full refresh, Retry and process recovery.
Navigate between two in-app screens with `pushState`, use Back and change a
filter with `replaceState`; the nonce and native capabilities must stay active.
The adapter marks those history events separately from `onPageStarted`.

## iOS on dictator

Compile the containing mobile app and use an existing compatible simulator for
the HTTPS cached-document probe described in [native cache verification](native-admin-cache.md).
Confirm preparing/ready/failure messages cross the common envelope and the
accepted document restores native chrome after cache replacement and Full refresh.

Through the real sign-in/workspace doorway, complete and cancel external auth,
including a result arriving during reload. Only the new bound Nessie document
may receive the callback. Test registration and opening a push notification;
call start, mute, end and state after reload; file export and link sharing.
Voice must use the build-selected API origin; foreign provisioning must never
start a native request. Use a configured self-hosted build as well as the
default-origin fixture, without operating production accounts. These runtime
checks are not claims made by the JavaScript tests.

## Windows on Maxis

The private pipe adds a native-owned `authorityGeneration` field. Rust assigns
it before `spawn_blocking`; deauthorization advances it without changing helper
lifetime. The helper admits the highest generation at reader ingress and checks
it again when queued work starts and when an owner/grant is published. A newer
generation revokes the old grant even if new authorization reaches the pipe
before a delayed deauthorization. Status 409 identifies superseded work and
must not close retained local tabs. Build the Rust shell and helper together.

Run `cargo fmt --check --manifest-path desktop/src-tauri/Cargo.toml`, then
`cargo test --locked --manifest-path desktop/src-tauri/Cargo.toml kelpie::` and
`cargo check --locked --manifest-path desktop/src-tauri/Cargo.toml` using the
existing native prerequisites. Configure `native/kelpie/windows` with the pinned
CEF SDK/wrapper and `-DNESSIE_KELPIE_TESTS=ON`, build targets
`nessie_kelpie_local_session_test` and `nessie_kelpie`, then run
`ctest --test-dir <build> -R nessie_kelpie_local_session_test --output-on-failure`.
The session test pauses queued authorization, in-flight verification and first
owner publication across withdrawal, then admits newer work and checks that
the local profile binding survives.

In an isolated Windows candidate, open Browser from a conversation, retain a
local tab, delay authorization and switch teams. Release delayed work after
withdrawal: remote authority must remain withdrawn and the tab must remain.
Repeat during first open, then authorize in the new team, close/reopen Browser
and sign out. Compiler and unit results do not replace this flow.

## Controls and documentation scope

This change adds no controls or keyboard shortcuts. Existing on-screen Back,
Search, Full refresh/Retry, call controls, sharing/export actions and the
conversation Browser doorway remain the homes for their capabilities. Exercise
their click paths in the platform checks above. The bridge and pipe changes
restore existing policy, so user documentation and rendered screenshots do not
gain a new interaction. Engineering contracts and release notes describe the
boundary and self-hosted build setting.
