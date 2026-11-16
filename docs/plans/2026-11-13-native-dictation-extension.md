# Local native dictation and keyboards

## Ownership and entry points

The owning admin surface is **AI models → Voice and audio**. Its device controls
open the native recording/history surface and configure the desktop shortcut.
The same native controller serves the account-free **Nessie Dictation** desktop
app. Mobile's foreground recording/history component serves the Nessie shell
and the separate `native/dictation-mobile` entry, which never imports the Nessie
shell, sign-in or hosted admin. No standalone installer is advertised before
publication and signed-package acceptance.

`native/dictation/core` is a detachable C++17 library with a C ABI. It owns
SQLite schema/migration, settings, recognition admission, cancellation and
history retention. Every admitted session receives a nonzero 64-bit token.
Completion and cancellation require that token; disabling or unloading the model
invalidates it permanently. Asynchronous mobile calls carry decimal strings so
JavaScript cannot round the token. A late success or failure cannot save history
or cancel a newer session. Error text is an owned snapshot; adapters serialize
operation/error reads when attributing it to one call. CPU-engine adapters supply recognition; downloaded files
must pass the existing immutable manifest's size/hash checks before the adapter
marks an engine ready. Rust and Expo bind the same C++ source. One dictation
runs until it is stopped, up to an hour (`ND_DICTATION_SECONDS`); the engine sees
at most 55 seconds of 16 kHz mono PCM per call, so platforms cut the recording
into segments and admit one core session for the whole dictation. Audio is
never retained on disk. No account,
identity, membership or server profile appears in the database.

The app is the database writer and migrator. Keyboard readers must not migrate
an unknown schema. Version 1 uses WAL, a three-second busy timeout, prepared
statements, short write transactions and at most 200 transcripts. SQLite files
belong to native app support/files storage, outside any worktree. iOS shares its
database only through its application group. Full Access is required for that
shared keyboard container; it does not permit microphone capture. Clearing
history removes records, but is not represented as forensic erasure of backups.

## Platform adapters

