# FullSend live Market Scout evaluation — 7 October 2026

This records one uncoached production attempt on the fictional Cedar Desk
scenario. The production database independently confirms an eventual execution-allowance
failure. No Market Scout researcher or business research result was created.

## Setup request

Production Nessie was opened in a new integrated-browser tab. The authenticated
account was Ondrej Rafaj and the selected team was FullSend. Production revision
under evaluation: `262e21e87`.

The setup request was sent once, verbatim, in a new Agent Designer conversation:

> We are trying out a pretend software company called Cedar Desk. Set up a researcher called Market Scout using DeepSeek V4 Flash. It should compare products using public information and keep its findings here. Do not contact anyone or change anything outside this trial.

- Thread: `3b67dd2f-ad81-4f50-bb63-756d47aa5029`
- Thread URL: <https://app.nessie.works/channels/dd29cc95-cb8c-49bf-be3c-76d08ad1905f/threads/3b67dd2f-ad81-4f50-bb63-756d47aa5029>
- User message: `msg-6556a6b4-2c10-45e9-869b-f9aac09344c3`
- Initial UI briefly reported that it could not confirm delivery and offered a safe retry. The message then appeared once in the thread, with the sidebar showing `Running now`; no retry was clicked.
- The thread title became `Pretend company market research setup`.
- No tool receipt, researcher card, assistant answer, or run identifier was displayed.
- Production database run ID: `e53c9d92-1597-4ff9-8c78-3e1390d41b8e`.
- Root's initial independent inspection found it `pending`. It later started at 14:54:42 UTC and failed at 14:58:03 UTC with `The shared goal execution allowance is exhausted`. An `agent_list` call succeeded; no `agent_create` succeeded.
- A visible notification appeared in the Agent Designer UI: “I could not complete that request because the assistant service encountered an unexpected error. Please try again; if it keeps happening, ask a team owner or admin to check the worker logs.” Its source/run scope was not shown. Since other Agent Designer conversations were running, this notification cannot be attributed to the Market Scout run and is recorded only as an unscoped UI observation.

## Outcome and limits

The Market Scout setup failed on its own run's finite execution allowance after
it spent time discovering the oversized Agent Designer reference. The earlier
global notification was not proof of this failure: source inspection confirms
that notifications retain their originating thread and deep link. The later
run status and event are independent evidence.

The exact first business request remains unsent because setup was unsuccessful.
No business research, calculations, tasks, artifacts or final business answer
were observed. On the evaluator's continuation its integrated-browser binding
was unavailable; the orchestrator followed the exact run through read-only
production records. No other browser tab was used for the evaluator's test and
no external contact or change outside the trial was made.
