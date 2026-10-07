# Agent Designer reference discovery

The FullSend production request to create Packaging Scout failed on 7 October
2026 after 17 catalogue calls and no creation. Its generated design reference
had 97 chunks. Run `5198c774-a35d-4fea-b9ab-36f133cc4760` exhausted the finite
technical root allowance. The same trial's hotel proposal succeeded, so this is
an efficiency and reliability failure, not evidence that creation is unavailable.

Keep the complete generated facts discoverable without requiring a Designer to
page through every unrelated connector before reaching model choices and the
proposal workflow. Do not raise execution limits or change model defaults.

## Implementation contract

- Reuse the existing `tool_catalog` capability and group doorway. Extend
  reference entries to participate in groups; opening the root lists groups
  and a small overview rather than expanding all grouped references.
- Refactor the shared catalogue builder along its existing sections. The
  complete block used by the form assistant must retain its existing facts.
  Worker references expose workflow/authority in the overview and explicit
  groups for parameters, models, computers, triggers, access and browser setup.
  Tool choices remain generated and grouped from their real catalogue data.
- Preserve every model, tool, grant restriction, ownership boundary and
  unavailable-versus-empty distinction. References confer no callable access.
  Loading a reference-only group must not activate operations.
- Keep `agent-design` as the capability identity so the existing requester
  disclosure source is recorded on grouped reads as well.
- No interpretation of user intent in deterministic code; selection uses
  explicit capability/group identifiers already returned by the catalogue.

## Root-authored model guidance

The orchestrator owns prompt wording. Mechanical implementation may insert these
exact strings; further wording changes require the orchestrator's review.

Catalogue gateway description:

> Discover available capabilities and open relevant groups to inspect operations
> or references. Load operation IDs, or an operation group, and wait for success
> before calling them. After an operation is not active, check the catalogue,
> load it if available, and retry once. References are guidance, not callable
> tools; loading never grants access. Read further pages as needed; follow
> nextCursor to null before claiming a list is complete. Respect explicit denials
> and authentication requirements.

Designer system reference pointer:

> Agent design reference is available in tool_catalog under agent-design. Its
> overview explains this conversation's authority and proposal workflow; open
> the relevant group for model choices, parameters, tools, computers or triggers.
> Read what this design needs.

Retain the existing generated write-surface distinction after this pointer.
Reuse existing section wording and generated facts rather than inventing more
instructions. Any new group labels should describe their existing section.

## Verification

Exercise a large generated tool catalogue: the overview stays small, model and
workflow facts are reachable without enumerating unrelated tools, and every
group remains pageable to completion. Cover reference-only and mixed groups,
unknown group rejection, reference non-callability, stable cursor behavior and
source-lineage retention. Run focused checks on Minis through the existing
Turbo dependency graph; retain zero-skip database proof separately where used.

The final acceptance is a fresh unchanged ordinary-language researcher request
on the deployed revision, with actual creation and requested DeepSeek model
verified. A unit fixture or a proposal card is not that result.
