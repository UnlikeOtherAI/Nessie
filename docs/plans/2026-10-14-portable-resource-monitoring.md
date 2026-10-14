# Portable resource monitoring for Nessie

Status: source and live-host audit complete; implementation and external hosting
are not deployed. This is the setup proposal, not evidence of an operating dashboard.

The current greenfield Hetzner deployment is the **staging baseline** for this
work. Future production must inherit the instrumentation, collector contract,
dashboards and alerts without inheriting that host's addresses, names or capacity
assumptions. Existing `prod` filenames describe the hosted deployment recipe;
they do not establish the environment of a telemetry stream.

## Outcome and recommendation

An authenticated external Grafana page answers: which service, API operation or
background workload consumes resources; which dependency makes it wait; and
whether isolating that workload would improve capacity or reliability.

Use OpenTelemetry for application metrics and traces, Prometheus-compatible
host/container/database metrics, and Pyroscope for continuous Node.js profiling.
Grafana Alloy collects and forwards these signals to an independent monitoring
backend. Grafana Cloud is the recommended initial backend; a separately hosted
Grafana/Prometheus-compatible store, Tempo, Loki and Pyroscope is the alternative.
Do not place the only dashboard or its only storage on the application host.

Target 15-second metric collection, 10–15-second dashboard refresh and measured
metric freshness below 30 seconds in normal operation. Initially allow up to two
minutes for profiles. These are acceptance targets, not guaranteed vendor latency.
Show last observation time and missing-data state on the page. Historical views
must survive application restarts and show release markers.

## What exists and what is missing

Source audited at `9b5446a0e`; the inspected hosted app image was `f6d3ccbe4`.
The live observations therefore do not prove that every current source change
was deployed. No live configuration or application data was changed in the audit.

| Area | Existing source/evidence | Missing capability |
| --- | --- | --- |
| API | Fastify composition in `api/src/index.ts`, routes in `api/src/register-api-routes.ts` | Per-route metrics, spans, runtime metrics and CPU/heap profiles |
| Health | `api/src/routes/health.ts`, `api/src/services/ops-health.ts` | Continuous export, retention and alert evaluation outside Nessie |
| Agent runs | `worker/src/run/execute/run-timing.ts`, `run-timing-stages.ts`; read by `api/src/services/run-timing-summary.ts` | Live metrics, trace correlation and resource attribution; current durations are wall time |
| Queue | `packages/runtime/src/queue.ts`, `queue-subscription.ts`; PostgreSQL `queue_jobs` | Depth/age by bounded topic, active work, retries, causal links and missing-worker alerts |
| Database | Prisma singleton in `packages/db/src/index.ts`; `pg` pool factory in `packages/runtime/src/db.ts` | Both client paths traced; pool pressure, locks and query fingerprint statistics |
| API housekeeping | `api/src/services/api-maintenance.ts` | Named background-operation metrics/profiles, independent of HTTP requests |
| Worker housekeeping | `worker/src/worker-sweeps.ts` and domain sweep owners | Named work metrics/profiles and execution time separate from waiting |
| Browser diagnostics | Sentry integration documented in `docs/standards/build-and-release.md` | Backend resource attribution; browser error reporting does not supply it |
| Deployment | `infrastructure/compose/docker-compose.prod.yml`, blue-green rollout | Collector lifecycle, label-based discovery across replicas and environments |

The existing `/api/ops/health` response contains dead-job exception text and
mail subjects. Do not scrape or ship that response to implement metrics. Reuse
its underlying facts through dedicated aggregate queries with no content fields.

### Staging snapshot, 2026-10-14 13:47:27 UTC

Read-only commands were `docker ps`, `docker stats --no-stream`, `free`, `df`,
and PostgreSQL extension/configuration/activity reads. No query text was collected.

| Observation | Value |
| --- | --- |
| Host | 8 logical CPUs; 15,608 MiB RAM; 2,247 MiB available |
| Swap | 4,095 MiB used out of 4,095 MiB |
| Root filesystem | 57% used |
| Nessie API | 59.88% Docker CPU (about 0.60 cores); 1.59 GiB memory |
| Nessie worker | 1.57% Docker CPU; 298.4 MiB memory |
| Nessie Postgres | 10.39% Docker CPU; 2.943 GiB memory |
| Separate shared Postgres | 234.81% Docker CPU (about 2.35 cores); 832.1 MiB memory |
| Nessie Postgres query statistics | `shared_preload_libraries` empty; `pg_stat_statements` absent |

