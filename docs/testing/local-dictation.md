# Local English dictation

## Desktop launchers

The native Mac and Windows user menu (bottom-left avatar) includes **Nessie
Dictation**. It dispatches the existing bounded `open` action; a failed launch
keeps the menu open with an error and allows another attempt. Browsers and mobile
shells do not show this desktop launcher. The Mac application menu also includes
**Nessie → Tools → Dictation**, preserving the standard About, Services, Hide,
Quit, Edit and Window items. Menu labels follow the admin language publication.
The native menu reports launch failure with a dialog.

Both doors open the shared local library window, restoring it when minimized.
The existing Voice and audio doorway and the standalone account-free app retain
the same controller. The standalone bundle and local window use the microphone
artwork in `assets/dictation/`; regenerate PNG, ICO and ICNS from its editable
mark with `node native/dictation/scripts/generate-icons.mjs`.

In the bundled desktop app, change **Your settings → Appearance → Colours**
with Dictation open. The pages, sidebar and recording bar take the main app's
colours. The titlebar follows the app's light or dark appearance. Try both
schemes and a theme with distinct navigation and page colours. Close and reopen Dictation
to check its first paint. Sign out with Dictation open to check that it no
longer shows the previous account's colours. The standalone desktop app uses
its own system-aware library palette.

On iOS and Android, choose a theme in the same Appearance settings and open
Dictation from **Voice and audio**. Check its background, text, primary
controls and switches in light and dark themes. On iOS, also open it from the
dictation keyboard. The account-free app still uses the system palette.

## Model setup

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

## Decoder lifetime

On iOS, a verified installation can report ready before the ONNX decoder loads.
The first transcription or keyboard activation loads it. Check a second recording
within 90 seconds, then try another after 90 seconds of inactivity. Backgrounding
the app releases an idle decoder unless a keyboard session needs it. A memory
warning during recognition defers cleanup until the current request finishes.
Check that returning from the keyboard still delivers the complete transcript.

On desktop, the model selection stays on disk. The first transcription loads
the model and the monitor releases it after three idle minutes. An active note
keeps the decoder between segments. Run the native dictation `verify` example
in release mode on macOS to exercise transcription, forced idle eviction,
reloading and disabling. Compare the process's resident memory after each
step. The size of the model download does not measure resident memory.

## Ownership and eligibility

The browser fixture exercises the shared native-settings doorway and window-open
failure/retry through the real admin controls at desktop and phone widths. The
native UI fixture covers shortcut rejection and saving. It proves bridge dispatch and feedback; actual OS shortcut delivery and
the native window remain separate device checks.

The shared C++ core owns recognition admission, session tokens, cancellation,
SQLite settings, paired-phone digests and history. Desktop Rust supplies verified model downloads,
the transcribe.cpp recognizer, the loopback HTTP listener and the LAN phone-keyboard receiver. Mobile supplies the
download manager and a native sherpa-onnx recognizer through React Native. The desktop's hosted page supplies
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

A dictation — the desktop shortcut, the chat composer or a phone — records until it is stopped, up to one hour;
at the hour it stops and finishes like a Stop, never discarding the audio. The
microphone stream is cut into segments by the same rule as Notes, identical on
every platform (`native/dictation/src/segment.rs`): a segment closes at 15
seconds or more once half a second (8,000 samples) stays below 0.01 full scale.
A segment that reaches 30 seconds without such a pause is not hard-cut: it
splits at the centre (start + 160 samples) of its quietest 20 ms window, sliding
one sample at a time over the last 5 seconds (lowest mean |s16|, ties to the
latest), and the samples after the split start the next segment, so no sample
is lost or repeated. The hour cap ends a recording without a split. Each closed
segment is recognized in the background, in order, while the
person keeps talking. Only the current segment and the text so far stay in
memory; no audio reaches disk. At most two closed segments wait for
recognition: if recognition falls further behind, the dictation fails with an
error instead of dropping audio. Stop admits one core session for the whole
dictation, recognizes the tail and completes it with every segment's text
joined by single spaces, so it is one history row with the dictionary applied
once, pasted once. Cancel discards everything. Every engine call stays at or
under 55 seconds. The chat composer (a hosted page in Nessie desktop, native in the phone apps) drives the same flow with
`transcribeSegment` (`{ audioBase64 }` → `{ text }`, no session or history)
and a final `transcribe` carrying `prefix`, after `beginTranscription` with the
whole dictation's sample count; with a prefix the tail may be empty.

