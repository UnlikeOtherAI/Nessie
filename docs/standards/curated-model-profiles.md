# Curated model profiles

The existing Models settings surface owns profile curation. Its suggested
Discovery, Planning, Production, Visual and Review entries are editable
starting points, not mandatory roles or a classifier of permitted work.
The Head of HR discovers eligible profiles; a job's chat details and Sub-agents
view show the selected route, revision and guidance.

Use `InferenceRoutingProfile` and the existing owner-or-admin
`/api/inference/routing-profiles` routes. There is no second provider catalogue
or credential store. A profile describes suitability; it cannot grant tools,
create model capabilities or authorize use of a person's subscription.
The first cooperation implementation executes single-stage executor profiles.
Legacy multistage definitions remain readable without being advertised as
executable cooperation routes.

## Who sees what

Only organisation owners and admins manage profiles, and only they see the
Model profiles row on Admin › AI models (`ModelsScopeHome` gates it on
`useIsOrganizationAdmin`; the page itself refuses everyone else). Every member
meets the offered profiles in their model pickers instead: the agent model
picker (`ModelCombobox`, through `AgentModelField` on the agent page, Simple
setup and Agent Store install) lists them in their own **Purpose profiles**
section, after a person's own models and before the organisation's. The
read behind it is `GET /api/inference/routing-profiles/offered`, open to any
member: enabled, standard-exposure, published, single-model profiles only.
A picker lists a profile only when its model is among the models it already
offers, so availability stays the one authorization. Choosing a profile sets
the agent's model to the profile's pair; the agent stores the model, not the
profile, exactly as it does for a simple choice.

## Publication and running work

Saving is publishing. Only an owner or admin reaches the writes, so there is
no second approval step: creating a profile, and every later save of one that
is not deprecated, marks it approved and publishes an immutable
`InferenceRoutingProfileRevision` recorded on the profile. A profile saved as a
draft before approval was retired publishes on its next save. Publication and
edits share a database lock, and an unchanged snapshot reuses the latest
revision, so concurrent saves publish one revision of the same configuration.
The editor of an existing profile has no Save: it writes the whole profile as
each field is left, the note once it rests, the model and the offer switch as
they are chosen, so each committed change publishes; a new profile exists
only once **Create profile** is pressed.

Running jobs retain their resolved revision; new jobs use the current one.
New jobs require an enabled, approved current profile. Explicit disablement or
deprecation and live provider/model restrictions apply to existing work
immediately.

Snapshots contain the route and curation fields, never credentials or private
job inputs. Job execution records the resolved revision and actual route rather
than assuming a profile ID alone changes the inference model. There is no
automatic vendor ranking or silent alternative route.

## Estimates and limits

Store an optional cost amount with its currency, source, unit and observation
date. Zero is a real supplied value; null clears an estimate; missing pricing
is unknown. Administrator estimates describe expectations and are separate from
authoritative provider pricing and metered usage. The UI labels them accordingly.
Guidance, intended uses, limitations, latency expectations and data handling
remain instructions for the model, not keyword-based routing rules.

The job's approved budget is a separate explicit limit. Provider metering and
the existing run-budget services enforce it; changing an estimate cannot turn
unknown or paid inference into free work.

## Evidence for recommendations

Purpose profiles describe intended work; they are separate from the simple
model picker's presentation levels. Neither a label nor a declared adapter
capability establishes measured quality. Recommendations need matched outcomes,
latency and settled cost for the intended workload, with unknowns retained.
The [28 October evidence and replay criteria](../plans/2026-10-28-agent-reliability-and-skills/model-profile-evidence.md)
record the fixed three-route baseline, local inventory gaps and the evidence
needed before quality-level claims. Exploratory notes stay outside live
profiles because saving publishes a revision.

## Verification

`api/test/inference-profile-revisions.test.ts` exercises the real owner API
against Postgres: publish on create, idempotent resaves, guidance and route
edits publishing new revisions, retained snapshots, legacy drafts publishing on
save, the member-readable offered list, and tenant isolation. The cooperation runtime tests cover resolving a pin and applying
live disablement; browser verification covers the Models editor and job details.