These are individual samples, not averages, peaks, benchmarks or evidence for
production sizing. Occupied swap alone does not prove current swap thrashing;
collect swap-in/out rates and pressure. The other Postgres instance demonstrates
why host competition must be visible separately from Nessie's consumption.

## Portable collection contract

Application code emits to a configured local collector over OTLP. Backend
credentials belong to the collector's secret store, never the browser or source.
Metrics/profile endpoints, where needed, are private monitoring interfaces and
are not routed through the public API proxy. Export is asynchronous and bounded;
an unavailable collector must not delay or fail a request or job.

| Identity/configuration | Contract |
| --- | --- |
| `service.namespace` | `nessie` |
| `service.name` | Stable logical names such as `nessie-api`, `nessie-worker`, optional `nessie-gateway` |
| `deployment.environment.name` | Explicit `local`, `staging` or `production`; never inferred from a hostname or Compose filename |
| `service.version` | Deployed Git revision |
| `service.instance.id` | Unique running instance; not the logical service name |
| Deployment identity | Explicit deployment/cluster and region, independent of provider |
| Export configuration | Environment-specific endpoint, TLS trust and secret references |
| Backend mapping | Normalize these identities consistently across metrics, traces, logs and profiles; dashboards use one documented mapping |

For today's Linux Docker deployment, use host metrics and cAdvisor-compatible
container metrics plus Docker discovery/relabeling. Discover each API replica,
including both sides of a blue-green transition; scraping one round-robin alias
cannot produce valid per-process counter histories. Select logical service labels
instead of generated names such as `compose-nessie-api-5`.

On Kubernetes, replace the discovery/host adapter with a DaemonSet and platform
metrics. On managed/serverless compute, use provider metrics and supported runtime
profilers; Docker/eBPF host access may be unavailable. App instrumentation,
operation names and dashboard definitions remain the same; unsupported signals
must be marked unavailable, not zero.

Keep staging and production write credentials and data-source access separate.
An environment label is a query dimension, not an authorization boundary. Reuse
dashboard definitions with provisioned data-source references and environment
filters; no production configuration should depend on the staging server.

## Measuring parts of the API correctly

1. Add one shared observability package with explicit startup/shutdown. Initialize
   instrumentation before importing Fastify, Prisma or instrumented clients in
   the built ESM entry points. Cover standalone and embedded-worker modes without
   double-registering process metrics or profilers.
2. At Fastify request boundaries, record request count, errors, active requests,
   duration histograms and bytes using the registered route template and method.
   Include authentication failures, aborts and bounded `unmatched` routes.
   Instrument WebSocket/SSE activity separately: connection lifetime is not
   ordinary request latency.
3. Add named spans/operation contexts at existing business boundaries for search,
   knowledge ingestion, spreadsheet work, uploads/thumbnail generation, connector
   synchronization and API maintenance. Requests and background callbacks must
   both have owners. Do not label every operation simply `api`.
4. Trace both Prisma and direct `pg` calls, including pool acquisition separately
   from execution where supported. Add sanitized outbound dependency spans for
   UOA, Ledger/model providers, object storage and external connectors.
5. Instrument queue enqueue/claim/handler/settle boundaries. Propagate bounded
   trace context in an explicitly versioned metadata contract, preserving existing
   domain payloads, fencing and retry semantics. Long-delayed/retried work should
   use causal links rather than one indefinitely open request span.
6. Reuse existing run/invocation/tool timing seams. Keep model waiting, queue
   waiting, local work and tool execution distinct. Parallel tool durations may
   exceed wall time; never sum overlapping spans and call the result CPU time.
7. Add continuous CPU and sampled heap profiles with stable operation labels
   where supported. Validate concurrent-request isolation before attributing
   profiles to routes. Preserve the unattributed/runtime/GC category.

