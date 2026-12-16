# A practice one team can reuse across projects

**Proposed change to Nessie's existing memory system.** Any eligible team agent can suggest a lesson. A tester on one project can teach a developer on another how to reproduce an intermittent failure. The other project should learn the method without learning who reported the incident, what the customer bought or which system failed.

> **Private observation** · A customer retried a booking on a slow connection and got two confirmations. The ticket and recording identify the customer.
>
> **Candidate** · For bookings, check the confirmation emails from our calendar supplier.
>
> **Jev** · Revise. This depends on a particular supplier. Describe the condition to create and the result to verify.
>
> **Revised practice** · When a form submits a transaction, delay the first response and retry before it arrives. Check the saved records and the confirmations. One user action should have one effect.
>
> **Jev** · Share with this team.

## From a suggestion to shared memory

1. **Propose privately.** Let an agent flag a team candidate on its result or through the existing memory tools. Include the proposed procedure, template or example, when it applies, how to verify it and what evidence supports it. Nessie binds the source and team from the authorised run. The agent cannot nominate another team. Automatic suggestions and explicit nominations follow the same route.
2. **Check eligibility in code.** Preserve the [current learning rules](../standards/disclosure-boundaries/learning.md). Respect memory settings, source access, private-agent restrictions and permitted kinds. Personal preferences, customer facts, project decisions and raw incident histories stay with their original audience. Check the proposed text and every visible field for private identifiers. A removable detail can go back for revision. An ineligible source cannot be rewritten into eligibility.
3. **Ask Jev independently.** Give Jev the proposed entry, including its title, applicability and examples, without the private transcript. Ask whether the method is useful without knowledge of the source and safe for any member of this team. A project can be recognisable from a combination of details even after names are gone. Classify the entry as **share**, **revise** with a brief reason, or **keep private**. Jev cannot overrule a failed permission or disclosure check.
4. **Allow one rewrite.** Return the reason to the proposing agent in the source context. Revise the candidate alone. Run the same checks on the revision and ask Jev for a final yes or no. A refusal, uncertain answer, unavailable reviewer or failed check leaves it unshared. Keep the attempt count through retries. No repeated submissions of the same rejected draft.
5. **Publish exactly what passed.** Bind the decision to the team, candidate and content version. Recheck rights before the team write. Only the approved fields can enter team search, recall, summaries and embeddings. Keep source references and feedback with their original audience. Replays produce one entry. A revision needs its own decision before replacing a shared version.

Publishing here means saving to the team's shared memories. It sends no announcement. The practice can inform work on other projects in that team, including the relevant part of a specialist's brief. Search and recall enforce team scope even for a person who belongs to both teams. Keep it out of other teams, customer replies, external PR text and exported agent templates. Apply a practice only where it fits. It cannot grant permission, change merge settings or override project requirements.

## What to build

- [Post-run consolidation](../../worker/src/run/memory-consolidation.ts) already asks Jev whether extraction is worth doing. That question comes before a candidate exists. Review a nominated practice separately after extraction. An explicit nomination should reach eligibility checks even if automatic extraction finds nothing.
- Today [filing](../../packages/memory/src/consolidate.ts) can write a team memory directly after [structural checks](../../packages/memory/src/consolidation-filing.ts). Put the decision before that write, including duplicate refresh and replacement. Keep drafts, reasons and source evidence out of team indexes while the review is pending. Reuse [memory admission, correction and forgetting](../standards/agent-memories.md) and the existing shared view in **Advanced → Memories**.
- [Ticket work skips general recall](../../worker/src/run/execute/ticket-work-setup.ts). Let the authorised coordinator select only relevant approved practices for the current role and permitted destination. Keep the full library and source history out of the coding prompt. Give a specialist a way to report a proposed lesson back through the same restricted result.

## Proof

Run the example in two unrelated projects in one team. A different agent should find the approved method with no source details. A second team in the same organisation, including a common owner, must get no match. Repeat with an identifying title, an indirect customer reference, another language, a personal preference and a failed second review. Check revocation between review and save, duplicated delivery, a forgotten source, and a correction that failed review. None may publish a rejected draft or overwrite an approved practice.

## Not in this change

A follow-up ticket covers coordinator selection of approved practices for
ticket work and specialist nominations through `worker_report`. This change
covers explicit memory nominations and automatic post-run suggestions.