A local recognition failure does not retry through Ledger. Inference is
serialized; the desktop API returns a busy response instead of accumulating
audio jobs, including while a dictation's segment is being recognized. Cloud (Ledger) dictation sends each closed segment as its own `/api/voice/transcriptions` request and inserts the joined text once at Stop.

On phones the native recorder (`startRecording`) applies the same rule and emits
each closed segment as a `recordingSegment` event (`{ audioBase64, index }`,
in order, emitted before `stopRecording` resolves). `stopRecording` returns
`{ tail, segments }`: the open tail (possibly empty) and how many segments were
emitted, so the app waits up to three seconds for one still crossing the bridge
and fails rather than finishing without it. At an hour native
stops capturing and emits `recordingLimit`; the app then stops as if Stop were
pressed. The app recognizes segments through `DictationSegments` with the
`transcribeSegment` bridge action; a missing segment index fails the dictation.
The app's screen and the computer keyboard show elapsed recording time.

## iPhone message box (native chat)

The native iPhone composer (`mobile/modules/nessie-chat/ios/ChatDictation.swift`) makes the same choice as the web
composer and keeps no engine of its own. Its Swift side asks the app through `ChatDictationBridge.swift` and
`mobile/src/lib/native-chat-dictation.ts`, which drive the recorder, segment rule, recognizer, dictionary and history
described above (`DictationCapture` and `DictationSegments`):

- Local English dictation ready and turned on: the whole dictation runs on the phone. Nothing is uploaded and it works
  offline. Stop inserts the joined text into the composer that started it, never sends it.
- Local dictation turned off after setup: the team's voice model (`/api/voice/transcriptions`) is the saved choice.
- Local dictation missing, downloading, failed or unsupported: the composer asks. **Set up dictation** opens the shared
  setup screen (no microphone, no automatic start); **Use your team's voice model** states that the audio goes to the
  team's speech service and applies to that composer only. A phone that cannot run it and a team without a voice
  model get a plain message.
- A denied microphone offers **Open Settings**. An interruption, the background, a busy recognizer, the one-hour limit
  and being offline end the dictation with the draft unchanged. Cancel and leaving the screen drop the recording.
- The separate **Record voice message** attachment stays a file recording; the two never run together.

If a previously connected dictation bridge disconnects, times out or sends an unreadable status,
the composer leaves the microphone off. Cancelling during team transcription also cancels the pending
segments. A late response from that recording cannot change the next draft or its recording state.

Builds whose chat module has no dictation half use the team's voice model only. Physical checks: first tap with no
model, with a downloading model and with a ready model; the team choice; denied microphone; airplane mode with each
route; a phone call during a recording; the voice message while dictation is idle.

## Mac and Windows local API

The loopback API is on by default and starts with the app, Nessie desktop or
the standalone Dictation app. It listens on
`http://127.0.0.1:17861/v1/audio/transcriptions`; when that port is taken it
takes one the OS assigns. It runs whether or not the model is ready: requests
before setup, or while dictation is turned off, return 503 `{"error":"not_ready"}`.
**Settings → Other apps → Share with other apps** (or the switch in Voice and
audio) turns it off and on and saves at once; the choice is the core's
`localApi` setting and survives restarts.

The access key is created once, stored as `local-api-token` (owner-only) in the
dictation data directory and reused on every launch. **Make a new key**
replaces it at once on the running listener without changing the address;
apps holding the old key get 401 until they read the new one. **Show access
key** reveals it only on explicit request; status responses never include it.

Other apps need no manual step. While the API is on, the app writes
`{ "url": "<actual address>", "token": "<key>" }` to a per-user discovery file:

- macOS: `~/Library/Application Support/Nessie Dictation/local-api.json`, mode 0600 in a 0700 folder.
- Windows: `%APPDATA%\Nessie Dictation\local-api.json`, with a protected DACL granting only the current user's SID.
- Linux: `$XDG_CONFIG_HOME/Nessie Dictation/local-api.json` (default `~/.config`), mode 0600.

The file is written beside its destination with these permissions and then
renamed, so no broader copy exists. Turning the API off removes the file only if
it still names this listener: when Nessie desktop and the standalone app both
run, the file names the one that started last. Quitting leaves the file in place
so the same address and key work after the next launch.

Send `POST`, `Content-Type: application/json`, and `Authorization: Bearer TOKEN`.
The JSON body is `{ "audioBase64": "..." }`: signed little-endian 16-bit mono
PCM at 16,000 samples/second, at most 55 seconds. The result is `{ "text": "..." }`.
This is a PCM JSON API, not OpenAI's multipart file API. No microphone access is
given to callers: they supply their own audio. Requests with an Origin header
or a Host other than the exact bound loopback address are rejected. There is no
CORS permission. Tokens and audio must not be logged.

