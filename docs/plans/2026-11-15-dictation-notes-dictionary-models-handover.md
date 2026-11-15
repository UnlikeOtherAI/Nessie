# Dictation implementation handover

The former UI-only handover is implemented in the integration branch. This
file records the ownership boundaries and remaining release gates; it is not
an acceptance report. [Implementation and verification](../testing/dictation-library.md)
is the maintained technical reference.

## One system

The C++/SQLite core owns dictation sessions, cancellation, settings, history,
notes, dictionary corrections and model selection. Desktop and mobile adapters
supply platform audio capture and speech engines. All clients use the same
catalogue at `https://downloads.nessie.works/models/catalog/v1.json`, with an
offline snapshot in `native/dictation/catalog.json`.

A catalogue entry identifies one logical model and its qualified engine
variants. Desktop uses transcribe.cpp 0.4.2 with GGUF files. Phones use the
qualified English sherpa-onnx variant. Conversion formats are different files;
adding a desktop model does not qualify it for a phone. Downloads verify sizes
and SHA-256 hashes, and no Hugging Face key is needed.

The Cloudflare publisher refreshes the maintained Handy catalogue every six
hours. The maintenance policy, deployment command and failure behavior are in
[the catalogue guide](../testing/dictation-library.md#catalogue-refresh-policy).
Do not reintroduce platform-owned catalogues or hand-written grades.

## Surfaces and native behavior

- **Dictation** owns history, search, copy and recording. **Voice and audio →
  Open dictation and history** opens the same native window. The standalone
  desktop app uses the same controller and UI.
- **Notes** records microphone-only transcripts in bounded segments, for up to
  three hours. Stop flushes the final segment; discard waits for recognition
  before deleting the note. Audio stays in memory. No summaries, speaker names
  or system-audio capture are promised.
- **Dictionary** stores canonical words and aliases. One shared completion
  operation applies whole-word corrections to dictation, notes and API output.
- **Settings → Models** selects languages, shows measured grades, downloads,
  selects and removes models. A dash means no measured grade. Recommendations
  use the smallest eligible model with at least B in every selected language.
- Shortcut capture suspends the global binding while recording keys. Native
  events update both windows; the native observer owns recording expiry even
  when the history window is closed. The recording bar receives real input
  levels, and microphone errors have a system-settings doorway.
- The phone screen and phone-to-computer keyboard reuse native color and button
  primitives. The admin opens native shortcut settings instead of maintaining
  a second shortcut editor.

The finite `dictation_local` bridge takes `{ action, payload }`. Library CRUD
and model operations are implemented in `native/dictation/desktop`, backed by
`native/dictation/core`. Native `settings.features` advertises the three desktop
capabilities. Models and library text never come from a hosted page's paths or
URLs. The bar permits Stop/Cancel and note Stop only.

## Apple history

The shared Objective-C++ adapter synchronizes retained dictations through
`iCloud.com.unlikeotherai.dictation`. Immutable record IDs and permanent deletion
markers prevent replay from restoring cleared text. Notes, dictionary entries,
model files and audio stay local. Account changes suspend sync; only the
original Apple account may continue syncing that local history store.

Every host app requires an Apple provisioning profile containing the shared
container. Entitlements alone do not prove provisioning or two-device sync.
The iOS keyboard reads its expiring local delivery envelope and never accesses
history or iCloud itself.

## Qualification before release

Run the focused core, catalogue, Rust and UI checks documented in the technical
reference. Then exercise the actual Mac and Windows windows, mobile host and
keyboard extension, including cancellation and failure recovery. Keep fixture,
simulator, installed-device and public-download evidence distinct.

Outstanding device gates include physical microphone/shortcut delivery,
provisioned two-device iCloud replay and deletion, and Android HID enumeration
and typing on a computer. The iOS keyboard branch and its five-minute,
user-activated background microphone session are integrated. The simulator
cannot qualify that session because its model eligibility check fails; physical
capture, recognition and insertion remain unverified. Complete the requested
independent Sol review before the final PR. The product guide covers
Notes, Dictionary, Models and history in every supported website language.
