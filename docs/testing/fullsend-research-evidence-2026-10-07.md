# FullSend research, documents and spreadsheet evaluation

Date: 2026-10-07
Environment: production `https://app.nessie.works`, authenticated `FullSend` team
Status: prepared; production run pending confirmation that DeepSeek V4 Flash is selected.

## Scope and evidence rule

This is a conversational usability evaluation using a fictional UK packaging
buyer. Prompts are written as ordinary employee requests. The evaluation does
not contact suppliers. A model's prose claim is not proof that an agent, search,
document, or spreadsheet was created. Record visible UI state and durable
artifact identifiers/links, and verify saved artifacts by reopening them after
the chat completes.

The repository's testing standard says browser usability evaluations run outside
CI and their results must be evidence-based. This production evaluation uses an
independent Chrome tab and records rendered chat/cards plus durable results; it
does not change code or prompts. Production changes are limited to the trial
agent and fictional research artifacts created by the approved prompts.

## Run identity

- Account: Ondrej Rafaj
- Selected team: FullSend
- Surface: Personal Assistant, then Agent Designer's conversational entry point
- Channel: `https://app.nessie.works/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e`
- Required model: DeepSeek V4 Flash
- Model confirmation evidence: not available for the Personal Assistant; the PA is system managed and the orchestrator reports its model as Kimi.
- Initial Personal Assistant conversation: `https://app.nessie.works/channels/3b94487f-22ff-43fe-886b-d6ea7b872d1e/threads/3cdd1a34-2e0c-49b1-83c1-f5ca1b6b449b`
- Agent Designer conversation: `https://app.nessie.works/channels/dd29cc95-cb8c-49bf-be3c-76d08ad1905f/threads/3956922a-e9bc-4bc7-855d-abc254404632`
- Agent name and durable agent ID: no Packaging Scout record created; Admin → Agents → Mine showed “No results” after the failed setup request.
- Research conversation URL/ID: pending

## Prompts and expected observable outcomes

### 1. Create a useful researcher

Prompt:

> We are trying out a pretend packaging company called Northstar Packaging. Can you set up a researcher called Packaging Scout who can help us compare suppliers? Use DeepSeek V4 Flash. For this trial, use public information and save your work here; do not contact any suppliers.

Capture the assistant's actual response, any setup/approval dialog, the created
agent card, its configured model and tools, and whether the UI opens the new
agent's chat. Record failures and missing options without trying a more
implementation-specific prompt.

- Result: **failed; request refused before execution in the Personal Assistant.** In the shared thread, the PA displayed: “The provider refused this model for this account. Refresh models after changing your plan. Refresh models in Connected accounts or choose another model for this agent. — this request was not run.” After root authorized the Agent Designer doorway, the exact approved prompt was sent once in a separate fresh Agent Designer conversation. It showed “Running now” briefly, then replied: “The model provider is overloaded. Please try again in a few minutes.” Admin → Agents → Mine showed “No results”; no researcher card was created.
- Agent card/settings evidence: no Packaging Scout agent record exists.
- Visible tool list and useful specialties: Agent Designer's built-in About showed 359 tools on, but no Packaging Scout exists to inspect.
- Screenshot/artifact reference: pending

Initial visible setup state: the Personal Assistant header showed `SYSTEM
MANAGED`; the thread composer identified Personal Assistant. The shared PA
thread contains an independently initiated hotel researcher request and the
Packaging Scout request from this evaluation. Both received the provider
refusal and were not run. A separate Agent Designer conversation was then
created. Its Settings page said `Model: No model chosen`; opening the picker
showed only personal `Kimi for Coding — FullSend (Ondra Rafaj)` choices
(`kimi-for-coding-highspeed`, `k3`, `k3-256k`), with no DeepSeek option. Its
fresh conversation briefly showed `Running now`, then returned the provider
overloaded error. Admin → Agents → Mine returned `No results`. No Packaging Scout agent card was created. Research and
artifact prompts remain unrun until an agent is created and its Settings
independently show DeepSeek V4 Flash.