Do **not** use `process.cpuUsage()` or `process.memoryUsage()` before/after an
asynchronous request as its resource usage: concurrent requests share the process.
Service CPU/RSS is measured directly; code/operation CPU is sampled profiling
evidence. Heap allocation and retained memory are different measurements, and
precise retained memory per HTTP route may not be available. Label estimates and
coverage rather than inventing percentages that sum to 100%.

The current Node.js Pyroscope SDK documents CPU, wall and heap profiling, but the
span-profile support matrix does not include Node.js. Start with service/time and
validated operation-label correlation, not a promise of exact per-trace CPU.

### First code boundaries to inspect with the data

| Workload | Instrumentation homes | Decision supported |
| --- | --- | --- |
| Search and embeddings | `api/src/services/message-search.ts`, `search-query-embedding.ts`; `packages/knowledge/src/native-search*.ts`, `embedding-job.ts` | Separate DB/vector time, embedding-provider wait and local processing |
| Files and thumbnails | `api/src/routes/uploads.ts`; `packages/runtime/src/files/`; `worker/src/control/attachment-thumbnail.ts` | Identify transfer, storage wait and image/PDF processing pressure |
| Spreadsheets | `packages/knowledge/src/spreadsheet/`; `packages/spreadsheet/src/`; `worker/src/control/spreadsheet-{import,compact}.ts` | Measure calculation, serialization and model-cache memory; some heavy work already runs in workers |
| Mail, synchronization and scheduled work | Worker subscription modules, domain controls and sweep owners | Identify workloads needing independent concurrency or worker pools |
| Agent execution | `worker/src/run/execute/`, existing run/invocation/tool receipts | Distinguish orchestration overhead from remote inference/tool waiting |

These are coverage priorities, not a measured list of services to extract.

## Database and queue collection

Collect connections/max connections, active/waiting queries, locks, transaction
rate, cache activity, temporary bytes, disk I/O and database size. Enable
`pg_stat_statements` through deployment configuration and a controlled database
restart; PostgreSQL requires preloading it. Use a dedicated restricted monitoring
role and do not publish raw SQL or parameters. Query duration is not query CPU.

Collect ready queue depth and oldest **runnable** pending age by bounded topic;
future scheduled jobs are not backlog. Track processing age, attempts, dead-job
growth and worker heartbeat age separately. Aggregate with timeouts, nonoverlap
and an initial 30–60-second interval; inspect query plans before enabling.
Do not scan all retained completed jobs every 15 seconds. Missing/failed reads
must report stale/unknown rather than an empty healthy queue.

## External page and alerts

One operator landing page, provisioned from the repository, provides:

- Environment, release and time selectors, telemetry freshness and external
  availability; navigation to all drill-downs from this page.
- Host capacity/pressure and service rankings by CPU cores, memory and I/O rates.
  Keep shared-host neighbors distinct from Nessie-owned services.
- API operations ranked separately by traffic, aggregate elapsed request time,
  p95/p99, errors and sampled CPU. Aggregate elapsed time is a concurrency/load
  signal, not compute cost.
- Worker topics, oldest ready job, retries, heartbeat and operation profiles.
- Database pressure and query fingerprints, plus external dependency latency.
- Links from a selected service/operation/time window into traces and profiles.
  Exact trace-to-profile links appear only where the runtime supports them.

Provision dashboard JSON, alert rules and data-source bindings in Git. Use
authenticated operator access; if UOA SSO is selected, use its existing identity
authority and membership rather than inventing Nessie monitoring accounts.
The dashboard is an external operator surface, not customer billing or a
member-facing screen. Document its URL in the deployment runbook as the entry point.

Start alerting on sustained CPU throttling/pressure, available memory and swap
activity, disk headroom, error-rate/latency regressions, growing runnable backlog,
missing worker heartbeat and exporter drops/stale telemetry. Thresholds and
durations are configurable per environment and route/job SLO. External probes
must run outside the app host. An absent time series is not a zero-value success.
Provision notification routing after an operator destination is supplied; do not
create a page that silently has no working alert delivery.

## Cost, data boundaries and transfer

Metric labels are bounded: environment, service, instance, route template,
method, outcome and controlled operation/topic. No person, organisation, team,
run/job IDs, full URLs, prompts, document names or SQL text in metric labels.
Trace/run IDs may be restricted trace attributes where needed for correlation.
Redact at source and again at the collector; do not ingest current raw logs by
default. Start with explicitly sanitized diagnostic events.

