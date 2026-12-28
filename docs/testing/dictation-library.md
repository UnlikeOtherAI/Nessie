# Dictation library and Apple history

The desktop dictation window owns Notes and Dictionary. Its Settings → Models
page owns model selection and languages. Voice and audio opens this same window;
the standalone app uses the same controller. These screens are now connected to
the native core, not fixture-only features.

## Notes and Dictionary

Notes capture the microphone continuously in memory, cut after 15 seconds at
half a second of low signal or at 30 seconds, and transcribe on a worker thread.
The bounded queue holds two segments; overflow ends recording with an error
rather than silently dropping words. Recording stops after three hours. A stop
flushes the final segment. Discard waits for the worker before deleting the row.
Completed segments survive a crash. Notes are plain microphone transcripts, not
summaries, speaker labels or system-audio recordings. Notes stay local.

The shared SQLite core stores notes and dictionary entries. Corrections match
whole words, longest first, with ASCII case folding for the English dictionary.
Non-ASCII bytes are never treated as word boundaries. Canonical spelling and
aliases use one non-recursive pass; corrected text is returned and retained by
the same completion operation. Desktop dictation, notes, mobile dictation and
the local HTTP API share the correction path. Dictionary entries stay local.
The Android keyboard completes through the same core session, so its in-place
dictations are corrected and retained exactly like the app's.

## Desktop models

Desktop now uses `transcribe-cpp` 0.6.0, with Metal on Apple hardware (adding
`cohere_v2` support for Cohere Transcribe 2 and Cohere Transcribe 2 Nano); phone
recognition remains sherpa-onnx; on Android the app and keyboard share one
native engine. The common catalogue comes from
`@handy-computer/models`, enriched with the qualified mobile variant. Each
desktop variant records its upstream `minEngine` as `engineVersion` so older
`0.4.2` clients safely skip models requiring `0.6.0`. Both apps
read `https://downloads.nessie.works/models/catalog/v1.json`. Generate the
bundled offline copy with
`node scripts/sync-dictation-catalog.mjs <upstream-catalog.json>`.
The output records the upstream source and benchmark hardware. Grades and
speed come from that dataset, not measurements on the person's computer.
Unknown measurements display a dash. Recommendations choose the smallest
eligible model measured at B or better in all selected languages.

Only explicitly permitted licences are included; unknown and non-commercial
licences and the separately licensed Moonshine language variants are excluded.
Desktop weights use content-addressed URLs on downloads.nessie.works. The
read-only Cloudflare Worker streams the corresponding public, revision-pinned
Hugging Face artifact; mobile weights remain in the existing R2 mirror. Each file is
size/SHA-256 verified before use. An interrupted file resumes only on an exact
Content-Range response; a full response replaces the partial. RAM eligibility
is a conservative estimate: at least 8 GiB and four times the file size. It is
not measured qualification for every model. A failed load remains an error.

Existing desktop ONNX files are preserved but no longer loaded. The person
must download the GGUF model once. Existing history, settings and the SQLite
location are retained; phones keep their current model. Model selection and
removal cannot run during desktop microphone capture or note recording.

## iCloud

Both iOS hosts and both Tauri Mac app variants use the private container
`iCloud.com.unlikeotherai.dictation`, through the shared Objective-C++ adapter
in `native/dictation/apple`. The iOS keyboard reads only its expiring local delivery envelope, not SQLite
or iCloud. The host stores retained history through the shared core.

Apple owns transport and account identity. SQLite assigns each transcript a
random global ID. Immutable transcript files and separate permanent deletion
markers make replays idempotent and deletion win regardless of arrival order.
Clearing history removes local text and publishes deletion markers; the adapter
removes obsolete cloud transcript files. The history screen currently shows
the newest 200 entries. Older retained entries remain in storage until cleared.
Microphone audio, model files, notes and the dictionary never enter iCloud.
Turning retention off stops saving new dictations on that device, including
ones arriving from other devices; deletions from other devices still apply. One
unreadable or foreign iCloud record is skipped and retried, never a stop to sync.

