# Dictation: Notes, Dictionary and model catalogue handover

The desktop dictation window now has finished screens for Notes, Dictionary and
a model catalogue with per-language grades. Only the interface exists. Each
screen stays hidden until the native side lists it in `settings.features`, so
no build shows a page that cannot work. This document is the list of native
work that turns each one on. The base design is
[native dictation](2026-11-13-native-dictation-extension.md).

## What a person sees today

Without any native change the window shows Dictation and Settings only. Those
two were reworked in the same change and need nothing further:

- A status pill, the shortcut as keys the platform prints (`⌃ ⇧ D` on Mac,
  `Ctrl Shift D` on Windows), a recording view with a clock and a 55-second
  line, and one press to turn dictation back on.
- Settings records the shortcut from the keys pressed and saves it at once.
  Shift alone is refused, because it would take over ordinary typing.
- The download shows megabytes done and the total; history is hidden until the
  model is ready; the access key can be shown, hidden and copied.

## Bridge contract

Every call is `invoke('dictation_local', { action, payload })`. `payload` is
new: add `payload: Option<serde_json::Value>` to the command in
`native/dictation/desktop/mod.rs`. Errors are short codes, as today.

| Action | Payload | Returns |
| --- | --- | --- |
| `settings` (existing) | none | adds `features: string[]`, `languages: string[]`, `note: { seconds, text } \| null`, `noteProcessing: bool` |
| `notes` | `{ query }` | `[{ id, createdAt, title, durationSeconds, preview }]`, newest first |
| `note` | `{ id }` | `{ id, createdAt, title, durationSeconds, text }` |
| `noteStart`, `noteStop`, `noteDiscard` | none | `{}` |
| `noteSave` | `{ id, title }` | `{}` |
| `noteRemove` | `{ id }` | `{}` |
| `dictionary` | none | `[{ id, word, heardAs: string[] }]` |
| `dictionarySave` | `{ id \| null, word, heardAs }` | `{}`; `duplicate` when the word exists |
| `dictionaryRemove` | `{ id }` | `{}` |
| `models` | none | `[{ id, grades, speed, totalBytes, downloadedBytes, minimumMemoryBytes, phase, active, recommended }]` |
| `modelDownload`, `modelUse`, `modelRemove` | `{ id }` | `{}` |
| `languages` | `{ languages: string[] }` | `{}` |

`features` holds any of `notes`, `dictionary`, `models`. `note.text` is the
last 600 characters of the live transcript, not the whole note. `preview` is
the first 200 characters. `grades` maps a language code to a US school grade
(`A+` to `F`). `speed` is `fast`, `medium` or `slow`. `phase` uses the existing
values: `missing`, `downloading`, `checking`, `ready`, `error`, `unsupported`.
New error codes: `duplicate`, and `note_active` when dictation is started while
a note records. The recording bar may call `noteStop`; add it to the bar's
allowed actions.

The interface reads a list only for the page on screen, and reads a note's full
text only when it is opened.

## Notes

One speech model is enough for a plain transcript of what the microphone hears.

1. Keep capturing microphone audio in memory. Cut a segment at a pause between
   15 and 30 seconds, or at 30 seconds, using signal level. No second model.
2. Transcribe each segment on a worker thread and append it to the note's row.
   Audio never reaches disk, as with dictation.
3. Store `notes(id, created_at, title, duration_seconds, text)` in the core
   SQLite database. Search matches title and text.
4. One microphone owner at a time: `record` during a note returns
   `note_active`; `noteStart` during a dictation returns `busy`.
5. Show the recording bar for a note and decide a maximum length (three hours
   is a reasonable start) with an automatic stop.

Not possible with the speech model alone: summaries and action items (a
language model), speaker names (a diarization model), and automatic start from
a calendar. Hearing the other side of a call needs system-audio capture
(WASAPI loopback, ScreenCaptureKit), which is operating-system work, not a
model. The Notes screen promises none of these.

## Dictionary

1. Store `dictionary(id, word UNIQUE COLLATE NOCASE, heard_as)` in the core.
2. After every transcription, replace each `heardAs` spelling, and the word
   itself in any letter case, with `word` exactly as typed. Match whole words,
   case-insensitively, longest entry first. Apply it in `Dictation::transcribe`
   so dictation, notes and the loopback API agree.
