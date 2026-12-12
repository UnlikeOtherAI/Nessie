# Financial guidance

The owner replaced the proposed permanent drafts-only boundary with editable
working rules. The authoritative contract is [financial guidance](../../standards/financial-guidance.md).
CFO asks drafts or full, researches applicable local rules before work, and
requires independent internal adversarial review of all calculations.
Authentication remains a human handoff; payments need explicit human consent.

The implementation removes the boundary columns and one-way trigger with a
forward migration, removes run/delegation inheritance and financial tool bans,
and removes the Money UI, refusal notices and financial browser fence.
Historical migrations remain immutable. Only the automatically introduced
CFO executor/workflow false overrides are cleared; unrelated policies and
access grants remain intact. The Xero sender retains credential target and
tenant validation, while explicitly named draft tools retain draft semantics.

See [integration verification](integration-verification.md) for observed proof
and its limits. Prompt guidance is not a universal runtime payment guarantee.