Apple’s opaque account token is archived and bound atomically to the local
history store. The adapter compares unarchived tokens with `isEqual:`, as
[Apple documents](https://developer.apple.com/documentation/foundation/filemanager/ubiquityidentitytoken); archive bytes are not an account identifier.
Changing accounts suspends sync and asks the person to sign back in to the
original account; it does not move their history into the new account. Signed
out, unavailable-container and retry states are visible. Local dictation keeps
working without iCloud. File coordination and NSMetadataQuery handle remote
files; periodic reconciliation retries failures while the host app is open.

The Apple team must provision the shared container for each host bundle ID and
include CloudDocuments/container entitlements in its provisioning profile.
Adding entitlement files alone does **not** establish live iCloud capability.
Developer ID distribution must carry its matching profile; do not substitute
an ad-hoc signature or claim two-device sync from an unsigned simulator build.
Mac bundle hooks validate the profile's app, team, expiry, distribution status,
shared container, CloudDocuments service and production environment before
embedding it. Direct Nessie uses `NESSIE_DESKTOP_ICLOUD_PROFILE`; standalone
Dictation uses `NESSIE_DICTATION_ICLOUD_PROFILE`; the Mac App Store build keeps
`NESSIE_DESKTOP_APPSTORE_PROFILE`. All require the configured team's matching
`APPLE_SIGNING_IDENTITY` and `NESSIE_DESKTOP_SIGNING_TEAM_ID`. Keep source
profiles outside generated bundle files. Cargo checks do not require a profile.

On dictator, the existing Nessie App ID has no iCloud capability and the
standalone/direct App IDs have not been registered. The existing App Store
Connect key can read those records, but Xcode automatic provisioning rejected
authentication. No shared-container profile or two-device acceptance is claimed.

## Verification still required

- Final Mac installed-window checks, microphone/shortcut delivery, disable
  and recovery. Mac controller tests and compile-only checks passed on dictator;
  the new iCloud capabilities prevent packaging without the matching profile.
- The Mac standalone binding recognized the public sample in 518 ms, with a
  5,784 ms load, before integration. Its installed model switching/removal and
  final window flow still require a provisioned candidate.
- Two provisioned Apple apps on the same Apple account: create offline,
  reconnect, see both records, delete offline, replay an old live record,
  restart and confirm deletion persists. Check signed-out and account change.
- Physical iOS background capture and keyboard insertion. The integrated iOS
  source passed a Release host/extension build on dictator and capture tests
  on Maxis; the iPhone 16 Pro Max simulator reports unsupported model eligibility.
- Phone as keyboard with the real iPhone sender: discovery, QR and six-digit
  pairing, typing and keys into a focused app on Mac and Windows, and removal.
  The receiver contract is in [local dictation](local-dictation.md#phone-as-keyboard-lan-receiver).
- Final independent Sol review.

Core CTest covers retained history/session invalidation, Notes/Dictionary CRUD,
whole-word correction, duplicate rejection, and delete-wins sync replay.
These tests and the UI fixtures do not establish device acceptance.

## Integrated Windows acceptance

On Maxis, the owned debug executable built from verification revision
`d425d9a58384f778cdcda6c7779ab096ecb22ebd` (SHA-256
`ABB303D591C7B091E9ABEEDA75FE4D2B43DA9D816941C3424461BF8E959CCA3D`)
passed the actual native window flow: public model download through navigation,
hash-checked load, Dictionary entry, authenticated API recognition with that
correction, history search/copy, microphone Note capture, stop, rename/delete,
discard and the published model list. The final API sample took 226 ms.
The same window downloaded and loaded `canary-180m-flash-f942ab746040`, switched
back to the original model and removed only that test download. Earlier Windows
runtime checks also rejected missing/bad API credentials and invalid Origin/Host.
Repeated bridge reads produced one observer update instead of a refresh cascade.
The previous cascade filled Windows' message queue; read commands no longer emit
their own change events. Note editing stays disabled until its read completes,
so an arriving record cannot erase typing.

The delayed-note browser regression, profile validation tests, signing-policy
tests, focused lint, website typecheck, and desktop/mobile admin dictation
journeys passed on Maxis. The product guide rendered at 1280 and 390 pixels in
English and at 390 pixels in Czech. These are local candidates and browser
fixtures, not release-install or physical phone keyboard acceptance.
The shared Mac signer dependency is `nessie-computer` commit
`c8e91a729cb4daae2f3c1b41c99fee223ad9e7e1`. Its optional host entitlement file
applies only to the enclosing bundle. The 21 signing-policy tests passed;
no new iCloud-bearing signed bundle is claimed without Apple's matching profile.

## Catalogue refresh policy

The shared publisher in `infrastructure/dictation-models` reads the maintained
[Handy catalogue](https://raw.githubusercontent.com/handy-computer/models/main/packages/models/catalog.json),
the source used by T3. It normalizes licences, engine compatibility, grades and
immutable artifact references once. Each logical model contains engine variants;
clients choose a supported variant, never pretend GGUF and ONNX are interchangeable.
The qualified phone recipe is `infrastructure/dictation-models/mobile-variant.json`;
its files also appear in the common bundled catalogue. No Hugging Face account,
API key or Nessie sign-in is required to download these public weights.

The `nessie-dictation-models` Cloudflare Worker refreshes the R2 catalogue every
six hours (`17 */6 * * *`). Invalid upstream metadata leaves the current catalogue
untouched. Each publication archives the catalogue under a content hash, preserves
old artifact mappings, then updates `models/catalog/v1.json`. Only catalogue reads
and known content-addressed weight reads are public. The Worker has no public
publish endpoint and never forwards client authorization to an upstream host.

Desktop refreshes on startup and every 24 hours, with a 15-second deadline and
4 MiB response cap. It validates schema 1, engine version, exact download origin,
file names, sizes, hashes, memory requirements and language/grade metadata. Phones
select the qualified English ONNX variant from that same endpoint when downloading;
installed variants are pinned beside their files. Failed refreshes retain the
validated local or bundled snapshot. Downloads check size and SHA-256 before use.

Model IDs in desktop storage include the weight hash. Updating the catalogue
never replaces a loaded model or silently changes the person's selection.
Downloaded model descriptors remain in SQLite so an upstream removal cannot hide
an installed model after restart.

Maintain the publisher whenever the engine, upstream schema, licences or grading
methodology change. Check the latest compatible options, regenerate the bundled
snapshot and run `node --test scripts/dictation-catalogue.test.mjs` plus the native
catalogue tests. Never hand-edit grades or accept arbitrary download hosts.
Mobile variants require engine/device qualification before adding them to the
publisher; a new desktop entry alone does not qualify its phone equivalent.

For deployment, supply `CLOUDFLARE_ACCOUNT_ID` and either `CLOUDFLARE_API_TOKEN`
or `CLOUDFLARE_EMAIL`/`CLOUDFLARE_API_KEY` in the process environment. Run
`node infrastructure/dictation-models/deploy.mjs --inspect`, then `--publish`.
It refuses routes owned by another Worker, publishes immutable artifact mappings
before the catalogue, deploys only the two model routes and installs the schedule.
Verify public catalogue contents, a resumed range request and its model hash.
Check the public `generatedAt` value after scheduled refreshes; repeated stale
values require investigating the Worker's scheduled invocation errors.

Catalogue withdrawal replaces the available inventory after a valid refresh,
including on restart from the cached feed. Only descriptors whose pinned model
still has an installed marker survive withdrawal. An already-requested download
that completes during refresh retains its installed descriptor. Bundled entries
and removed installations do not repopulate a refreshed inventory.