3. Optional: bias recognition toward the words. sherpa-onnx documents hotwords
   for transducer models only with `modified_beam_search`; the engine uses
   `greedy_search`, and the documentation does not name Parakeet. Measure
   before relying on it. Step 2 works without it.

## Model catalogue and grades

T3 Code was checked at commit `a9e709f15f` (7 November 2026) as the reference:

- Its catalogue is a generated file, `apps/server/src/speech/catalog.json`,
  built from the npm package `@handy-computer/models` (0.2.3) by a sync script
  that drops non-commercial licences and requires a pinned revision and a
  SHA-256 for every entry. It has 59 models.
- Each entry carries `benchmark.accuracy` per language as a grade and an error
  percentage, and `secondsPer30s`. These are the grades the interface shows.
- Weights come from
  `https://huggingface.co/handy-computer/<repo>/resolve/<revision>/<file>.gguf`.
  Size and SHA-256 are verified, and downloads resume with Range requests.
- The computer runs them with `transcribe-cpp` (0.4.1) in a child process.
  Phones do not download models; they use Apple and Google speech recognition.

Nessie today loads one ONNX model through the sherpa-onnx crate (2.0.1) from
`downloads.nessie.works`, pinned in `native/dictation/model.json`.

Decide the runtime first; the catalogue follows from it. Checked on 15 November
2026 against the projects' own pages:

| | transcribe.cpp 0.4.2 | sherpa-onnx (in use, 2.0.1) |
| --- | --- | --- |
| Callable from the core | C API in one header; official Rust and Swift bindings | C, Rust, Swift and Kotlin APIs |
| Desktop | Prebuilt for macOS, Windows and Linux; Metal, Vulkan and CUDA | Runs today, on the processor only as configured |
| Phones | iOS and Android are not stated; no Kotlin binding | Documented for both, and what the phone apps use |
| Models | 16+ families, the whole graded catalogue | Parakeet, Whisper, Moonshine, SenseVoice and others, no grades |
| Catalogue | `@handy-computer/models` ships grades and a recommendation method | Build and measure our own |
| Custom words | Not stated | Hotwords for transducer models |
| Age | First releases in 2026, before 1.0 | Established |

Recommendation: use the Handy catalogue and transcribe.cpp on desktop, where a
choice of models matters, and keep sherpa-onnx on phones until transcribe.cpp
documents Android. Before committing, load the current English model through
the Rust binding on Windows and Mac and compare speed and text with today's
engine. A switch means existing installs download the model again in its other
file format. Staying on sherpa-onnx everywhere is the fallback: a shorter list,
with grades we measure ourselves or label approximate.

Either way: generate the catalogue at build time into a pinned file, keep the
licence filter, mirror only weights whose licence allows redistribution, and
keep SHA-256 verification. Never write a grade by hand.

`languages` saves the person's choice and already orders the grades. Choosing
the best model for those languages is not built: set `recommended` from the
grades (for example the smallest model with at least a B in every chosen
language) and decide whether first-run setup downloads it.

## Native polish the interface is waiting for

1. Suspend the global shortcut while the shortcut field is recording. Today,
   pressing the current shortcut there starts a dictation.
2. Make the recording bar a transparent window so it can be a rounded pill.
3. Report a live input level. The bar deliberately shows no invented waveform.
4. Add an action that opens the system microphone settings from the error.
5. Emit `dictation-updated` on every state change so polling can go.

## Not done in this pass

- The phone screen (`mobile/src/components/NativeDictation.tsx`) still uses
  unstyled system controls. Restyling it needs device builds to verify.
- Voice and audio in the admin still types the shortcut into a text field.
- No user documentation for Notes, Dictionary or the catalogue: nobody can
  reach them yet. Write it in the change that turns each one on.

## Verification

`node --test native/dictation/ui/tests/surface.test.mjs` covers the bridge
logic, including the hidden-until-offered rule. `native/dictation/ui/tests/browser.mjs`
drives every screen in headless Chromium at three widths, both themes and in
German, against a controlled bridge. Grades in that fixture are illustrative.
