# Curated model profiles

The existing Models settings surface owns profile curation. Its suggested
Discovery, Planning, Production, Visual and Review entries are editable
starting points, not mandatory roles or a classifier of permitted work.
The Designer discovers eligible profiles; a job's chat details and Sub-agents
view show the selected route, revision and guidance.

Use `InferenceRoutingProfile` and the existing owner-only
`/api/inference/routing-profiles` routes. There is no second provider catalogue
or credential store. A profile describes suitability; it cannot grant tools,
create model capabilities or authorize use of a person's subscription.
The first cooperation implementation executes single-stage executor profiles.
Legacy multistage definitions remain readable without being advertised as
executable cooperation routes.

## Publication and running work

Creating a profile saves a draft. Approval publishes an immutable
`InferenceRoutingProfileRevision` and records its ID on the profile. Publication
and edits share a database lock so concurrent approval retries publish one
revision of the same configuration.

Editing an approved profile's name, guidance or estimate publishes a new
revision for future jobs. Running jobs retain their resolved revision.
Changing the route or other material routing configuration returns the mutable
profile to draft until the administrator approves it; its previous published
revision stays available to already approved work. New jobs require an enabled,
approved current profile. Explicit disablement or deprecation and live
provider/model restrictions apply to existing work immediately.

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

## Verification

`api/test/inference-profile-revisions.test.ts` exercises the real owner API
against Postgres: concurrent publication, guidance edits, unchanged JSONB route
graphs, retained snapshots, route reapproval, zero/cleared estimates and tenant
isolation. The cooperation runtime tests cover resolving a pin and applying
live disablement; browser verification covers the Models editor and job details.