Desktop uses native microphone capture and a global Control+Shift+Space toggle.
Shortcut replacement registers the new binding before removing the previous
one; registration failure preserves the working binding. The shortcut is a
local preference. Both hosted-admin and standalone enable switches use the
shared controller: turning dictation off also stops active microphone capture
and hides the bar, serialized against concurrent shortcut activation. Windows RegisterHotKey requires a virtual key as well as
modifiers, so the current registration adapter rejects modifier-only shortcuts.
This does not claim modifier-only shortcuts are impossible with other APIs.
If the OS refuses a shortcut, the native window asks the person to try another
combination and keeps recording keys. A shortcut conflict is distinct from a microphone or
model error. Successful history copying shows a two-second toast without replacing Ready;
failed clipboard writes keep their error and never report success. Microphone,
clipboard, model, settings, sharing and connection errors have separate messages.
Native polling preserves the error code, including automatic recording expiry.
Failures after finishing from the compact bar reveal recovery in the library
without requesting focus; the error is not left in a hidden bar.
The standalone window uses a warm neutral light/dark palette without importing
the hosted admin. Its Dictation page contains model setup or recording controls
and searchable, date-grouped history. Settings stays reachable in the sidebar;
General, Privacy, Other apps and Phone separate shortcuts, retention, loopback API
sharing and the LAN phone keyboard ([contract](../testing/local-dictation.md#phone-as-keyboard-lan-receiver)). Empty history disables Delete; deleting saved history requires an
explicit confirmation with Cancel focused first. Search filters only local transcript
text and never sends it to a server.

A separate compact recording window appears without taking keyboard focus.
It exposes labelled Stop and Cancel controls, elapsed recording time (m:ss)
and a countdown in the final minute of the one-hour safety limit. The window is
configured not to take focus; preservation of a real target still needs testing. The bar
is hidden after completion or cancellation; the main window holds recovery
errors. Both windows load the same bundled surface and translated catalogue,
but the recording window's command gate permits only status, settings, record
and cancel. It cannot read history, reveal the API token or change preferences.

The local desktop surface is bundled HTML in a native window, independent of
the network. Only its exact native origin and window label can call its local
commands. The hosted admin retains its existing origin gate and finite command
contract. Clipboard recovery and click-to-copy history are explicit; native paste checks the original foreground application and refuses when focus
changes or permissions prevent insertion. A successful input-event call is not
proof that the target field accepted text; actual insertion still needs device
qualification.

Mobile capture has separate ownership from inference. Pending permission and
native-start callbacks carry a generation; close/background invalidates it.
Repeated presses cannot create a second capture, and native lifecycle handlers
stop capture independently of the JavaScript screen. Android workers own their
audio and stop state, so an old worker cannot clear a newer capture.

Ordinary mobile recording runs in the foreground containing app; leaving cancels it.
iOS additionally offers an explicit five-minute native keyboard microphone session.
It uses real background audio input, discards idle samples, and supports keyboard
Record/Finish/Cancel with native expiry and interruption cleanup. Host-screen
backgrounding preserves that session; locking the screen ends it. Android's IME
records and transcribes in place; see [Android keyboard recording](#android-keyboard-recording).
It requests neither overlay nor accessibility-service privileges. The iOS keyboard
uses SwiftUI's public URL action to open its containing app and provides a
manual-open route. It returns no guessed host URL and uses no private selector,
responder-chain UIApplication lookup or process identifier. The person finishes
in the foreground app, returns with system Back/app switcher and explicitly
inserts the current result with `textDocumentProxy`. The iOS result uses a
protected, expiring App Group envelope, independent of retained history, and
is consumed once. No automatic clipboard write occurs on iOS. Plain typing
works without Full Access. Secure fields can exclude custom keyboards.
See [the iOS keyboard contract](../testing/ios-dictation-keyboard.md) for exact
lifetimes, permission/recovery behavior, checks and platform limitations.

### Android keyboard recording

The Android IME (`DictationKeyboard`) records with `AudioRecord` at 16 kHz mono
(voice-recognition source) until **Stop and insert**, up to an hour, which stops
as if pressed. `PcmSegmenter` cuts the recording by the shared rule: a segment
closes at 15 seconds or more once half a second stays at |s16| ≤ 327; at 30
seconds without such a pause it splits at the centre of the quietest 20 ms of
the last 5 seconds and carries the rest forward, so no word is cut mid-sound
and no sample is lost. Only the open segment is in memory. Each closed segment is
recognized on the keyboard's single background thread while the person keeps
talking, without a core session; more than two segments waiting fails the
dictation instead of dropping audio. Tap **Dictate** to start; a level bar and
the elapsed time show while recording. Stop queues behind those segments, admits
one core session for the total sample count, recognizes the tail and completes
the session with every segment's text joined, so the field and history get one
dictionary-corrected transcript. It goes into the field at Stop with
`InputConnection.commitText`, not per segment: live insertion would bypass the
dictionary and leave text Cancel could not remove. **Cancel**, `onFinishInputView`,
`onWindowHidden` and `onDestroy` stop the recorder, release the microphone and
cancel the core session, so a late recognition can neither insert text nor be
saved. Each dictation uses the core's existing token API through the existing
`DictationCore.request` JNI entry (`begin`, `complete`, `cancel`); dictionary
corrections and the history-retention setting therefore apply exactly as in the
app. No Kotlin code writes SQLite, and no new JNI function was needed.

The keyboard cannot ask for a runtime permission. Without `RECORD_AUDIO` it
shows **Allow microphone**, which opens `nessie://dictation?request=microphone`
(`nessie-dictation://` in the standalone app); the app asks on arrival. Without
a downloaded model, or with dictation turned off, it shows **Set up dictation**,
which opens the app's dictation screen. Password fields show neither dictation
nor history suggestions. Space, delete, the keyboard picker and the three most
recent history rows remain.

The app and the keyboard share one process. `DictationEngine` is the single
engine holder for both on Android: loading, decoding and release are serialized,
so the model is constructed once, and it is verified against the app's
`manifest.json` (size and SHA-256 of every pinned file) before the first load in
a process. On Android the app's JavaScript uses this native engine through the
module's `engineLoad`/`engineTranscribe`/`engineRelease` functions instead of a
second react-native-sherpa-onnx instance. The engine uses sherpa-onnx's own
Kotlin API from the classes and native library that react-native-sherpa-onnx
0.4.4 already packages (sherpa-onnx Android 1.12.35-1); the module compiles
against those classes only, so the APK carries one copy. `DictationMicrophone`
gives the microphone one owner: the app's recorder and the keyboard refuse to
start while the other holds it. The loaded model stays in memory until the
process ends, as it already did in the app.

The app's history screen re-reads the core every 800 ms while open, so keyboard
dictations appear without caching. JVM unit tests next to the module
(`android/src/test`) cover the dictation state machine, cancellation fencing,
single engine construction, microphone ownership, the level meter and model
file verification; see [local dictation](../testing/local-dictation.md#android-keyboard).

## Building the independent apps

Desktop lives in `native/dictation-app`; `pnpm exec tauri build` from that folder
bundles its local surface and shared controller. The separate identifier is
`com.unlikeotherai.dictation.desktop`. Follow the existing native signing guide;
there is no new publisher or signing identity.

Both desktop manifests pin Tauri to `2.11.2` and the global-shortcut plugin to
`2.3.2`, matching the installed JavaScript SDK's `2.11` minor version. The
`2.4.1` shortcut plugin requires Tauri `2.12`, which fails the desktop CLI's
SDK compatibility check. Keep the locked runtime, code generation and build
dependencies together; mixing `2.11` runtime with `2.12` code generation also
fails compilation. All candidate commands use `--locked`.

The aligned lockfiles passed the standalone controller test on dictator, the
standalone Windows build on Maxis, and the Nessie wrapper Cargo check on
dictator (compile-only resource override). The Windows linker still reports a
`LIBCMT`/default-library warning; the successful build does not imply that this
warning or physical microphone/shortcut acceptance has been resolved.

Mobile lives in `native/dictation-mobile`. Run `pnpm exec expo prebuild` in that
folder, then its `ios` or `android` script for a development candidate. Its app
identifier is `com.unlikeotherai.dictation`; iOS embeds the `.dictation-keyboard`
extension and shares only its application group. Release Android builds use the
same protected signing environment/plugin as Nessie and fail closed when that
configuration is missing, rather than silently using Expo's debug keystore.
iOS device distribution needs the matching app/keyboard provisioning profiles
from the existing UnlikeOtherAI team. Neither target is a published download.

## Qualification and remaining acceptance

A build is not a release. Each target needs compilation, fresh setup, microphone
permission grant/denial, model download/failure/retry, record/stop/cancel,
clipboard/history and offline restart checks. Keyboard checks additionally cover
Full Access off/on, schema mismatch, switching keyboards and return/insertion
into a real second app. Desktop checks cover conflicting shortcuts and a real
foreground target. Preserve the existing real-model/API evidence separately.

The implementation has passing macOS standalone compilation, a standalone iOS
simulator app/keyboard build, Rust unit tests and C++ SQLite tests. Fresh model
download and actual C++-routed recognition/API security checks pass on dictator. This is not Windows UI or physical phone
acceptance. Record the final per-platform results in the handoff; do not infer
acceptance from these initial checks. The parent run owns final PR screenshots
and the overall twenty-image limit.

## Public API evidence

- [Apple custom keyboard guide](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/CustomKeyboard.html): microphone restriction, text proxy and next-keyboard control.
- [Apple open access](https://developer.apple.com/documentation/uikit/configuring-open-access-for-a-custom-keyboard): separate keyboard sandbox and shared container permission.
- [SwiftUI Link](https://developer.apple.com/documentation/swiftui/link): public URL-opening control; no guarantee of automatic return to a keyboard's host app.
- [Microsoft RegisterHotKey](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-registerhotkey): virtual key, modifiers and conflicts.
- [Android input methods](https://developer.android.com/develop/ui/views/touch-and-input/creating-input-method): IME and input connection contract.
- [Android background microphone restrictions](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start): while-in-use permissions are not a blanket background recording grant.

## Implementation qualification, 13 November 2026

| Environment | Revision / scope | Observed result |
| --- | --- | --- |
| Maxis, Windows 11 | `448a6ab12b`, C++ CTest and Rust tests | Passed SQLite concurrency, retention, session invalidation and late callback success/failure regressions. |
| Maxis, Windows 11 | `448a6ab12b`, real public model | Fresh immutable mirror download and recognition passed (284 ms for the public sample). Local API authentication, origin/host, PCM/body limits and disabled-model refusal passed. |
| Maxis, Windows 11 | `feb148cdc1`, standalone build/controller and DOM fixture | Standalone executable compiled. Native controller test passed for a controlled microphone failure; bundled UI fixture showed 35% then 75% download progress and persistent failure feedback. These are controlled tests, not Windows UI acceptance. |
| Maxis, Windows 11 | Standalone candidate SHA-256 `c7b70149ab61e830db0015da1d0cbbe291c558676c15e9e628ce0cfdfbdfde7c` | Actual native window exercised through its WebView: invalid shortcut rejected, alternate shortcut saved after the default conflicted, fresh model download reached ready, progress survived WebView reload, sharing started/stopped, enable/disable and history retention saved. Native microphone capture started and cancelled. A public sample sent to this app’s API appeared in history; copying and deleting it completed through the UI. No physical shortcut or speech insertion claim. |
| Maxis, Windows 11 | `9f5bdf5ff0`, TypeScript and production JS | All 36 selected admin/mobile/standalone typecheck and capture tasks passed, including five async capture fixtures. Standalone Android production Hermes export passed (642 modules, about 2 MB). |
| dictator, macOS | Core and standalone desktop | CTest and Rust checks passed. The actual public model/API path passed before session-token changes (about 0.9 seconds for the public sample); Windows above separately exercised the token-aware core. |
| dictator, macOS | `9f5bdf5ff0`, standalone iOS simulator app and embedded keyboard | `xcodebuild` passed with the shared C++/SQLite module and keyboard extension. No physical phone inference or keyboard insertion was tested. |
| umac, Android build host | `feb148cdc1`, standalone arm64 app and IME | Gradle `:app:assembleDebug` passed. This is a debug APK candidate, not installed-device or release-signing acceptance. |
| dictator, macOS | Nessie desktop wrapper | Cargo check passed using a compile-only Tauri config that omits unstaged executor bundle resources. No full Nessie package/install claim follows from this check. |
| dictator, macOS | Developer ID signed standalone candidate | Native UI model download/readiness, shortcut validation/save and enable/disable were exercised. The candidate was not notarized or published. |
| Maxis, Windows 11 | Redesigned UI snapshot `4ad336677471652f7c1017fa3333268469d992af`; executable SHA-256 `bd6e6ec5e49a606c7449ee4dc8506aef602400a642bbcc2fb49bd73b6ac5919b` | Standalone build and rendered flow passed. Actual native UI passed shortcut validation/save, enable/disable, retention, sharing/address copy/key clearing, public-audio recognition through its API, history search/copy/deletion, and native microphone start/cancel through the separate recording bar. Global shortcut delivery, focus preservation and target insertion were not established by these clicks. |
| dictator, macOS | Redesigned desktop surface and window controller | Standalone controller test and Nessie wrapper compile-only check passed. Tauri built a Developer ID signed app; strict signature verification passed for team `23B7GTLBN7`. This candidate was not notarized, published or substituted for the older running candidate. No new Mac microphone acceptance is claimed. |

CUA explicitly refused access to `com.apple.UserNotificationCenter` at the
microphone permission prompt. That restriction was preserved. Later controlled
CUA shortcut presses did not deliver a global callback; no physical hotkey,
microphone-to-target insertion or global-error UI acceptance is claimed. Windows
speech-to-target insertion, physical iOS/Android microphones, keyboard app handoff/return/insertion,
retention-off clipboard return and offline device restart remain acceptance
items. The earlier disabled T3 device tools were not bypassed. No installed app
was overwritten, no signing identity was changed and no installer download link
was added. The parent owns final visual review and release qualification.

## Interface revision

The replacement follows the official Wispr Flow desktop product visuals in the
[interface research](../research/2026-11-13-wispr-desktop-interface.md): sidebar,
inset white content panel, quiet controls and dated transcript rows. It keeps
Nessie branding and renders implemented local capabilities. Reference images
stay outside the repository. No public standalone download or final PR is ready
until the interface and remaining device flows have been qualified.

The revised UI's controlled tests include delayed native acknowledgements.
Action controls disable immediately during a save and recover after the native
response; a quick second click is not silently discarded while still appearing
available. Seven DOM cases and a rendered journey cover progress/navigation,
history search and safe text rendering, clipboard failure, shortcut rejection,
token hiding, confirmed deletion, timed copy feedback and 1020/620/390-pixel
layouts, including a dark-mode run. Website instructions describe the
new sidebar/settings flow in all 41 languages; the desktop UI catalogue covers
the seven supported admin locales through six language catalogues.


## Review fixes and evidence boundaries

The final visual review prompted timed copy feedback, confirmation before
clearing history, cause-specific recovery messages, consistent manual-paste
instructions, date-relative history headings and matched privacy/recording cards.
The recording bar has SVG controls, tooltips and a native elapsed timer; no fake
waveform is shown. A live level meter and a global Escape cancellation binding
are not implemented. The native window records the shortcut from the keys pressed;
Voice and audio keeps its text field.
The shortcut's second press finishes a recording in code; real key delivery is
still an acceptance item.

Windows snapshot `016ba3ef72cebd69fa7cc70d52bf79ca11cea310`, executable SHA-256
`de26215059e8a3ee2beab793030ee4d005bf465ee4a439c9d91841f7d7d41d83`, passed
the native controller regression, eleven DOM/catalogue checks, rendered UI
journeys and the actual Windows flow. Copy feedback disappeared after two
seconds with Ready still visible. Cancelling deletion kept history; confirming
deleted only the public test transcript. The actual model transcribed public
sample audio through its API. Microphone verification remained start/cancel.
Screenshots identify these distinct sources of evidence. They do not prove
speech recognition from the microphone or physical shortcut delivery.

The article omits the phone keyboard paragraph until phone handoff/insertion is
qualified; the product guide retains the implementation instructions. The old
rejected native draft is not the repository base and must not be labelled a PR
Before image. The native page and recording bar are new relative to the actual
base revision. Only actual Windows captures are selected for native PR evidence;
interactive preview examples are explicitly fixture data.


The updated macOS controller test and Developer ID app build also passed after
these review fixes, with strict signature verification. This remains a build
candidate, not notarized distribution or a new microphone acceptance result.


Maxis also passed the refreshed admin browser journey and the article at 1280
and 390 pixels on snapshot `e71cf4625b018d991690b6814bc78ecd786d0300`.
Website lint/typecheck and their selected prerequisites passed (16 tasks).
Admin captures use a fixture native bridge; the article captures use the actual
website component. The final selection remains 15 images, including two base
comparisons and three actual Windows images. Drafts and reference images are not
part of the PR evidence count.


Voice and audio groups sharing, the shortcut and local history under separate
shared Section headings, with an explicit active-sharing status. Shortcut help
matches the native window in all seven admin locales. The shared SectionLabel
capitalization and existing model-scope control are retained to follow the
admin design system; those cosmetic review suggestions do not justify a second
heading or selector implementation. The admin sharing address remains selectable;
the standalone window also provides Copy address.


The grouped Voice and audio controls passed the refreshed admin journey and
all 50 selected lint/typecheck prerequisite tasks on Maxis at snapshot
`71d53b66e58eb13080778c69bc0d78ff7c8967c5`. The desktop microphone error uses
its own catalogue entry, preserving the shared mobile screen's existing
platform-neutral recovery message.


Final desktop recovery candidate: snapshot
`4bade8cbd52340660ed6da49e371916d7e6d3b23`, Windows executable SHA-256
`a7b54a79d27708d98bf0f34206711b177084e3342dadd0700296df787c66ee8f`.
Maxis repeated the actual native flow successfully, including disabling
local dictation during active microphone capture: recording stopped and the
compact bar closed. The shared controller owns this operation for both admin
and standalone commands. Eleven DOM/catalogue checks, the Windows controller
test and build passed. The final Mac controller test, wrapper compile-only
check and Developer ID app build also passed; strict signature verification
passed. The Windows candidate was stopped and its temporary launch task removed.
The selected native screenshots now come from this candidate. No physical
hotkey, microphone-to-target insertion or phone acceptance is added by this run.


## Interface pass, 15 November 2026

The desktop window was reworked for consistency: one type family, a status
pill, platform key labels, a recording view with a clock, download size, a
recorded shortcut, copy feedback on the row, and an icon-only sidebar below
760 pixels. German copy now addresses the reader formally throughout. Screens
for Notes, Dictionary and a graded model catalogue exist but stay hidden until
the native side offers them; see the
[handover](2026-11-15-dictation-notes-dictionary-models-handover.md).

Windows check of this pass: revision
`baa0eefd497643b37fa72bdcd730d165486a3b57`, debug executable SHA-256
`970a7423f9302df927ddabfd9c2a5eb61cf4da8c68a195b9f737809f0e0e7072`, on Maxis.
The real window was driven through its WebView2 debugging port. Notes,
Dictionary and Models stayed hidden; a pressed Ctrl+Alt+K and a Windows-key
combination were registered by the controller and Shift+D alone was ignored;
one press turned dictation back on; the access key was shown, hidden and
copied, and the real model transcribed public audio through the shared address;
real microphone capture showed the recording view, a running clock and the bar,
and stopped on Cancel and on turning dictation off; history copy, search and
confirmed deletion worked. Keys were injected into the web view, so physical
global-shortcut delivery, speech insertion into another app and phone
acceptance remain open, as before. The Mac window was type-checked and its
bundle rendered in headless Chromium on dictator, but the Mac app was not run.
The candidate was stopped and its launch task and copy removed.

Acoustic check, 15 November 2026: revision `d2677d1376` on Maxis recorded
through its USB microphone while dictator's built-in speakers played a
synthesized sentence across the room. Input RMS peaked near 0.07 and the
Windows app saved "Remind Maya to send the signed contract by Friday afternoon
and book a table for four people at 7.30" to history. Two earlier runs looked
empty only because the harness read history before recognition finished; the
harness now waits for the new row.
