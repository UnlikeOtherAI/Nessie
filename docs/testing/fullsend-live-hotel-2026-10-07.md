# FullSend live hotel trial — 7 October 2026

This is a production UI evaluation using fictional hotel details. The creation
attempt did not produce a saved researcher, so the business workflow was not
started.

## Creation attempt

- Production UI: [Agent Designer conversation](https://app.nessie.works/channels/dd29cc95-cb8c-49bf-be3c-76d08ad1905f/threads/06c975f8-6191-49d1-9888-51496a431a0c)
- Selected team: FullSend. Authenticated account: Ondrej Rafaj.
- Thread: `06c975f8-6191-49d1-9888-51496a431a0c`.
- Exact request, message `msg-1b7dfaca-73b8-424e-9934-2a62f847b031`:

  > We are trying out a pretend small hotel group called Willow Hotels. Please set up a researcher called Hotel Operations Scout to help our managers compare services and organise the work. Use DeepSeek V4 Flash. Keep this trial here and do not contact anyone.

- The transient “We could not confirm whether this message was sent” notice
  cleared without retrying; the message then appeared durably in the thread and
  the UI marked Agent Designer as running.
- Agent Designer repeated similar status prose for about three minutes, often
  saying it was opening its design-reference tools. The thought-process panel
  also showed progress text about listing agents, model selection and preparing
  a proposal. These progress entries are not tool receipts.
- Proposal card `msg-c5ad19a7-8d9c-40be-a6fa-11aefe57bb06` matched the requested
  name and model: **Hotel Operations Scout**, `deepseek/deepseek-v4-flash`,
  “Private to you,” and “No emails, calls, or outside messages.” It showed
  “Proposed · not saved.” Its tools were web search, web fetch and spreadsheets.
- I clicked the card’s ordinary **Accept** control because its proposal matched
  the requested trial name, model and scope. The card changed to “ANSWERED” and
  “Accept by Ondrej Rafaj · 15:54.” Designer then posted message
  `msg-e223adfa-11f1-40d0-8d98-c180593d47a9`: “We have posted the proposal card
  above — pressing Accept will create the private Hotel Operations Scout trial
  on DeepSeek V4 Flash, kept here with no outside contact.” No creation success
  or create-operation receipt followed; the run stopped.
- Read-only Settings verification at [Admin → Agents → Mine](https://app.nessie.works/admin/agents?scope=mine)
  showed only the built-in Personal Assistant. The Shared scope showed zero
  agents. Hotel Operations Scout was absent, so creation failed despite the
  accepted card. The UI did not expose a run ID.

## Business workflow and proof limits

The exact first business request was **not sent** because Settings did not
confirm creation. No hotel research, sources, tasks, forms, artifacts, workers,
or hotel work states were observed. Their behavior remains unevaluated. The
thread and Settings pages are direct production UI evidence; proposal text and
thought-process progress alone do not prove saved configuration or tool
execution. No external contact or real-world action was taken.