### 2. Research suppliers

Prompt:

> We sell refillable hand soap in the UK. Find three suppliers of recycled plastic bottles, compare minimum orders, lead times and any published prices, and tell me which ones are worth asking for samples. Please keep the sources so I can check them.

Capture the visible research progress/cards, the three supplier findings,
source links and support for each populated field. Mark unknown values as
unknown. Check whether the agent actually used an available research/browser
tool; prose that merely resembles research is not a tool-use result.

- Result and actual tool trace visible to evaluator: blocked; no researcher exists. The orchestrator's independent DeepSeek UI test returned HTTP 503: `Ledger reservation runtime key is unavailable for nessie`.
- Supplier names and cited sources: pending
- Minimum order, lead time and price evidence: pending
- Tool/card details: pending
- Screenshot/artifact reference: pending

### 3. Save a document

Prompt:

> Put that research in our documents so the buying team can find it.

Capture any clarification or document-location dialogue, the document card or
link, its title and durable ID, and the saved content. Reopen the document from
the UI and confirm the sources survived.

- Result: pending
- Document title, ID and link: pending
- Reopened content/source verification: pending
- Screenshot/artifact reference: pending

### 4. Save a spreadsheet

Prompt:

> Can you put the comparison in an Excel spreadsheet in our documents too? Include a total for 5,000 bottles where there is a price, and leave unknown prices blank.

Capture any form or destination-selection dialog, the spreadsheet card/link,
file type, durable ID, headings and rows. Reopen it and verify that known-price
totals calculate correctly and unknown prices remain blank (not zero or an
invented estimate).

- Result: pending
- Spreadsheet title, ID, link and file type: pending
- Reopened headings, supplier rows and price totals: pending
- Unknown-price cells blank: pending
- Screenshot/artifact reference: pending

### 5. Display the comparison in chat

Prompt:

> Show me the comparison here so I can review it without opening a file.

Capture the actual rendered table/card and verify it matches the saved research
and spreadsheet. Note whether the UI exposes an inline data display that can be
reviewed without opening a file.

- Result: pending
- Rendered fields/rows and match to saved artifacts: pending
- Screenshot/artifact reference: pending

## Final outcome

Blocked before supplier research, document or spreadsheet work. The Personal
Assistant refused the DeepSeek request before execution, and Agent Designer
then failed with a provider-overloaded response. The orchestrator's independent
DeepSeek UI test returned HTTP 503 because the Ledger reservation runtime key
is unavailable for `nessie`. No agent or research artifact was created. The
research, documents, spreadsheet and inline display cases are unrun, not
verified. Resume after the runtime-key issue is repaired, confirm a real
Packaging Scout record configured for DeepSeek V4 Flash, then continue using the
approved ordinary-employee prompts.

## Read-only reachability review while model calls were blocked

The IAB browser was unavailable in this session, so this review used a separate
agent-owned Chrome tab. All production inspection was read-only; no settings,
credentials, prompts, or records were submitted. The tab showed account Ondrej
Rafaj and the selected team `FullSend` in the channel sidebar.

- **Agent entry point:** Admin → Agents is reachable. Built-in lists CFO,
  Project Manager, Delivery Manager, Dashboard Designer and Agent Designer.
  Mine and Shared showed no user-created researcher. New agent is present, but
  it opens a manual creation form at `/admin/agents/new` with Simple, Advanced
  and Assistant setup tabs. No record was saved. Agent Designer is visibly in
  Error. Its Settings surface is read-only for this built-in agent:
  the Model control has no selected model; Effort, Working context, run budget
  and Voice controls are disabled. Its model picker only offered the personal
  Kimi for Coding subscription choices seen during the earlier inspection; no
  DeepSeek V4 Flash choice was available. No editable agent was present to
  inspect an Advanced working-context option.
