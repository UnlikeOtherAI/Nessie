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

The app records only in the foreground, for at most 55 seconds. Backgrounding,
audio interruption and input-route changes cancel capture; no automatic resume
occurs. Native interruption events clear the recording indicator immediately. Denied permission offers Open Settings and retry. A model must already
be ready and enabled. A failed or cancelled recording cannot publish a late
result. Silence produces no insertable text. Start and Stop callbacks are
serialized against repeated taps. The same local recognizer serves both apps.
The shared mobile `DictationRecognition` adapter invalidates pending admission
and the admitted core token when the iOS screen closes or backgrounds. A late
recognizer response then cannot complete into history or reach the keyboard.
This suppresses completion; it does not claim to stop the engine's CPU work.
The focused capture gate also exercises recognition cancellation before/after
admission, serialization, engine failure and recovery.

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
corrupt data is removed on the next read; iOS does not guarantee a background
timer will physically erase an expired file while both processes are stopped.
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
The foreground-only flow deliberately does not claim Wispr's background session,
Dynamic Island or in-place recording behavior. No physical acceptance follows
from simulator compilation or controlled transcript injection.

Checked 15 November 2026:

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

## Simulator evidence, 15 November 2026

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
