# Advisory rule check: separate unimplemented proposal

The [September rule-check proposal](../../done/2026-09-29-prepared-runs/rule-check.md)
was not found as a shipped `rule_check` capability in the audited code. It remains
a separate possible goal, not a dependency of tool retention, the platform skills
library or isolated workers. This rebase does not implement or remove that goal.

Before implementation, define a focused brief with an owning person-facing
surface and in-context doorway, actual source/access rules, supported resources,
and independent result evaluation. Reuse current published instruction readers
and decision/worker contracts where appropriate rather than reviving September's
skill registry or duplicating authorization.

A model's advisory verdict must never grant, hold, refuse or approve an action on
its own. Current authorization and human task admission retain authority. Do not
add speculative trigger controls or UI to satisfy this unrelated proposal during
R1–R4.