Count all requests/jobs in application metrics independently of trace sampling.
Start with a bounded staging sample, measure ingestion volume and overhead, then
choose production sampling and retention. Tail sampling can retain slow/error
traces only among data that reaches the collector; prior head sampling or queue
drops cannot be recovered. Monitor the collector's own CPU, memory, queues,
retries and rejected/dropped telemetry. Use bounded persistent queues where
appropriate, outside worktrees, with independent disk budgets.

Container collection requires elevated host access: a read-only mount of the
Docker socket is not read-only Docker API authorization. Limit this privilege to
the host collector and never expose it to the application or internet. Pin
collector/profiler versions and validate the actual Linux host adapter; Docker
Desktop does not demonstrate physical Windows host coverage.

For a transfer, deploy the same app images and monitoring definitions, provide
new environment/deployment identity and backend secret references, then verify
fresh metrics, trace continuity, profile symbols and alert routing before
switching traffic. Historical telemetry stays in the external backend; do not
relabel staging history as production. If the backend itself changes, export
configuration and arrange historical access separately: protocol portability
does not automatically migrate stored telemetry.

## Delivery order and acceptance

| Step | Deliverable | Required evidence |
| --- | --- | --- |
| 1 | External backend, portable host/container collector and provisioned overview | Fresh staging data; replica replacement discovered; dashboard survives app-host loss |
| 2 | Shared runtime, Fastify, DB/dependency and queue instrumentation | Real built Node ESM app emits correlated traces and unsampled metrics; errors/aborts/concurrent requests tested |
| 3 | CPU/heap profiling and named domain operation coverage | CPU-heavy, DB-waiting, remote-waiting and allocating synthetic paths are distinguishable; profiler overhead measured |
| 4 | DB query statistics, queue aggregates and alerts | Query-plan/timeout checks; future work excluded from backlog; stale data visible; notification delivery verified |
| 5 | Independent-environment rehearsal | Same images and definitions deployed on another environment by changing configuration; no staging address dependency |

Run focused package checks and rendered Grafana flows on Maxis/Fedora according
to the repository's test policy. Test exporter outage, queue saturation and
shutdown with bounded flush: application requests/jobs must continue. Canary
instrumentation in staging, compare throughput/p95/resource use with it disabled,
and set the overhead budget from that evidence before production.

Do not mark this work complete when a collector merely starts. Completion is an
authenticated working URL, fresh signals at each intended layer, supported
drill-downs, verified alert delivery and a successful environment-transfer test.

No service extraction is justified yet. After representative workload tests and
a useful baseline, compare total resource share, per-operation demand, peak
contention, failure isolation and scale needs. Optimize a bad query first; use a
separate worker pool when concurrency isolation is sufficient; extract a service
when the boundary and operational benefit justify network/data ownership costs.

## Inputs still required

- Grafana Cloud stack/account or independent monitoring host and access route.
- Backend region, retention/budget and staging/production access separation.
- Operator alert destination and the eventual production hosting model.

Instrumentation can be prepared before production hosting is chosen. A live
external URL cannot be honestly delivered until its backend and access exist.
Install credentials through the existing secret mechanism, not chat or Git.

## Primary references checked on 2026-10-14

- [OpenTelemetry signals](https://opentelemetry.io/docs/concepts/signals/) and [collector resilience](https://opentelemetry.io/docs/collector/resiliency/).
- [Grafana observability](https://grafana.com/docs/grafana-cloud/learn-and-build/get-started/learn/) and [Alloy container collection](https://grafana.com/docs/alloy/latest/reference/components/prometheus/prometheus.exporter.cadvisor/).
- [Pyroscope Node.js setup](https://grafana.com/docs/pyroscope/latest/configure-client/language-sdks/nodejs/) and [supported profile types/correlation](https://grafana.com/docs/pyroscope/latest/configure-client/profile-types/).
- [Prisma v6 tracing](https://www.prisma.io/docs/orm/v6/prisma-client/observability-and-logging/opentelemetry-tracing) and [PostgreSQL query statistics](https://www.postgresql.org/docs/17/pgstatstatements.html).
