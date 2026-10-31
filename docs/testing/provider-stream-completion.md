# Provider stream completion and identity

Nessie's OpenAI-shaped stream parser requires both a finish reason and
`data: [DONE]` before it returns a completed result. This applies to text,
reasoning, mixed text/tool output and usage-only streams. A normal socket EOF
does not establish completion, even after the finish or usage frame arrives.
Already emitted text remains incremental UI output; it is not a completed
invocation or permission to dispatch tools.

## Structural failures and usage

| Observed stream | Provider code | Capture outcome |
| --- | --- | --- |
| Call-free EOF without `[DONE]` | `openai_protocol_incomplete_stream` | `incomplete_transport` |
| Tool-call EOF without `[DONE]` | `openai_protocol_incomplete_tool_call` | `incomplete_transport` |
| `[DONE]` without a finish reason | `openai_protocol_incomplete_stream`, or `incomplete_tool_call` for a tool turn | `protocol_error` |
| A response-body read throws | `openai_transport_interrupted` | `transport_error` |
| A data frame contains malformed JSON | `openai_protocol_malformed_frame` | `protocol_error` |
| Chat response bytes contain invalid or truncated UTF-8 | `openai_protocol_malformed_frame` | `protocol_error` |

Received usage, including cached-input tokens, and a received finish reason
survive every failure above. Missing usage remains unknown. A read failure uses
`OpenAiStreamTransportError`; its fixed message does not include the foreign
exception text. It neither mutates that exception nor stores it in a receipt.
Request IDs and correlation IDs remain attached to the failed invocation.
These facts do not settle Ledger cost or authorize retry, redispatch or a
different provider.

`captureComplete` describes diagnostic omissions and limits. A completed model
turn additionally requires `done`, a finish reason and `outcome: complete`.
An error terminal can contain a complete record of an incomplete transport.

## UTF-8 argument integrity

Both response paths decode UTF-8 with `fatal: true`. The SSE parser keeps one
decoder for the whole response and flushes it at EOF, so valid multibyte
sequences can span network chunks and truncated sequences fail. Complete lines
are decoded and parsed before later bytes in the same chunk. An invalid byte
cannot erase a preceding complete usage or finish frame or become a replacement
character in dispatched arguments. Nonstreamed responses pass their received
bytes into the same argument-parser failure boundary; an undecodable JSON body
has no trustworthy parsed usage to retain.

The [SSE standard](https://html.spec.whatwg.org/multipage/server-sent-events.html#parsing-an-event-stream)
specifies UTF-8 and consumption of one leading BOM. Nessie preserves that normal
BOM behavior with `ignoreBOM: false` and uses the
[Encoding API's fatal decoder mode](https://encoding.spec.whatwg.org/#interface-textdecoder)
to reject malformed sequences. BOM state is never reset per line. A real
U+FEFF or U+FFFD character encoded validly inside a JSON string remains an
ordinary argument value. There is no byte replacement, stripping inside values
or JSON semantic repair.

`packages/runtime/test/provider-utf8.test.ts` contains 120 SCRIPTED cases:
20 byte scenarios across the three routes and main/continuation lanes. Positive
controls split valid Unicode and the leading BOM at every byte, retain embedded
BOM and replacement characters, and use CRLF and standalone CR framing.
Negative cases cover invalid leading and continuation bytes, overlong forms,
encoded surrogates and truncated multibyte EOF. Complete usage and finish frames
preceding a bad byte are checked in one network chunk, including both newline
forms. No malformed response reaches the handler sentinel or triggers a retry.

## Function identity evidence

Names and IDs identify a call; only argument text is assembled from fragments.
Once a nonempty name or ID is bound to an index, a different nonempty value is
rejected. Repeating the same identity is accepted. Nessie does not concatenate
name fragments, synthesize missing identities or select a different offered
function to make an incomplete name valid.

The source review on 28 October 2026 found these limits:

- The [OpenAI function-calling guide](https://developers.openai.com/api/docs/guides/function-calling?api-mode=chat)
  describes the name, ID and type as fields usually present in the first call
  delta. Its examples append argument fragments. The official Node SDK at
  [revision 8463b53d49](https://github.com/openai/openai-node/blob/8463b53d49dfdfd8bdf6cdf57565c2e4089dc0c9/src/lib/ChatCompletionStream.ts#L2083)
  checks a bound function identity before accepting later deltas; it does not
  concatenate function names. Its parseable-tool checks are SDK implementation
  evidence, not proof of the bytes emitted by every compatible route.
- The [DeepSeek Chat Completions contract](https://api-docs.deepseek.com/api/create-chat-completion/)
  names the function in the tool-call object and shows finish plus `[DONE]`.
  It does not establish a different name-fragment convention for the exact
  `deepseek-flash` route.
- The [Alibaba Function Calling guide](https://www.alibabacloud.com/help/en/model-studio/qwen-function-calling)
  includes an example that accumulates name and ID text. That example does not
  establish whether `qwen3.8-27b` emits name fragments, repeats a full identity,
  or sends the name only once. Blind concatenation would corrupt repeated full
  identities. This remains a compatibility question for exact-route capture.
- [Vercel's Chat Completions API](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions)
  supports existing OpenAI clients. Its documented
  [streaming](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions/streaming)
  and [tool-calling](https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions/tool-calling)
  surfaces do not establish a distinct split-name convention for
  `anthropic/claude-haiku-5.5` through Ledger.

The [OpenAI Chat Completions contract](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
places the optional usage frame before `[DONE]` and warns that interruption can
omit it. Usage presence alone therefore cannot establish transport completion.
An exact-route capture may justify a narrowly scoped convention later; this
review does not claim that providers expressly forbid every split-name form.

## Scripted verification and live limits

`packages/runtime/test/chat-stream-completion.test.ts` adds 96 SCRIPTED cases:
16 stream scenarios across the three pinned routes and main/continuation lanes.
They cover text, reasoning and usage-only EOF, missing finish evidence, mixed
tool/text EOF, output-limit EOF, repeated and changed identities, complete
streams and frozen read exceptions after finish and cached usage. Tests assert
one request, no handler dispatch on failure, stable source messages, safe
diagnostics and preserved usage/request identity. The usage-cache regression
also checks an unterminated final usage frame without a newline.

Run these files in the runtime `test:provider-arguments` Turbo gate on Maxis,
with the dedicated database and fixture environment required by
[the conformance guide](provider-argument-conformance.md#focused-verification).
No heavy checks or provider calls run on the Mac for this repair.

These are hand-authored responses. The historical 48 empty `_raw` results still
lack their response wire. Exact DeepSeek, Alibaba and Vercel captures, including
continuation and terminal evidence, remain a separate authorized acceptance
step. No empty-string normalization or model-quality claim follows from these
scripted cases or from SDK examples.
