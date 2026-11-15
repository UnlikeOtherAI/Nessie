# Local English dictation

The shared composer microphone and **Admin → AI Models → Voice and audio → Local English
dictation** control one model on the current native installation. The audio tab
uses `/admin/models?tab=audio` and is independent of organisation/team policy;
the popup opens it directly. Reload preserves the tab, and switching tabs does
not stop the native download. Browsers explain that setup needs the native app. These
settings are device-local, not organisation policy or a second identity store.
The same settings component is used inside the first-use dialog.

The default model is NVIDIA Parakeet Unified English 0.6B. Phones use its
quantized sherpa-onnx non-streaming NeMo transducer variant; desktop uses its
GGUF variant with transcribe.cpp. User-facing copy calls it **Local English
dictation**. `native/dictation/catalog.json` pins the conversion revision,
file sizes and SHA-256 hashes. The model's 663,043,117 bytes contain weights
and tokens, never executable code. The download also includes NVIDIA's licence
and a `Notice.txt` attribution. See the [original model card](https://huggingface.co/nvidia/parakeet-unified-en-0.6b)
and [conversion instructions](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/offline-transducer/nemo-transducer-models.html).
The upstream model uses the NVIDIA Open Model License; sherpa-onnx is Apache-2.0.

Nessie's `nessie-downloads` Cloudflare R2 bucket serves all six pinned files at
`https://downloads.nessie.works/models/local-english-v1/8c3a10fb13408c7a7054f6898958bf1c64a8d6c7/`.
That immutable folder also has `manifest.json` and `SHA256SUMS`. The mirror
preserves the conversion's original bytes and hashes. Both native implementations
read the same shared catalogue and choose an engine variant. Desktop GGUF files
stream through the Nessie download service from public, revision-pinned Hugging
Face files; the qualified mobile ONNX files use the Cloudflare R2 mirror. No
Hugging Face key is needed. See [catalogue maintenance](dictation-library.md#catalogue-refresh-policy).
Publication verifies every public file's complete SHA-256 and size before
changing the bundled URLs. Future changes use a new versioned folder, never
overwrite this one. Large files use multipart S3 upload with short-lived
credentials restricted to this prefix, derived from the existing downloads
publisher; credentials never enter the app or repository.

## Ownership and eligibility

The browser fixture exercises the shared native-settings doorway and window-open
failure/retry through the real admin controls at desktop and phone widths. The
native UI fixture covers shortcut rejection and saving. It proves bridge dispatch and feedback; actual OS shortcut delivery and
the native window remain separate device checks.

The shared C++ core owns recognition admission, session tokens, cancellation,
SQLite settings and history. Desktop Rust supplies verified model downloads,
the transcribe.cpp recognizer and the optional local HTTP listener. Mobile supplies the
download manager and a native sherpa-onnx recognizer through React Native. The hosted WebView supplies
only finite actions and bounded 16 kHz mono PCM, never paths, download URLs or
listener addresses. Trusted-origin checks precede native dispatch.

The admin image explicitly includes the shared TypeScript contract. CI and
desktop edge releases include `native/dictation/` in their build inputs;
Turbo includes the contract in admin and the full core in mobile cache keys. Mobile pins the
sherpa filesystem peer to 2.37.0 for React Native 0.83 code generation.

Only 64-bit ARM/x86 devices are eligible. Catalogue minimums name marketed memory,
so a device qualifies when it reports at least 85% of the minimum: an "8 GB"
phone or PC reports less than 8 GiB of usable memory. Composer recognition has no
overall time limit; Stop and Cancel end it. Phone keyboard recognition keeps its
60-second quarantine because a stalled decoder cannot be interrupted.
The phone installation requires 2 GiB free disk space. Desktop entries require
at least four times their model size in RAM and their download size plus
512 MiB of free disk space. These are conservative
admission limits, not a claim that every qualifying device has passed a speed
benchmark. Installed files are verified again before loading. A failed load
is an error, never a ready model. Missing hardware information fails closed.

Closing the popup or navigating to another page does not cancel a download.
Returning queries native state. Download completion does not start the
microphone automatically. An app that quits is not claimed to keep downloading,
but an interrupted download resumes instead of restarting from zero:

- **Phones** (`mobile/src/lib/dictation-download.ts`, store in
  `dictation-download-store.ts`) grow each catalogue file as `<name>.part` in
  8 MiB HTTP `Range` chunks. `<name>.part.json` records the URL, size and SHA-256
  it was started for; a changed catalogue entry discards the stale part. A
  dropped network, killed app or restarted phone loses at most the chunk in
  flight. Each 206 must name exactly the requested range; a 200 means the server
  ignored `Range`, so that file restarts from the whole response. Size and SHA-256
  are checked on the completed file only; a mismatch discards it. Verified files
  are skipped, and progress shows the kept bytes before anything is fetched.
- **Desktop** (`native/dictation/src/model.rs`) appends one `bytes=N-` request to
  `model.partial` with the same 206/200 rules; a mismatched `Content-Range` or 416
  discards the part. Model directories are named by SHA-256, so a republished file
  never continues old bytes; `resume.rs` removes unlisted, uninstalled directories.
  A dropped connection reconnects three times (5, 10, 15 s) before showing the error.

Both write a `requested` marker when the person starts the download and remove
it once installed. A relaunch with that marker continues automatically in the
existing **downloading** state. Phones also continue when the app returns to the
foreground after a failed attempt, and reconnect up to three times while open.
The phone free-space check subtracts kept bytes. Focused gates:
`pnpm exec turbo run test:dictation-download --filter=@nessie/mobile` and
`cargo test --manifest-path native/dictation/Cargo.toml model::`.

Local recordings are bounded to 55 seconds and remain in memory. A local
recognition failure does not retry through Ledger. Inference is serialized;
the desktop API returns a busy response instead of accumulating audio jobs.

## Mac and Windows local API

**Share with other apps** starts `http://127.0.0.1:17861/v1/audio/transcriptions`.
It is off initially and does not restart automatically after quitting Nessie.
**Show access key** reveals the current service's random bearer token only
on explicit request; it is excluded from ordinary status responses. Stopping
sharing closes the listener. A later start creates a new token. Disabling
local dictation stops sharing too. A port conflict is an error; no process is
stopped or replaced. There is no phone API.

Send `POST`, `Content-Type: application/json`, and `Authorization: Bearer TOKEN`.
The JSON body is `{ "audioBase64": "..." }`: signed little-endian 16-bit mono
PCM at 16,000 samples/second, at most 55 seconds. The result is `{ "text": "..." }`.
This is a PCM JSON API, not OpenAI's multipart file API. No microphone access is
given to callers: they supply their own audio. Requests with an Origin header
or a Host other than the exact loopback address are rejected. There is no CORS
permission or LAN listener. Tokens and audio must not be logged.

The sandboxed Mac App Store build includes Apple's network-server entitlement
for this listener. The runtime still binds only to IPv4 loopback and requires
the same explicit sharing action and bearer credential.

## Verification

Run `cargo test --manifest-path native/dictation/Cargo.toml` and the real-model
example `cargo run --manifest-path native/dictation/Cargo.toml --example verify
-- ABSOLUTE_ISOLATED_MODEL_DIRECTORY` on dictator for macOS and Maxis for
Windows. The example downloads and verifies the pinned model, recognizes a
public upstream speech sample, checks the authenticated local endpoint, and
rejects missing credentials, browser origins and a disabled model. It never
prints the service token. Native wrapper compilation and hands-on flows remain
separate requirements; the example alone does not qualify them.

Browser/native UI checks must cover first tap, download, dismissal/reopening,
ready dictation insertion without send, download failure/retry, ineligible
hardware, settings enable/disable and desktop service on/off. Capture matching
desktop and phone evidence for the most significant changes from the base and
final revisions. Keep the final PR evidence to at most 20 images; drafts and
retakes do not count. The `/dictation` website article reuses the translated
setup explanation and links directly to the guide; its animation is an
illustration and never requests microphone access.

## Native history, shortcuts and standalone targets

The [native extension architecture](../plans/2026-11-13-native-dictation-extension.md)
defines the C++/SQLite owner and native adapter boundaries. Desktop recognition
uses its persisted settings and history; Expo calls the same core through
Objective-C++ or JNI. The native history window opens from **Voice and audio →
Open dictation and history**. Selecting a transcript copies it. Retention can
be disabled and the history cleared without deleting the model.

The desktop Dictation page groups history by date and searches transcript text
locally. Sidebar Settings separates General (model and shortcut), Privacy
(retention and deletion), and Other apps (API sharing/address/key). The recording
bar is a separate non-activating window with Stop and Cancel. The bundled HTML,
CSS and two scripts (`app.js`, then `library.js`) are shared by standalone and
Nessie desktop targets. Notes, Dictionary and the model catalogue are connected
to the core and listed in native `settings.features`. Their behavior and Apple
history synchronization are described in the [library guide](dictation-library.md).

Run the local controlled browser flow with
`node native/dictation/ui/tests/browser.mjs`, using the admin's installed
Playwright dependency and `CHROMIUM_PATH` when required. It covers download
progress across navigation, history/search/copy failure, a pressed shortcut that
is refused and then saved, model grades and language choice, a note from
recording to deletion, dictionary entries, retention, the access key and narrow
layouts. Evidence goes outside the checkout by default; set
`DICTATION_EVIDENCE_DIR` to override it. This fixture offers Notes, Dictionary
and Models itself, and does not establish native focus, global shortcut delivery
or microphone input.

The native controller publishes change events only for mutations. Read-only
settings, history and library requests must not notify their own subscribers;
doing so recursively refreshes the window and fills the Windows message queue.
After starting an owned Windows debug candidate with a loopback WebView2 debug
port, set `DICTATION_CDP` to that endpoint and run
`node native/dictation/ui/tests/native-read-events.mjs`. It exercises repeated
reads against the actual native bridge and rejects a notification cascade.

Build the account-free desktop candidate with
`cargo build --manifest-path native/dictation-app/Cargo.toml`. Package through
Tauri only with the repository's existing signing process; a debug executable
is not a signed installer. `native/dictation-mobile` is the independent Expo
project, using the shared foreground recorder, model adapter and keyboard module.
Its bundle/package identity is `com.unlikeotherai.dictation`, distinct from
Nessie. Never replace an installed Nessie app with this identity.

The default global shortcut is Control+Shift+Space. In the native window,
Settings → General → Change records the keys pressed and saves a complete
combination at once: Ctrl, Alt or Command with a letter, number or Space; Shift
is optional and never enough alone. Escape or Cancel keeps the saved one. Voice
and audio opens this same native editor. Registration failure preserves
the old shortcut. The microphone is native; completed text
is copied, with history available if pasting fails. A best-effort native paste targets only the original foreground application;
permission denial or changed focus leaves the clipboard/history recovery path.
Insertion acceptance must not be inferred from clipboard copy or an input-event receipt.

The iOS keyboard requests Full Access for a protected local result handoff.
Record and finish in the foreground app, return using Back or the app switcher,
and tap the text to insert it once. The result expires after two minutes and
works with history off; copying is explicit. The keyboard cannot use the
microphone. Plain typing works without Full Access. Android still records in
its foreground app and inserts through its IME on return. Neither platform
guesses the previous app or claims an automatic return. The dedicated
[iOS keyboard contract](ios-dictation-keyboard.md) describes lifecycle and checks.

Run the portable SQLite contract with CMake/CTest from `native/dictation/core`.
It exercises read-only access, persistence, cancellation, bounded audio,
retention and unknown schema rejection. Use Maxis for portable/Windows checks,
dictator for Apple targets and umac for Android. Record actual UI/device results
separately from compilation. No new standalone public download is claimed here.

`Dictation candidates` compiles the standalone Mac/Windows executable and runs
the C++ storage contract when their own inputs change. It never signs or
publishes a download. Existing Nessie desktop filters still include the shared
`native/dictation/` source, and mobile typecheck hashes the full shared directory.
Linux desktop compilation now needs ALSA development headers for native capture.

The C++ regression suspends recognition A, invalidates its session, starts B,
then lets A finish with either success or failure. It verifies B remains active
and only B reaches history, for cancellation, disable/re-enable and model reload.
Mobile dispatch carries the same session token through JNI/Objective-C++;
unscoped completion/cancellation is rejected. Owned error snapshots remain valid
after subsequent calls. Windows paste refuses physically held Control as well
as Shift, Alt or Windows keys. The expiry poll stops only the still-expired
capture under its lock and never starts a new recording.

Capture ownership has a focused `@nessie/mobile#test:dictation-capture` Turbo
gate: permission resolving after close/background, repeated starts, an old native
start resolving during a newer recording, and cancel during stop. These are
controlled asynchronous fixtures, not physical microphone acceptance. Native
Swift/Kotlin compilation separately checks lifecycle and permission adapters.
The standalone desktop shows download percentage and a native-observed shortcut-failure
state, including when the window opens after the failure. With retention off, Android retains its explicit Paste recovery instructions.
iOS uses the expiring one-time delivery described in its keyboard contract.

Metro explicitly watches the shared native catalogue and UI dictionaries for both
mobile entries; those files are outside Expo's package-only watch list. Generated
Rust/CMake outputs are excluded. Standalone Android JS export is a separate gate
from an Android debug APK build, which otherwise relies on a development server.

The standalone candidate workflow runs the core concurrency regression, the Rust
controller's controlled microphone-error recovery, and a bundled-UI DOM fixture
that receives 35% then 75% download progress and the persisted shortcut error. These
gates establish adapter/renderer behavior; CUA synthetic key presses on dictator
did not produce a global callback, so physical shortcut delivery still needs
qualification. The OS microphone permission prompt remains inaccessible to CUA
and was not bypassed.

### iOS background keyboard recording

The explicit five-minute keyboard microphone uses native audio ownership and
`UIBackgroundModes=audio`; host UI backgrounding does not cancel it. Activate it
in Keyboard setup with the local model ready, return to your field, and use
Record/Finish/Cancel on the keyboard. Stop the microphone from either surface.
See [the iOS keyboard contract](ios-dictation-keyboard.md) for idle-sample disposal,
corrected-core completion, cancellation fencing, expiry and qualification limits.
The existing foreground recorder and Android lifecycle are unchanged.

### Scoped cancellation and first-use choice

Composer, mobile host and phone-keyboard recognition use the same
`native/dictation/transcription.ts` request lifecycle. `beginTranscription`
admits a core token; `transcribe` must carry it; `cancelTranscription` invalidates
only that token. Abort during admission cancels as soon as admission returns.
Close, background and Cancel abort the owning request before a late completion
can retain history or become eligible for iCloud. The loopback PCM API continues
to admit its own token. UI-only generation checks are not persistence guards.

A native installation without a ready model shows the local download/Settings
choice even when the server can transcribe. The optional **Use configured model**
button explicitly chooses that route for the mounted composer. A download is
still owned by native code and continues when the dialog closes. The browser
journey covers server capability both available and unavailable, and delayed
recognition cancelled before persistence.
