# Phone as a computer keyboard

## Scope and feasibility

The home is **Nessie Dictation → Computer keyboard**, reachable from both the
standalone `native/dictation-mobile` entry and the existing native dictation
screen. Android emits Bluetooth Classic HID keyboard reports through public
`BluetoothHidDevice`, not clipboard writes, accessibility injection, a web page,
or a receiver process on the computer. Dictation uses the existing on-device
microphone and `localDictation` runtime; it fills an editable preview, never
sends automatically. No server or account is involved.

Primary sources checked 15 November 2026:

- [Android BluetoothHidDevice](https://developer.android.com/reference/android/bluetooth/BluetoothHidDevice):
  API 28+, a single registered application, foreground-only registration,
  callback-confirmed registration, unnumbered reports use report ID zero.
- [Android Bluetooth permissions](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions):
  Android 12+ requires runtime CONNECT and ADVERTISE grants. No scan or location
  permission is needed: the computer discovers the phone through the system's
  discoverability prompt, and the app lists OS-bonded devices.
- [Microsoft HID transports](https://learn.microsoft.com/en-us/windows-hardware/drivers/hid/hid-transports):
  Windows includes `Hidbth.sys` for Bluetooth HID. No custom driver is required.
- [Apple Bluetooth HID host support](https://developer.apple.com/library/archive/documentation/DeviceDrivers/Conceptual/Bluetooth/BT_Bluetooth_On_MOSX/BT_Bluetooth_On_MOSX.html)
  and [hidutil device enumeration](https://developer.apple.com/documentation/corehid/discoveringhiddevicesfromterminal)
  describe the Mac's HID host and inspection interfaces.
- [Apple AccessorySetupKit](https://developer.apple.com/documentation/accessorysetupkit/asaccessorysession)
  supports discovering/connecting HID accessories (iOS 18.4+), not advertising
  the iPhone as a keyboard. [External Accessory QA1657](https://developer.apple.com/library/archive/qa/qa1657/_index.html)
  describes MFi accessory communication; Core Bluetooth handles custom BLE
  accessories. Neither establishes an iPhone keyboard-peripheral API.

**iPhone decision:** No documented public keyboard-peripheral path has been
qualified, so an iPhone is not a Bluetooth keyboard. It uses the same screen over
the local network instead: it dictates on the device and a paired computer types
the text (see [iPhone over the local network](#iphone-over-the-local-network)).
The receiver is the Mac/Windows dictation app or Nessie desktop. A USB-HID
bridge (an authenticated BLE connection to a microcontroller enumerating as a
USB keyboard) remains uninvestigated hardware; none is implemented or claimed.

## Input contract

- Eight-byte unnumbered boot-compatible keyboard reports: modifier bitmap,
  reserved byte and six key slots; one key at a time. The descriptor includes
  the host LED output report. Boot/report protocol switches cancel any send.
- Only standard **US ANSI**, Caps Lock off and no IME/dead-key layout. A per-
  connection confirmation is required. An observed Caps Lock LED prevents or
  cancels text. The protocol cannot independently prove the host's input source;
  when no LED report has arrived, the user's Caps Lock confirmation is required.
- Printable ASCII only, 1–2,000 characters per send; no Unicode normalization
  or loss. A longer draft is sent as consecutive pieces of at most 2,000
  characters. Validate the entire transcript before sending the first piece. Reject CR/LF, Tab, accents,
  emoji and other unsupported characters. Separate Enter/Tab/Backspace/Escape
  and arrow buttons intentionally send control keys. Shift is generated only
  for the characters that require it; no latched Ctrl/Alt/GUI shortcuts.
- An initial key-up and key-up after every key-down, paced at 20 ms per report.
  Cancellation invalidates scheduled work and sends key-up. A rejected report
  aborts; a rejected release severs the HID connection. Radio loss cannot
  deliver a release packet; the host must clear state when the device vanishes.
  This physical behavior must be tested, not inferred from unit tests.
- OS pairing creates the bond. The person separately chooses a destination.
  Unselected incoming connections are rejected; reconnect does not resume text.
  Disconnection/background/closure clears the destination and pending sends.
- A report accepted by Android is not proof of text inserted in a target app.
  The UI tells the person to inspect the computer before retrying a partial
  send. It cannot identify the focused field or undo already delivered keys.

## Focused checks

The `mobile/modules/nessie-phone-keyboard/test` Gradle project uses the actual
production descriptor, report pump and Android transport. Its separate
`works.nessie.keyboardprobe` APK is a physical transport fixture, not the
shipping Expo app and not a substitute for the dictation journey. Never replace
an installed Nessie package to run it. Use Gradle 8.14.3, JDK 17+, Android SDK 36:

```
gradle -p mobile/modules/nessie-phone-keyboard/test :device:testDebugUnitTest :device:assembleDebug :device:lintDebug
```

Run portable builds on Maxis C: after checking load. Kotlin unit tests cover all
printable keys, modifiers, unsupported input, length bounds, repeated keys,
key-up, cancellation mid-press, late scheduled work, overlapping requests and
failed key release. Also typecheck the standalone mobile entry and run the
repository translation gate. The test build deliberately excludes the Expo
module; a shipping native build is still needed to qualify Expo autolinking and
its bridge lifecycle.

Physical acceptance checklist, for **both** Windows and Mac:

1. Record phone model, OS/API, app revision and computer OS. Start from the real
   app's dictation doorway. Try denied Nearby devices permission and Bluetooth
   off, then recover. Profile registration must be observed, not assumed from
   API level or hardware marketing.
2. Use system discoverability and pairing dialogs. Select the approved computer
   explicitly. Check Windows Device Manager/HID keyboard device and macOS
   `hidutil list` (Bluetooth, Keyboard usage 1/6), not just a paired-device row.
3. Focus a blank Notepad/TextEdit document. Set standard US input, Caps off.
   Type letters, repeated keys, shifted punctuation, backslash and digits.
   Inspect exact text. Check Enter, Tab, Backspace and arrows separately.
4. Record English through the on-device model, stop, edit the preview and send.
   Reject a mixed ASCII/Unicode draft without any prefix reaching the target.
5. Cancel mid-uppercase send, background the phone, disconnect Bluetooth and
   switch destination. Check no repeating/stuck key or modifier, no stale replay,
   and no typing into an unselected host. Reconnect explicitly and test again.
6. Turn Caps Lock on while sending, reject and recover. Try a non-US layout and
   verify the UI's prerequisite rather than claiming automatic detection.

## iPhone over the local network

One screen, two transports. `PhoneKeyboard.tsx` owns the keyboard-style shell:
title and Back, the transport's connection panel, then a key deck with a text
field and **Type on computer**, Enter/Backspace/Tab/Esc key caps (Android adds
arrows) and one large hold-or-tap dictation key (`DictationKey` in
`DictationSurface.tsx`). Hold to talk and release to finish, or tap to start and
tap again. A dictation runs until it is finished (up to an hour, which finishes
it as if released), with the elapsed time under the key. Each segment the
recorder closes (at a half-second pause after 15 s, or at the quietest moment
of the last 5 s once 30 s pass) is
recognized while the person keeps talking and shown in the preview; finishing
replaces the preview with the one dictionary-corrected transcript the core
completes, which is also the single history row. Nothing is typed while
recording: live per-segment typing would put uncorrected text on the computer
that Cancel could not take back. Text is typed in pieces of at most 2,000
characters, broken after spaces, so a long dictation fits each transport's
per-send limit; the whole draft is validated before the first piece is sent.
`useBluetoothKeyboard` (`PhoneKeyboardBluetooth.tsx`, Android) keeps
the HID rules above and fills a preview; `useLanKeyboard` (`PhoneKeyboardLan.tsx`,
iOS) types the finished transcript straight away with `/v1/type`, keeping it in
the field only when typing failed. The doorway is unchanged: **Nessie Dictation →
Computer keyboard** in both apps. A `nessie-dictation://pair?…` link (the QR
scanned with the Camera app opens the standalone app) opens the screen and asks
before pairing with the named address.

Contract v1, shared with the receiver and not changed here:

- mDNS `_nessie-dictation._tcp`, TXT `v=1`, `id=<machine id>`, `name=<computer name>`.
- QR `nessie-dictation://pair?v=1&host=<ip>&port=<port>&id=<id>&fp=<sha256 hex>&code=<secret>`.
  `parsePairingLink` (`mobile/src/lib/computer-link.ts`) refuses anything else:
  another scheme or path, `v` other than 1, missing or repeated fields, a bad
  host or port, a fingerprint that is not 64 hex digits (colons allowed).
- Manual fallback: the phone browses mDNS, the person picks the computer, the
  phone reads the certificate the computer presents and shows its first 16 hex
  digits as `ABCD EF01 2345 6789`; the person compares that with the computer's
  short fingerprint, then types the 6-digit code. **The receiver must show the
  same first-16-digit grouping**; this is the one display detail the phone assumes.
- HTTPS with a self-signed certificate. `PinnedTrust` hashes the leaf certificate
  (DER, SHA-256) and accepts only the paired fingerprint; any other certificate
  cancels the request before a body is sent. The manual probe accepts nothing:
  it only records the presented fingerprint.
- `POST /v1/pair {code, deviceName}` → `{deviceToken, id, name}`; the returned id
  must equal the QR or mDNS id. `GET /v1/hello` (Bearer) → `{id, name, v:1}`.
  `POST /v1/type {text}` and `POST /v1/key {key}` (`enter|backspace|tab|escape`)
  → 204. A 401 forgets the pairing and the screen asks to pair again.
- `{id, name, fingerprint, deviceToken}` plus the last host and port are one
  Keychain item (`works.nessie.computer-link`, this device only, after first
  unlock). The token never crosses into JavaScript. Connect browses for the
  same `id` for three seconds, then falls back to the last host; the address is
  only a hint, because every request is pinned. A network failure while typing
  does not retry the text (it may have arrived); the screen reconnects and the
  person retries.

Native code: `mobile/modules/nessie-phone-keyboard/ios` (`NessieComputerLink`):
`ComputerBrowser` (`NWBrowser` Bonjour browse with TXT, resolved to IPv4 through
`NWConnection`), `PinnedClient`, `ComputerLinkStore` and the `ComputerLink`
actor. Bridge results are status strings (`ok`, `unpaired`, `unreachable`,
`untrusted`, `denied`, `code`, `mismatch`, `rejected`), never thrown errors.
`with-computer-keyboard.js` adds `_nessie-dictation._tcp` to `NSBonjourServices`,
local networking to ATS and English usage strings for the standalone app; the
Nessie app localises `NSLocalNetworkUsageDescription` and
`NSCameraUsageDescription` in `mobile/locales`. QR scanning uses `expo-camera`
55.0.23 (`CameraView` barcode scanning, QR only).

Focused checks: `tsx --test src/lib/computer-link.test.ts` in `mobile`, mobile
typecheck and ESLint, `node scripts/lint-translations.mjs`, an iOS simulator
build of the standalone app and a contract stub on the Mac (below). Physical
acceptance, for both a Windows and a Mac receiver: pair by QR and by code, type
dictated text and each key into Notepad/TextEdit, change the computer's IP and
reconnect, remove the phone on the computer (expect the pair-again message),
deny local network access and recover, and present a different certificate on
the same address (expect nothing sent).

### iPhone LAN verification, 15 November 2026

Branch `t3/dictation-iphone-kvm`. Edits and Apple builds on **dictator**;
mobile typecheck, ESLint and the 252 mobile unit tests (including
`computer-link.test.ts`), plus the standalone `@nessie/dictation-mobile`
typecheck, passed on Maxis C: (`pnpm install --frozen-lockfile`, then Turbo).

- The standalone Release app (`native/dictation-mobile`, prebuild then
  `xcodebuild` with `IPHONEOS_DEPLOYMENT_TARGET=16.4`) built for the reused
  Fermentea iPhone 16 Pro Max / iOS 26.5 simulator, with no Swift warnings in
  `NessieComputerLink`. That app now follows the system appearance
  (`userInterfaceStyle: 'automatic'`), so the dictation screens render dark.
- Contract stub on the Mac: Node HTTPS with a fresh self-signed certificate and
  `dns-sd -R` advertising `_nessie-dictation._tcp` with the v1 TXT record.
  No tap automation was available, so a temporary, uncommitted harness opened
  the screen and pressed the controls in code. Observed against the stub: QR-link
  pairing (`POST /v1/pair` with the one-time secret, pinned to the certificate),
  `/v1/type` and `/v1/key enter`; reconnect from the Keychain pairing found by
  mDNS (`GET /v1/hello`); after the stub dropped every device, the 401 showed
  "The computer removed this phone"; manual pairing listed **Stub Mac** from
  Bonjour, showed `43C2 7DF3 C7B2 73B5` (the stub's real first 16 digits),
  sent no HTTP request during the fingerprint probe, and paired with the
  6-digit code.
- Not verified: real taps, hold-to-talk, recognition (the simulator reports
  the model requirements are not met), camera QR scanning, local-network
  permission prompts and denial, an IP change, a different certificate on the
  same address, a physical iPhone, the real Mac/Windows receiver and the main
  Nessie app build. Android was typechecked and linted only after the shared
  screen refactor; it was not rebuilt or run.

## Integration boundaries

New native code is isolated in `mobile/modules/nessie-phone-keyboard` (Android
HID and iOS LAN), discovered by the existing Expo nativeModulesDir. New RN UI/copy
is in `PhoneKeyboard.tsx`, its two transport hooks, `ComputerPairing.tsx` and
`phone-keyboard-strings.json`. The only shared UI edit imports/renders its
doorway in `NativeDictation.tsx`. No changes to shared core, dictionary, history,
iCloud, model catalog or iOS extension. The UI consumes existing public
`dictationMicrophone`, `DictationCapture` and `localDictation` contracts.

## 15 November 2026 verification

Implementation branch: `t3/phone-hid-keyboard`, based on `872317b154`. Edits were made on
**dictator** in the T3-supplied worktree. Maxis was checked before work (12% CPU,
approximately 33 GiB free RAM); all Gradle work and mobile TypeScript/ESLint
checks ran on its C: SSD, in the task's isolated verification directory.

- Passed: six Kotlin report/pump tests, real Android transport compilation,
  separate test APK assembly and transport lint. The fixture has expected
  test-UI/dependency-version warnings; it is not a shipping app.
- Passed: standalone `native/dictation-mobile` entry TypeScript check and focused
  mobile ESLint with zero warnings; translation gate, five translation-gate
  tests, release-note validation, Markdown structure and whitespace checks.
  Copy includes all seven app locales and all 41 website locales.
- Passed: Expo autolinking sees `nessie-phone-keyboard`; the actual module's
  `compileDebugKotlin` and `lintDebug` run through the generated standalone app.
  This bounded check excludes `:expo-modules-core:buildCMakeDebug[arm64-v8a]`.
  The unexcluded dependency build failed in Windows CMake/Ninja (`build.ninja`
  still dirty after 100 tries, with long object paths). This is **not** a full
  native app build or installed Expo bridge/lifecycle proof.
- Physical discovery: DOOGEE T30S, Android 14/API 34, attached to dictator. The
  OS Bluetooth dump lists `HidDeviceService`; Bluetooth was off (`BLE_ON`, not
  a connected HID profile). `MemTotal` is 5,888,996 KiB, below the existing
  model's 8 GiB eligibility threshold. The temporary `works.nessie.keyboardprobe`
  installed successfully, but the PIN lock screen prevented use, permission
  approval and pairing. It was uninstalled; no Nessie install was replaced.
- Not verified: HID registration on that device, Windows/Mac HID enumeration,
  real target-app text, radio-loss key clearing, installed dictation UI/audio,
  or visual rendering of the guide. No target computer received test input.
  Connected iPhones were unavailable; no external USB-HID bridge was attached
  or qualified. A supported unlocked Android device with sufficient RAM and
  physical Windows/Mac acceptance are still required.

### Discoverability lifecycle

The native module marks only its own system discoverability activity as a bounded
transition before launching it for a result. HID registration survives
backgrounding from that prompt until the computer's bond settles (bonded, or
bonding failed) or the 120-second discoverable window ends; at that point a keyboard still in use in the
foreground stays connected; an app still in the background two seconds later
lets it go. Returning to the app
does not end it, because Android shows its own pairing-confirmation screen after
the prompt; declining discoverability ends it at once. Afterwards an ordinary
departure disconnects. Send still requires a focused host activity. The pure
transition tests cover the prompt pause, finishing, ordinary departure,
abandonment and stale deadline callbacks. This is not physical pairing acceptance.