The sandboxed Mac App Store build includes Apple's network-server entitlement
for this listener. The runtime still binds only to IPv4 loopback and requires
the bearer credential.

## Phone as keyboard (LAN receiver)

**Settings → Phone → Phone as keyboard** in the dictation window lets a paired
phone type into whichever app has focus on this computer, like a software KVM.
It is off until the person turns it on (core setting `phoneKeyboard`), and then
starts with the app until they turn it off. Hosts without a desktop shell
cannot type and report it unavailable.

Transport: HTTPS on `0.0.0.0:17862` (an OS-assigned port when taken), TLS 1.2/1.3
with rustls/ring and a self-signed certificate generated once and kept as
owner-only `receiver-certificate.der` and `receiver-key.der` in the data
directory. The phone pins the certificate's SHA-256 fingerprint (lowercase hex
of the DER bytes); no CA is involved. Plain HTTP is not served.

Discovery: while the receiver runs, it advertises `_nessie-dictation._tcp`
through `mdns-sd` with TXT `v=1`, `id=<machine id>` and `name=<computer name>`.
The machine id is 32 random hex characters created once by the core
(`machineId`). The instance name is `<name> (<first 8 of id>)`, so two
installations on one computer do not collide. Turning the receiver off
withdraws the advertisement. If advertising fails, Settings says phones cannot
find the computer by name and pairing still works from the QR address.

Pairing: **Show pairing code** creates one offer, valid for two minutes and
spent by the first successful pairing; a new offer replaces the old one, and
leaving the tab or pressing Cancel withdraws it. The QR encodes
`nessie-dictation://pair?v=1&host=<LAN IPv4>&port=<port>&id=<machine id>&fp=<sha256 hex>&code=<32-hex secret>`.
Beside it, Settings shows a six-digit fallback code and the short fingerprint:
the first 16 hex digits, uppercase in groups of four (`3F2A 91C4 0B7E D5A8`).
A phone that pairs with the six-digit code finds the computer by mDNS and must
show the same short fingerprint before trusting it. `POST /v1/pair` accepts
either the QR secret or the six-digit code.

Endpoints (JSON; bodies are limited to 64 KiB, larger ones get 413):

| Request | Auth | Result |
| --- | --- | --- |
| `POST /v1/pair` `{ "code", "deviceName" }` | none | 200 `{ "deviceToken", "id", "name" }`; 401 `{"error":"code"}` for a wrong, expired or spent code; 429 after five wrong codes in the last minute (counted across all callers, right codes included); 409 `{"error":"limit"}` at 20 phones |
| `GET /v1/hello` | Bearer deviceToken | 200 `{ "id", "name", "v": 1 }` |
| `POST /v1/type` `{ "text" }` | Bearer deviceToken | 204 once the text is pasted into the focused app |
| `POST /v1/key` `{ "key": "enter" \| "backspace" \| "tab" \| "escape" }` | Bearer deviceToken | 204; an unknown key is a 4xx |

A missing or unknown token returns 401. A request carrying an `Origin` header
gets 403, so web pages cannot drive the keyboard. Each request has a 15-second
limit. The device token is 64 random hex characters; the core stores only its
SHA-256 digest with the phone's name (`paired_devices`, schema 6), and Settings
lists paired phones with **Remove**, which revokes the token at once.

Typing uses the dictation insertion path: the text goes to the clipboard and a
synthetic paste is sent to the foreground app; keys are single synthetic key
presses. Neither is sent into Nessie itself or while a modifier key is held, and
on macOS both need the Accessibility permission. When the OS refuses, the
request returns 409 `{"error":"insertion"}`. The clipboard keeps the typed text,
as it does after dictation.

Dictation, Copy and every paired phone deliver through one owner
(`native/dictation/desktop/delivery.rs`), one request at a time. Each paste
keeps the clipboard for 300 ms after it is sent, because the target reads it
later, so two phones typing at once never paste each other's text.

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
hardware, settings enable/disable, desktop service on/off and a new key, and
Phone as keyboard on/off, pairing and removal. The Rust unit tests cover the
token and discovery files, pairing expiry and single use, the bearer guard,
the pairing rate limit, body limits and a real pinned-HTTPS pair-and-type round trip. Capture matching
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

