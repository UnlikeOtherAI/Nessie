# iOS dictation keyboard

## Supported flow

The keyboard's home is the iOS keyboard picker. Add **Nessie Dictation** in
Settings → General → Keyboard → Keyboards, enable **Allow Full Access**, and
hold the globe key in a normal text field to select it. The containing app's
**Keyboard setup** section explains the same steps and opens its Settings page.
Plain QWERTY typing, shift/caps lock, accented letters (hold a letter), numbers,
symbols, delete/repeat, space, newline, hide and the system keyboard picker work
without Full Access. There is no autocorrect, swipe typing or predictive text.

**Dictate in Nessie** creates a fresh local request and attempts to open the
containing app using SwiftUI's public `openURL` action. If iOS declines, open
Nessie manually. Press Record in the app; the extension never accesses the
microphone or loads the recognition model. Finish recording there, then use
system Back or the app switcher to return. Tap the returned text to insert it
at the current cursor. No guessed host-app URL, private API, automatic paste,
network request, typed-context collection or clipboard transfer is involved.
Insertion never sends a message. The text proxy has no insertion acknowledgement;
a call returning is not proof that a particular app accepted the text.

Android differs: its keyboard records and transcribes in place without opening
the app, through the same core session API and history. See
[Android keyboard recording](../plans/2026-11-13-native-dictation-extension.md#android-keyboard-recording).

## Five-minute keyboard microphone

In **Keyboard setup**, choose **Turn on keyboard microphone for 5 minutes**
with the local model ready and enabled. Only this explicit foreground action can
ask for microphone permission and activate the audio session. Return to your
text field with system Back or the app switcher. **Record**, **Finish** and
**Cancel dictation** now work on the keyboard without reopening Nessie. Tap the
returned text to insert it once; further dictations use the same microphone
session. **Turn off microphone** is available in both the app and keyboard.

The host owns a real `AVAudioEngine` input tap and a `.record` audio session,
with `UIBackgroundModes=audio`. No silent playback, private API or network
recognition is used. The microphone remains active between dictations; those
samples are immediately discarded. The app explains this before activation,
shows the remaining time and stop control; the keyboard shows microphone,
recording and recognition state. iOS also displays its system microphone
indicator. There is no custom Live Activity or Dynamic Island widget.

`KeyboardAudioOwner` lives with the native module, independently of React views.
Its native timer polls session-bound commands in the protected App Group every
200 ms. Commands cannot activate, renew or extend the session. A monotonic
five-minute deadline stops the engine even if the wall clock changes. Idle audio
is never retained. The module-lifetime local-model listener performs recognition;
native code completes through the shared core and returns its corrected
transcript. Completion is serialized with cancellation under the cross-process
lock before history admission. The extension never loads C++.

### One dictation, many segments

A keyboard dictation has no fixed length: it records until **Finish**, or until
60 seconds before the session expires, when it finishes by itself so the last
part can still be recognized. The owner drains the host's capture every tick
and splits it with the rule shared by every platform and in-app recording
(`DictationSegmenter.swift`): a segment closes at 15 seconds or later after half
a second below 1% of full scale. A segment that reaches 30 seconds without such
a pause is not cut mid-word: it splits at the centre of the quietest 20 ms window
(320 samples, lowest mean level, ties to the latest) in its last 5 seconds, and
the samples after the split start the next segment. Every sample is kept exactly
once; the one-hour cap ends the tail without a split. Only the open segment and
segments awaiting recognition stay in the host's memory; nothing reaches disk,
the App Group or the extension. Audio never crosses the handoff, so the
extension's memory budget does not bound the dictation.

Each closed segment goes to the same `keyboardAudio` listener while recording
continues, one recognition at a time and in order, under the request's ID. Its
text stays in native memory and writes no history. **Finish** admits one core
session for every captured sample, recognizes the tail, and completes that
session once with the segments' text and the tail joined, so history, the
dictionary and the inserted result see one transcript. A silent tail completes
with the segments' text alone; no audio at all delivers an empty result without
recognition. Every recognition has its own 60-second deadline; missing it ends
the session as before. If two segments are already waiting, recognition has
stalled: the dictation fails visibly (**Could not recognise speech**) and is
cancelled instead of dropping audio. Cancel, expiry, interruption and Stop
discard segments and pending text with the core token.

The delivery envelope is unchanged: one request, one result, single use. It
stays in its `recording` phase until the whole dictation completes, then
becomes `ready` or `empty` with its two-minute expiry.

Backgrounding or closing the host screen preserves this explicitly activated
session. Phone calls, input-route changes, media-service resets, screen locking,
expiry and explicit Stop cancel pending work, invalidate the core token and
release the microphone. Nothing resumes automatically. Host termination leaves
no valid session after its three-second heartbeat expires. Reopen Nessie and
activate again. Recognition failure allows a new recording; missing callbacks
time out rather than leaving the keyboard stuck. Full Access revocation blocks
keyboard commands; use the host stop control or wait for the bounded expiry.

The ordinary app Record button remains a separate foreground-only flow and is
disabled while the keyboard microphone is active. Permission/start callbacks
are generation-guarded. Denial or interruption never grants background access.

## Privacy and lifetime

`KeyboardHandoff.swift` is compiled into both the Expo module and extension.
One protected, backup-excluded App Group envelope holds a UUID, phase, expiry
and optionally the resulting text. `flock` serializes cross-process updates;
atomic replacement prevents partial JSON. The keyboard does not link the C++
core, open SQLite, read history, or read the document around the cursor.
The containing app remains the sole history writer through the existing core.

A request expires after five minutes; a completed result after two minutes.
Delivery consumes the envelope before calling `textDocumentProxy.insertText`,
so reopening the keyboard cannot insert it twice. Cancel removes it. Expired or
corrupt data is removed on the next read. The app also sweeps on launch, on
entering the foreground or background, and every five seconds while it owns a
keyboard session. iOS does not guarantee erasure while both processes are stopped.
A new request supersedes the old one; old completion/cancel callbacks cannot
modify a newer request. Delivery works with retained history off. The containing
app clears its visible result on backgrounding; copying is an explicit action.
A failed permission or transcription attempt can re-arm the same unexpired
request for a new recording; it never reuses captured audio. Full Access enables
this local App Group exchange, not cloud recognition.

## Platform limits and reference

Password fields and telephone pads use Apple's keyboard. An app can prohibit
third-party keyboards entirely. Full Access does not override these restrictions.
There is no supported universal automatic return to an arbitrary previous app.
The bounded session supports in-place keyboard recording after host activation.
It does not promise Wispr's automatic return or a custom Dynamic Island widget. No physical acceptance follows
from simulator compilation or controlled transcript injection.

Checked 15 November 2026:

- [Apple recording category](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/record)
  permits continued recording with the audio background mode; interruptions still apply.
- [App Review Guidelines 2.5.4](https://developer.apple.com/app-store/review/guidelines/#software-requirements)
  restrict background services to their intended purpose. This implementation uses real
  microphone input for a person-enabled recording workflow; compilation does not establish
  App Store approval or physical background eligibility.

- [Wispr iPhone setup](https://docs.wisprflow.ai/articles/7453988911-set-up-the-flow-keyboard-on-iphone)
  describes keyboard setup, separate permissions, return variation and recovery.
- [Apple custom keyboards](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/CustomKeyboard.html)
  specifies microphone, secure-field and phone-pad restrictions and text proxy insertion.
- [SwiftUI system events](https://developer.apple.com/documentation/swiftui/system-events)
  documents the public URL action; it does not guarantee keyboard app handoff.

## Focused verification

On dictator, compile/run `KeyboardHandoffTests.swift` with the production store:

```sh
swiftc mobile/modules/nessie-dictation/ios/KeyboardHandoff.swift \
  mobile/modules/nessie-dictation/tests/KeyboardHandoffTests.swift \
  -o .artifacts/keyboard-handoff-tests
.artifacts/keyboard-handoff-tests
```

This exercises absent/corrupt state, claim replay, foreign IDs, superseded
callbacks, single consumption, request/result expiry, silence and cancellation.
It creates no history database and never opens a microphone or pasteboard.
Run strict SwiftLint on the changed Swift sources and translation validation.
Run the focused mobile lint/typecheck/capture checks; portable heavy checks run
on Maxis. Generate each app's iOS project through its existing Expo plugin.
Repeat prebuild to verify existing targets gain new sources without duplicates.

Build the standalone app and embedded extension on an existing simulator.
With Xcode 27.2, the current third-party Pods declare obsolete iOS 13 resource
targets; the bounded simulator build override `IPHONEOS_DEPLOYMENT_TARGET=16.4`
aligns them with the app floor. This is not a source or device-signing override.

Manually verify: add keyboard; type with Full Access off; enable Full Access;
start handoff; record/finish/return; inspect actual insertion into another app;
repeat with retention off; cancel and return; deny microphone and recover;
background/interruption; expired result; secure field; globe and long-press
accents; VoiceOver and large text; dark mode; phone and tablet. Record actual
revision, device and outcomes. Existing macOS microphone-prompt restrictions
must not be bypassed. Keep screenshots outside the repository and distinguish
controlled results from real speech recognition.

## Historical foreground simulator evidence, 15 November 2026

On dictator, reused **Fermentea iPhone 16 Pro Max**, iOS 26.5,
`4EA6685F-8019-4BA7-81A9-3CD1E788627B`, through the single existing Device Hub.
No simulator was created and no physical install was changed.
The standalone Release app and embedded extension built with normal simulator
signing and the iOS 16.4 deployment-floor override. An earlier unsigned candidate
could not open its App Group; it was replaced by the normally signed candidate.

Observed with the keyboard sources in `75a6970e4f`: Settings registration;
Full Access on/off; actual letter (`hi`), number (`1`) and accented-letter (`å`)
insertion into the separate SwiftUI destination; ABC/123/symbol layout switching;
opening Nessie from its keyboard button; returning and tapping a controlled
result with retained history off; one-time disappearance of that result; typing
still working and dictation blocked after revoking Full Access; and Apple's
keyboard replacing Nessie in a separate secure field. The test destination must
keep its secure field on another screen: SwiftUI's password form heuristics
can suppress custom keyboards in a neighbouring text editor too.

`SeedSimulatorDelivery.swift` supplied the public test sentence through the
production handoff store after the real keyboard created a request. This is
controlled insertion evidence, **not** speech recognition or microphone evidence.
The app reported **Model unavailable** with recording disabled on this simulator.
No eligibility check or macOS microphone prompt was bypassed. Physical capture,
permission denial/recovery, real audio interruption, VoiceOver, large text,
tablet layout and microphone-to-text insertion remain unverified. Foreground
handoff is not full Wispr background-session parity.

Screenshots, outside the repository:

- `/Users/dictator/Projects/artifacts/ios-dictation-keyboard-20261115/controlled-result-history-off.png`
- `/Users/dictator/Projects/artifacts/ios-dictation-keyboard-20261115/inserted-and-full-access-off.png`

The optional native destination is under `mobile/modules/nessie-dictation/tests/host`.
Copy its two files into an ignored test directory, run `xcodegen generate` there,
and build its `KeyboardTestHost` scheme for the existing simulator. It has no
network, persistence or account and does not change the production app.
Compile the seed helper with `KeyboardHandoff.swift`; pass only this test
installation's simulator App Group directory from `simctl get_app_container`.
It refuses non-simulator paths and requires an outstanding keyboard request.

## Background-session qualification

Compile `KeyboardHandoff.swift`, `DictationSegmenter.swift`, `KeyboardAudioOwner.swift`
and `tests/KeyboardAudioOwnerTests.swift` together with `swiftc`. The deterministic
checks exercise native recording control, segments recognized while recording
continues past 55 seconds, one core admission and one corrected transcript for the
whole dictation, a stalled recognizer failing visibly, the self-finish before
session expiry, cancellation before acknowledgement, single-use delivery, 60-second
recognition failure recovery, monotonic session expiry, stale ownership, interruption
and missing-host heartbeat. They use controlled audio/core callbacks and establish
neither actual microphone capture nor iOS background scheduling.

`tests/DictationSegmenterTests.swift`, compiled with `DictationSegmenter.swift`,
checks the segment rule itself: the quiet-window split in the last 5 seconds (in
the gap, ties to the latest, unchanged carry-over), the half-second pause close
only after 15 seconds, the 1% threshold, the tail, and that odd-sized capture
chunks lose no samples. The same segmenter drives in-app recording, which emits
`recordingSegment` (`{ audioBase64, index }`) per closed segment, returns only
the tail and the emitted segment count from `stopRecording()`, and emits `recordingLimit` at the one-hour core cap.

Physical qualification must activate the microphone from the host with a verified
local model, return to another app, Record/Finish/insert twice (one dictation
longer than a minute), cancel during
recognition, switch apps, interrupt audio, lock the screen, wait five minutes,
and reopen after terminating the host. Repeat with retained history off and
Full Access revoked. No simulator fixture may bypass model eligibility or the
existing macOS microphone-prompt refusal. App Store approval is unverified.

Current candidate on dictator: the normally signed Release simulator app and
embedded keyboard build successfully (iOS 16.4 deployment-floor override for
third-party Pods). The reused iPhone 16 Pro Max / iOS 26.5 simulator renders
**Turn on keyboard microphone for 5 minutes**, the idle-audio explanation and
preserved iCloud/Computer keyboard sections. It reports **This device does not
meet the model requirements**, so activation is disabled. Actual background
capture, live local recognition and new in-place insertion remain blocked here;
no model eligibility or permission bypass was used. This is not physical acceptance.
Screenshot: `/Users/dictator/Projects/artifacts/ios-dictation-keyboard-20261115/background-session-model-blocked.png`.

### Recognition timeout across the bridge

Run `node mobile/modules/nessie-dictation/tests/keyboard-timeout-integration.mjs`
on dictator. It compiles the native owner harness, captures its real emitted
cancellation events and replays the timed-out request through the production
JavaScript listener. The check requires cancellation without successful delivery,
continued decoder exclusion, and recovery after the native call returns.

Native timeout ends the microphone session and sends a request-scoped
`keyboardAudioCancelled` event. JavaScript also has its own 60-second deadline.
All mobile entry points share decoder admission. A cancelled call cannot save
history; a timed-out call marks the model temporarily unavailable and is never
reused concurrently. When it eventually settles, the engine is destroyed and
reloaded before new admission. If the native decoder never returns, iOS provides
no safe in-process thread termination; the host explicitly says to close and
reopen Nessie. It does not advertise a working retry against a stuck decoder.