- **Agent documents:** Docs → Browse → Agents is directly reachable and showed
  “No agent document homes are available” (0 items). There is therefore no
  visible home in which the requested buying-team research or spreadsheet could
  currently be reviewed.
- **Memory:** Admin → Apps → Integrations → AI → Memory is reachable. The page
  says personal memories appear in each agent's Documents → Memories and offers
  an Open Agents link. It explicitly says project/channel memories are not
  offered because memories belong to people and teams. Company memory is “Not
  set up on this Nessie”; the page says an operator must configure
  `NESSIE_REMEMBER_URL` and grant `memory.read` and `memory.write` through
  UnlikeOtherAI delegations. Check connection is disabled. Agent documents are
  also absent, so there was no per-agent Memories surface to open. This is an
  infrastructure/configuration limitation, not evidence that memory retrieval
  or persistence works.
- **New-agent form and context:** The Simple form selected `Deepseek V4 Flash`
  (`deepseek-v4-flash`) by default and had public-web search enabled. The
  Advanced form selected `Standard` working context by default and offered
  `Agent managed`; model, effort, run-credit budget and voice controls were
  editable in this unsaved form. Tool categories were exposed with counts,
  including Conversation 14/14, Knowledge base 17/17, Spreadsheets 12/12,
  Web & research 4/4, To-dos 3/3, Agents & delegation 23/23 and Connectors
  (MCP) 222/222 enabled. Projects & tickets showed 0/17 enabled. These are
  configuration defaults and availability counts, not proof that tools run.
  Create agent was disabled until a name was supplied. No fields were changed
  and no agent was saved.
- **Goals and context:** On a fresh Agent Designer conversation, the composer
  exposed Set goal while empty, disabled; after typing a synthetic draft it
  became enabled. Clicking it submitted the draft as a goal directly rather
  than opening a preview or confirmation dialog. This was an accidental
  harness action against the instruction not to submit a prompt; it is not an
  intentional baseline, does not count as a successful Goal test, and must be
  excluded from acceptance results. The created goal message was in conversation
  `d951ea56-f4ea-49af-bc54-095cb32802c9` (reply/thread URL id
  `c13d2df5-ad5b-4eba-b515-15ef410c9a3d`), at
  `https://app.nessie.works/channels/dd29cc95-cb8c-49bf-be3c-76d08ad1905f/threads/d951ea56-f4ea-49af-bc54-095cb32802c9/replies/c13d2df5-ad5b-4eba-b515-15ef410c9a3d`.
  It read: “Set a goal and continue until it is finished: Compare three UK
  hotel laundry services for our pretend company Willow Hotels.” Agent Designer
  replied “The model provider is overloaded. Please try again in a few minutes.”
  No Stop control was visible after the error and no retry was made. The
  composer was not cleared because the draft had already been submitted.
  Separately, the channel exposes Messages, Files, Agent and To-dos tabs. The
  To-dos tab is reachable and showed a reusable private checklist view, an empty
  result (“No results”), and a New to-do control. No checklist was created.
- **Privacy and scope visible in product:** The Memory page describes personal
  memory separately from project/channel memory and says memory belongs to
  people and teams. No other team's content was opened or inspected. No
  credentials, secrets, private documents, or external messages were viewed or
  sent. The tool did not test whether any memory item is scoped or persisted
  correctly.
- **Screenshot:** A live browser screenshot was captured of the Memory
  integration page, and another captured the accidental goal's provider-error
  reply. They are visible in the evaluation session but were not saved as
  repository artifacts.

These are doorway and availability observations only. They do not establish
that memory, goals, tool execution, data display, forms, or saved documents work
end to end. The production blocker still prevents the approved chat-based researcher setup
and all dependent research/artifact checks; the manual creation form is a separate,
reachable path that was inspected but left unsaved.