The default global shortcut is Control+Shift+Space. In bundled Nessie,
first use asks **Use dictation in any app?**. **Enable in any app** activates
the shortcut; **Only in Nessie** unregisters it while retaining local recording
and conversation dictation. Change the choice under **Settings → General →
Use dictation in any app**. The nullable `systemWide` key lives in the existing
per-device SQLite settings table without a schema-version change. Older stores
ask once on their next local use; the choice survives restart. While unanswered,
the previously registered shortcut only opens setup, never the microphone.
The conversation microphone likewise opens the shared native setup before its
first local capture. Choosing a configured model still uses that provider.
Enabling never starts recording or requests microphone access by itself.

The standalone Nessie Dictation app always enables the global shortcut. It has
no first-use scope question or General toggle. Both hosts use the same native
controller and window; standalone selects its host mode at construction. That
mode ignores any saved bundled choice and cannot be changed by a page action.

On Mac, the native window reads Accessibility permission and offers **Open
Accessibility settings** while system-wide dictation lacks it. The same notice
appears on Home and General in both hosts; revoking or granting permission updates it.
Without Accessibility, clipboard/history recovery remains available. Microphone
permission is requested on the first explicit recording.

The native browser fixture covers both choices, remembered decline after reload,
registration failure/retry and permission guidance; the composer fixture checks
that unanswered setup opens without starting browser audio, and that declining
still permits local capture. C++ tests cover persistence and read-only older
stores. These fixtures do not prove OS shortcut delivery or physical insertion.

In the native window, **Settings → General → Change** records the keys pressed.
On Windows, press **Alt+Shift** and release both; on Mac, use **Option+Shift**.
Either press/release order works. These chords activate once after release;
adding a letter, another modifier or another held key cancels their activation.
Ordinary Ctrl, Alt or Command shortcuts with a letter, number or Space still
save at once. Shift alone is not a shortcut. Escape or Cancel keeps the saved one. Voice
and audio opens this same native editor. Registration failure preserves
the old shortcut. The microphone is native; completed text
is copied, with history available if pasting fails. A best-effort native paste targets only the original foreground application;
permission denial or changed focus leaves the clipboard/history recovery path.
Insertion acceptance must not be inferred from clipboard copy or an input-event receipt.

Modifier-only chords use a Windows low-level keyboard hook and Mac AppKit local
and global event monitors, through one release-state recognizer. They observe
physical key state without swallowing keys, reading text or keeping a key log.
Mac global keyboard observation needs Accessibility, as automatic insertion does.
Changing the shortcut or disabling bundled global dictation removes its listener.
The editor temporarily uses the same native observer when the OS withholds a
modifier keyup from its WebView; Cancel, losing focus and closing the window
remove that temporary observer. A Windows-only acceptance test sends Alt/Shift
through the real Win32 interface in an interactive desktop session:
`cargo test --manifest-path native/dictation/Cargo.toml --features capture modifier_shortcut::platform::tests::windows_delivers_each_modifier_order_once_after_release -- --ignored --test-threads=1`.
It covers both press/release orders and listener removal. It is explicitly
ignored in ordinary suites and CI; service/session-0 shells cannot inject input.

The iOS keyboard requests Full Access for a protected local result handoff.
Record and finish in the foreground app, return using Back or the app switcher,
and tap the text to insert it once. The result expires after two minutes and
works with history off; copying is explicit. The keyboard cannot use the
microphone. Plain typing works without Full Access. Android's keyboard records
and transcribes in place and inserts the result directly; see
[Android keyboard](#android-keyboard). Neither platform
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
state, including when the window opens after the failure. With retention off, the Android keyboard still inserts each dictation; nothing reaches history.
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

### Android keyboard

The Android keyboard records and recognizes without opening the app, with the
same model, core session tokens, dictionary and retention setting as the app;
[the Android keyboard section](../plans/2026-11-13-native-dictation-extension.md#android-keyboard-recording)
describes ownership, the shared engine and permission/setup doorways.

Focused check: the module's JVM unit tests, through the generated app project
(`mobile/android` or `native/dictation-mobile/android` after `expo prebuild`):

```sh
./gradlew :nessie-dictation:testDebugUnitTest
```

They use controlled capture, core and recognizer fakes; they establish neither
microphone capture nor real recognition. Manual check on a device or emulator
with the model downloaded: enable **Nessie Dictation** in Settings → System →
Keyboard → On-screen keyboard, deny and then allow the microphone through
**Allow microphone**, dictate into another app's field, cancel during
recording and during recognition, hide the keyboard mid-recording, then open
the app's dictation screen and confirm only completed dictations are in
History. Repeat with history off (text inserted, nothing kept) and in a
password field (no dictation or suggestions).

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
recognition cancelled before persistence. On desktop width it also records past
a minute on both the local and the configured route and checks that every
segment's text and the tail are inserted once, in order (`DICTATION_LONG=0`
skips those two minute-long recordings).
