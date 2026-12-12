# Qwen image input on Maxis, 4 November 2026

Qwen3.8-Flash-Next supports image input. The installed Strata server initially
did not: an actual image request returned HTTP 400 saying its vision encoder
was not loaded. Enabling that encoder made both a direct API request and the
ordinary Strata browser chat read the opening-hours photo correctly.

The model publisher documents [text and vision support](https://github.com/QwenLM/Qwen3.8-Flash-Next#llamacpp).
This establishes the model capability, separately from the checks below of
the installed server and Nessie's transport.

## Installed Strata repair and manual check

- Host: Windows 11 Maxis, existing Strata engine `0.1.40.3`, loopback API
  `127.0.0.1:8080/v1`, model `qwen3.8-flash-next-gsq-rco-iq3_s`.
- Before: `/v1/models` listed the model, but `/v1/status` reported vision
  disabled. Posting the public photo as an OpenAI `image_url` data URI returned
  HTTP 400 in 492 ms: the server was started without the vision encoder.
- Downloaded the matching projection file from publisher repository
  `ISTA-DASLab/Qwen3.8-Flash-Next-GSQ-RCO-GGUF`, pinned revision
  `ed59f92082b1e93c0e96d60a8b11aab089b52f09`.
  `mmproj-Qwen3.8-Flash-Next-BF16.gguf` is 907,543,008 bytes; verified SHA-256
  `b1a82259702816a5330d7bd7607cd9676b11780e79ff7348c21103ff3ce49bd0`.
  It is under `D:\BuildArtifacts\Strata\vision-20261104`.
- Added the GPU image encoder and engine `--vision` flag to the existing
  `local-iq3-s-reserve2048.json` profile. Its pre-change backup is
  `D:\BuildArtifacts\Strata\vision-20261104\local-iq3-s-reserve2048.before-vision.json`.
  The existing controller stopped only its recorded idle server and restarted
  that profile through its persistent supervisor. The served context remains
  262,144; the current 4,096 MiB reserve, target weights and drafting settings
  were preserved. Generic setup was not rerun.
- After startup, `/v1/status` reported loaded with vision enabled/available,
  no error and no request in flight. The same direct image request returned
  HTTP 200 in 7,795 ms, 964 input tokens and 57 output tokens.
- In the integrated browser, reached the actual Strata Chat through an owned
  loopback SSH forward, attached `option2.jpg` with the file chooser, entered
  a request to read the hours and clicked Send. The visible answer matched
  the sign: Monday–Friday 08:00–17:00, Saturday 09:00–16:00, Sunday closed.
  The UI reported 356 tokens and 70.0 tokens/s, including 3.9 seconds thinking.
  The prompt did not disclose the expected hours. No response fixture was used.

The public photo source and its independent expected values are recorded in
the [MCP/photo report](mcp-and-photo.md). These checks saved no CRM record.

## Nessie transport repair

Source `0f498b46c1dacbd962979cd15139b6537d745de3` corrects three independent
barriers: the worker always prepared local input as text-only; serialized
runtime image bytes were not represented in the host message schema; and the
executor's OpenAI adapter explicitly rejected image parts and advertised no
vision capability.

An explicit owner `vision: true` declaration now participates in the model
manifest consent pin. The heartbeat and selected binding carry that capability,
the worker preserves admitted image bytes before hashing and schema parsing,
and the executor sends inline OpenAI image parts. A text-only selection still
refuses images; external/file URLs cannot make the endpoint fetch another
source. The separate source/recipient permission gate is unchanged.

The repaired worker serializer and executor backend were also exercised
against the real Maxis Strata server from Windows Minis through the owned
SSH forward. The typed image part survived request-schema parsing; the
streaming adapter returned the correct hours, a natural `stop`, and reported
964 input / 57 output tokens in 1,119 ms on the warm request. This is a real
transport check of source `0f498b46c1`, without a fake model response. It does
not claim the installed Full Send binding, signed host relay or CRM write.
The same source smoke then ran on Maxis itself with the corrected helper
module path: image schema preservation, correct hours and natural `stop` again,
964 input / 57 output tokens in 995 ms. This used the actual loopback Strata
API and executor streaming codec on Maxis, without the SSH HTTP forward.

Maxis's D: drive reported a queue length of 16 and cumulative disk busy time
of 1,983%; verification startup was dominated by I/O. The redundant Maxis
verification runner was stopped before entering the shared fixture database,
and focused checks moved to the permitted local Minis fallback. Strata's
actual inference continued to run on Maxis.
The temporary browser/transport forward was closed after those checks. The
working Maxis Strata server remains running with its persistent vision profile.

## Focused source checks

On the permitted local Minis fallback, the executor OpenAI gate passed 45
tests with two skips for the separate DeepTest native-state helper. The worker
local-inference lifecycle gate passed all 40 tests with no skips, using an
isolated migrated PostgreSQL database and an exported `DATABASE_URL`.
These ran through Turbo with the normal dependency builds. The initial worker
run exposed a depleted shared budget fixture in the new image-preparation
test; resetting that fixture for each capability case made the focused rerun
pass. The image codec, capability pin, request digest and database lifecycle
checks all passed.

The executor and worker TypeScript builds passed locally. Focused ESLint on
the changed budget fixture and `git diff --check` also passed.
GitHub's Type Check, Build and
Lint checks passed on `0f498b46c1`; its worker-unit failure was the same test
fixture issue corrected by the focused rerun. The subsequent push reruns CI.

The installed Full Send executor and hosted worker have not been claimed as
updated by this source commit. They need the matching release and a refreshed
model selection. The earlier Full Send unknown-author source refusal and the
photo → native DeepCRM write → MCP/UI readback criterion remain open.
