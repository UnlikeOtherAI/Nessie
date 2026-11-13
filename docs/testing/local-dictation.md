# Local English dictation

The shared composer microphone and **Admin → AI Models → Voice and audio → Local English
dictation** control one model on the current native installation. The audio tab
uses `/admin/models?tab=audio` and is independent of organisation/team policy;
the popup opens it directly. Reload preserves the tab, and switching tabs does
not stop the native download. Browsers explain that setup needs the native app. These
settings are device-local, not organisation policy or a second identity store.
The same settings component is used inside the first-use dialog.

The model is NVIDIA Parakeet Unified English 0.6B, quantized for sherpa-onnx's
non-streaming NeMo transducer. User-facing copy calls it **Local English
dictation**. `native/dictation/model.json` pins the conversion revision,
file sizes and SHA-256 hashes. The model's 663,043,117 bytes contain weights
and tokens, never executable code. The download also includes NVIDIA's licence
and a `Notice.txt` attribution. See the [original model card](https://huggingface.co/nvidia/parakeet-unified-en-0.6b)
and [conversion instructions](https://k2-fsa.github.io/sherpa/onnx/pretrained_models/offline-transducer/nemo-transducer-models.html).
The upstream model uses the NVIDIA Open Model License; sherpa-onnx is Apache-2.0.

Nessie's `nessie-downloads` Cloudflare R2 bucket serves all six pinned files at
`https://downloads.nessie.works/models/local-english-v1/8c3a10fb13408c7a7054f6898958bf1c64a8d6c7/`.
That immutable folder also has `manifest.json` and `SHA256SUMS`. The mirror
preserves the conversion's original bytes and hashes. Both native implementations
read the same bundled manifest; neither relies on Hugging Face for downloads.
Publication verifies every public file's complete SHA-256 and size before
changing the bundled URLs. Future changes use a new versioned folder, never
overwrite this one. Large files use multipart S3 upload with short-lived
credentials restricted to this prefix, derived from the existing downloads
publisher; credentials never enter the app or repository.

## Ownership and eligibility

Desktop Rust owns downloads, verification, recognition and the optional local
HTTP listener. Mobile's native application owns the download manager and a
native sherpa-onnx recognizer through React Native. The hosted WebView supplies
only finite actions and bounded 16 kHz mono PCM, never paths, download URLs or
listener addresses. Trusted-origin checks precede native dispatch.

The admin image explicitly includes the shared TypeScript contract. CI and
desktop edge releases include `native/dictation/` in their build inputs;
Turbo includes the contract in admin and mobile cache keys. Mobile pins the
sherpa filesystem peer to 2.37.0 for React Native 0.83 code generation.

Only 64-bit ARM/x86 devices reporting at least 8 GiB physical RAM are eligible.
Installation also requires 2 GiB free disk space. These are conservative
admission limits, not a claim that every qualifying device has passed a speed
benchmark. Installed files are verified again before loading. A failed load
is an error, never a ready model. Missing hardware information fails closed.

Closing the popup or navigating to another page does not cancel a download.
Returning queries native state. Completed verified files survive an app restart;
a partial file is replaced on retry. An app that quits is not claimed to keep
downloading. Download completion does not start the microphone automatically.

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
