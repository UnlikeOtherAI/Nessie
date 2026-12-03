# Independent run admission

Apply the admission migrations as part of the server upgrade. The database
sets the cutoff when the queue and task-attempt write fences are installed.
Already committed work keeps its persisted launch evidence. Drain old API
writers and worker executors during the switch so they finish in-flight
transactions before the fence is applied. Bring the upgraded API and worker
back together. A writer on the previous release cannot mint a new execution
job or task-set attempt after the fence.

The current writers use a one-use permit tied to the physical run and its
write path. The permit is consumed in the same transaction as the execution
job or direct attempt. Recovery requires fresh permission to insert a job
for the same run. Compare mode records denials and grants permits for
observation on the current release. Compare admissions cannot authorize
descendants. Set `NESSIE_INDEPENDENT_RUN_ADMISSION_MODE=compare` only during
an explicit comparison. Restart all writers to return to enforcement.

Run the `@nessie/db` suite through Builderella with a migrated isolated
Postgres database. The focused admission regressions cover direct writes,
ordinary chat ingress, old queue evidence, same-team causal lineage and
generation changes to earlier contributors in a drained batch. A child inherits the
delivery IDs of its admitted parent. Pausing that rule also stops unstarted
descendants of a specialist, handoff or workflow, including later retries.

## Admission latency

To measure the database decision, admit a fresh interval-trigger delivery and
run in one transaction. Time only `assertRunAdmission`, after creating both
rows. Alternate PostgreSQL session JIT on and off so the measured difference
does not depend on the order of the samples.

On an isolated PostgreSQL 16 database on Maxis, three admissions with JIT on
took 8.7–11.3 seconds before the query was split. With the bounded database
functions they took 7.8–18.6 milliseconds. The same three admissions with
session JIT off took 5.8–9.7 milliseconds after the change. The functions set
JIT locally. Other database queries keep their existing settings. These timings
cover one scheduled recipient and exclude queue wait, inference and delivery.
