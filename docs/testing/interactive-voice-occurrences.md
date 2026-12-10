# Interactive voice sessions

Starting a realtime voice call records one Trigger delivery before loading the call context. Both provider credential paths check it before dispatch. Its ID is the voice session ID. Rotation and model tools require the same person, device, selected team and conversation. Losing access to the device or the thread stops those actions. A call created before this admission was available must be started again to continue agent work.

Dictation transcribes audio. A final transcript or late usage report settles an existing call. These routes do not admit a new agent. Sending work to the assistant through the call also requires a current voice occurrence and goes through normal message delivery.

The voice conversation route tests use a synthetic provider to count opens and rotations. They inspect tool receipts in the database after a successful tool call and after withdrawal.

## PE1/P6 local verification, 10 December 2026

Minis ran the following checks using synthetic accounts, a loopback PGlite database with the repository migrations, Prisma 6.19.3 and deterministic provider responses. The Site Agent, realtime voice and bridge checks exercised revision `ead289cff8`. The paid media admission check included the final reservation binding at `9ec493ae3c`.

| Entry point | Observed result |
| --- | --- |
| Site Agent member and customer HTTP routes | Two Fastify injection tests passed. The customer delivery named the configured sponsor and the installation agent. The member test exercised three allowed page origins. Invalid continuation IDs produced no additional model decisions. |
| Durable Site Agent rounds and page actions | Two tests passed. A repeated action claim had one owner. A changed page required a fresh observation within the same turn. |
| Realtime voice start, rotation and tool execution | The service opened the synthetic provider twice under occurrence `f39fa800-9c54-4492-9ae6-64f009bd31a7`, Trigger `f904990c-c3fa-4f6d-b92c-f48102016ea2`. One allowed catalog call wrote one receipt. Disabling the Trigger blocked the next tool and rotation with zero additional receipts or provider calls. The fixture supplied the room lookup and provider configuration. |
| Paid telephone media admission | Missing sponsorship, lost management rights, caller withdrawal and a changed destination each stopped before context loading or bridge creation. A guest reached one fixture bridge and one synthetic tool effect under occurrence `e81f9062-f466-4c33-96fd-413b55d72189`, Trigger `1284589b-7bab-4dc1-96e9-58f494a4fd41`. A changed stream and disabled Trigger each failed the continuation check. This fixture called the production orchestration function with synthetic grant, management, UOA, Twilio and bridge dependencies. |
| Telephone transport and bridge | Seven wire and media-socket tests and 18 bridge tests passed. The socket fixture checked the signed upgrade and stream claim. The bridge fixture observed tool execution and replacement sockets before and after withdrawal. |
| Shared occurrence storage | All four sources admitted a fresh start and matched its continuation. Missing deliveries, changed scope, changed responsible person and disabled Triggers failed. Each delivery's history audience was the responsible person. |

Builderella's controller timed out on the API typecheck submission. The local checks bundled the selected source tests and services. Full API typecheck, the complete voice HTTP suite, live model conversation, browser interaction, WebRTC and PSTN were unverified. No inference or telephone traffic left the fixtures.
