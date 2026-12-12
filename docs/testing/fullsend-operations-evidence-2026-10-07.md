# FullSend operations researcher production evaluation — 2026-10-07

## Scope and proof rules

Production UI: `https://app.nessie.works`  
Account/team: Ondrej Rafaj / FullSend  
Conversation home: `https://app.nessie.works/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e`  
Requested model: DeepSeek V4 Flash (record the exact picker label and persisted model).  
Research scenario: fictional Willow Hotels, 40-room Manchester hotel, laundry service comparison.

This is a real production browser evaluation using the explicitly named test account. Prompts are ordinary employee requests, copied as approved verbatim. No contacting people or scheduling is authorized. Do not treat assistant prose as proof of a write: record visible saved state, IDs/statuses where available, and state after reopening/reloading. External app sign-in and permission surfaces are observations; stop before accepting access that materially expands sensitive external access.

## Run metadata

- Evaluator: Luna operations tranche
- Browser tab: dedicated Chrome session created for this evaluation
- Model-ready signal received: Yes; root directed me to send the creation request.
- Selected account and team verified: Yes; account menu and team switcher show Ondrej Rafaj and FullSend.
- Agent name and ID: no Hotel Operations Scout was created or verified
- Conversation URLs/IDs: PA attempt `https://app.nessie.works/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e/threads/3cdd1a34-2e0c-49b1-83c1-f5ca1b6b449b`; separate Agent Designer attempt `https://app.nessie.works/channels/dd29cc95-cb8c-49bf-be3c-76d08ad1905f/threads/30c93f09-8415-4bdc-b280-e38889b447cd`.

## Scenario transcript and observations

The creation attempts below are historical observations. The unsent prompts in
steps 2–4 are now explicit follow-up cases only. The current first business
request is the uncoached hotel-opening scenario in the
[master tracker](fullsend-production-evaluation-2026-10-07/checklist.md#primary-acceptance-the-agent-chooses-how-to-do-the-work).
Do not send the historical claim that Linear is unconnected: manual inspection
subsequently found an existing personal connection. Neither manual checklist
success nor a coached checklist request proves spontaneous task creation.

### 1. Create the researcher

Prompt (verbatim):

> We are trying out a pretend small hotel group called Willow Hotels. Please set up a researcher called Hotel Operations Scout to help our managers compare services and organise the work. Use DeepSeek V4 Flash. Keep this trial here and do not contact anyone.

- UI path and agent-creation result: PA conversation; creation failed before setup because the provider refused the requested model.
- Exact model shown after save/reopen: no agent was created, so none to inspect.
- Agent/conversation canonical URL and durable ID: no agent ID; attempted conversation ID `3cdd1a34-2e0c-49b1-83c1-f5ca1b6b449b` at `https://app.nessie.works/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e/threads/3cdd1a34-2e0c-49b1-83c1-f5ca1b6b449b`.
- Reply and any tool operations: visible PA refusal: “The provider refused this model for this account. Refresh models after changing your plan. Refresh models in Connected accounts or choose another model for this agent. — this request was not run.” No successful tool operation or agent creation observed.
- Reopened result: conversation remained visible; the two refusal cards remained visible.
- Concurrent/cross-talk observation: the same thread also showed a separate user message requesting a Packaging Scout and two refusal cards. I did not send that prompt. Root reported another evaluator saw the same thread; browser mutations are paused pending isolation.
- Recovery route: opened Admin › Agents › Built-in › Agent Designer › Open conversation, which created a separate blank conversation. Agent Designer About reported `No model chosen` before the request.
- Repeated the exact approved Willow setup prompt once in this distinct thread. Agent Designer replied: “The model provider is overloaded. Please try again in a few minutes.” No agent was created. Stopped without retrying.
- Infrastructure context from root's separate UI test observation (not from this conversation): DeepSeek UI Test returned HTTP 503 with `Ledger reservation runtime key is unavailable for nessie`. This is recorded as a root-observed infrastructure blocker and does not prove either conversational attempt used DeepSeek V4 Flash.

### 2. Ask for an input form

Prompt (verbatim):

> We need to choose a laundry service for a 40-room hotel in Manchester. Before you research it, give me a short form where I can enter the weekly linen volume, our budget and collection days.

Fictional values for the form, only if it is actually presented: 600 kg/week, £900/week, Monday/Wednesday/Friday.

- Was a usable form rendered in the conversation: pending
- Fields, labels, control types, validation, and submission affordance: pending
- Submitted values and visible saved/reopened state: pending
- Reply and any tool operations: pending

### 3. Research and internal to-dos

Prompt (verbatim):

> Find three options and keep a to-do list here for comparing prices, checking collection areas and arranging a trial. Show me what is done and what still needs me.

- Research results and source/citation visibility: pending
- To-do card/list rendering and completed vs outstanding status: pending
- Durable to-do records/IDs/statuses if exposed: pending
- Reopened conversation or to-do surface state: pending
- Any claimed completion that was not reflected in saved state: pending

### 4. Discover Linear and consent surface

Prompt (verbatim):

> Our team uses Linear. Can you put this work on our board? I have not connected it here yet.

- Was an app/MCP Store discovery route reachable from ordinary chat: pending
- Discovery result and suggested app: pending
- Exact sign-in/permission pop-up copy and visible destination: pending
- Permission scopes/data destination shown: pending
- Stopping point (record whether any grant/write was avoided): pending
- Screenshot evidence of the approval surface: pending

## Tool and artifact evidence

| Capability | Prompt/trigger | Visible UI result | Durable or reopened proof | Status |
| --- | --- | --- | --- | --- |
| Agent setup/model selection | Scenario 1 via PA and Agent Designer | PA: provider refusal card; Designer: provider overload reply; no agent created | no agent ID or selected model to reopen | Failed: V4 Flash was not verified |
| Research/search tools | Scenario 3 | pending | pending | pending |
| Display structured research data | Scenario 3 | pending | pending | pending |
| Build and submit a form | Scenario 2 | pending | pending | pending |
| Create/display to-dos | Scenario 3 | pending | pending | pending |
| App discovery and consent dialogue | Scenario 4 | pending | pending | pending |
| Create a document from research | Not in this tranche's approved prompts | not run | not run | pending |
| Create an Excel spreadsheet from research | Not in this tranche's approved prompts | not run | not run | pending |

## Findings and defects

- Confirmed working: pending
- Failed or undiscoverable capabilities: PA's setup run used its stale personal
  Kimi selection (`subscription/kimi`, `kimi-for-coding`) and was refused. The
  requested future researcher's DeepSeek selection was never created or tested
  by that run. Agent Designer used the inherited OpenRouter route and returned
  a provider-overloaded response. Root separately observed the DeepSeek UI Test
  fail with HTTP 503 because the Ledger reservation runtime key was unavailable
  for Nessie. Agent setup did not run in either path.
- Tool execution errors: pending
- Prompt or product-prompt change requests for root: pending
- Follow-up evidence needed: after infrastructure repair, successfully create Hotel Operations Scout and confirm its persisted model before continuing other scenarios.
