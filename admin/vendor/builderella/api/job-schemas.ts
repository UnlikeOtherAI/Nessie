import { z } from 'zod/v4';
import { CacheMount, CacheStatus, OptimizationHint, Warning } from './optimization-schemas';

// Zod schemas mirroring the wire types in `crates/bella-core/src`. Every
// response is parsed with one of these before anything is rendered, so a
// change in a serialized shape fails with a visible error instead of showing
// wrong data.
//
// Three deliberate leniencies, matching how serde reads the same JSON:
// * unknown object keys are ignored (a newer server may add fields);
// * enum fields accept any string, so a value added by a newer server is
//   shown as-is instead of failing the whole response;
// * a tagged union with an unrecognised `type` becomes `{ type: 'unknown' }`.
// A missing required field, a wrong type or a known variant with the wrong
// shape is always an error.


/** A known set of strings that a newer server may extend. */
export type Open<T extends string> = T | (string & {});

export function openEnum<const T extends readonly [string, ...string[]]>(known: T) {
  const schema = z.string() as unknown as z.ZodType<Open<T[number]>, Open<T[number]>>;
  return Object.assign(schema, { known });
}

// Rust `u64`. Values above 2^53 lose precision in JavaScript; the only one
// the API sends is `u64::MAX` meaning "no limit" (see `isUnlimited`).
export const u64 = z.number().nonnegative();
export const u32 = z.number().int().nonnegative();
const i32 = z.number().int();
export const millis = u64;

/** Rust `Option<T>`: absent, or `null` from a serializer that writes it. */
export const opt = <T extends z.ZodType>(schema: T) => schema.nullish();
/** Rust `Vec<T>` with `#[serde(default)]`. */
export const list = <T extends z.ZodType>(schema: T) => z.array(schema).default([]);

const id = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-9a-f]{32}$`), `expected a ${prefix}_ identifier`);

export const FleetId = id('flt');
export const MachineId = id('mch');
export const PrincipalId = id('prn');
export const ProjectId = id('prj');
const SessionId = id('ses');
export const JobId = id('job');
export const AttemptId = id('att');
export const EnvironmentId = id('env');
export const ReservationId = id('rsv');
const ArtifactId = id('art');
const Digest = z.string().regex(/^[0-9a-f]{64}$/, 'expected a sha-256 digest');
export const SnapshotId = Digest;

/** The fallback arm of a tagged union: an unrecognised `type`, kept by name. */
const unknownVariant = (known: readonly string[]) =>
  z
    .looseObject({ type: z.string() })
    .refine((v) => !known.includes(v.type), { message: 'known variant with an unexpected shape' })
    .transform((v) => ({ type: 'unknown' as const, raw: v.type }));

// --------------------------------------------------------------- resources

export const Tokens = z.record(z.string(), u64);

export const ResourceVector = z.looseObject({
  cpu_milli: u64.default(0),
  memory_bytes: u64.default(0),
  disk_bytes: u64.default(0),
  tokens: opt(Tokens),
});
export type ResourceVector = z.infer<typeof ResourceVector>;

export const ResourceEnvelope = z.object({
  initial: ResourceVector,
  peak: ResourceVector,
  maximum: ResourceVector,
});

export const Enforcement = openEnum(['none', 'advisory', 'bounded_guest', 'hard']);
export type Enforcement = z.infer<typeof Enforcement>;

export const EnforcementReport = z.object({
  cpu: Enforcement,
  memory: Enforcement,
  process_tree: Enforcement,
  process_count: Enforcement,
  disk: Enforcement,
  verified: z.boolean(),
  notes: list(z.string()),
});
export type EnforcementReport = z.infer<typeof EnforcementReport>;

// ---------------------------------------------------------------- platform

export const Os = openEnum(['linux', 'windows', 'macos']);
export const Arch = openEnum(['x86_64', 'aarch64']);
export const Platform = z.object({ os: Os, arch: Arch });
export type Platform = z.infer<typeof Platform>;

export const PlatformSelector = z.object({
  os: opt(Os),
  arch: opt(Arch),
  os_version: opt(z.string()),
});
export type PlatformSelector = z.infer<typeof PlatformSelector>;

export const CapabilityState = openEnum([
  'installed',
  'missing',
  'unhealthy',
  'occupied',
  'unauthorized',
  'unverified',
]);

export const Capability = z.object({
  name: z.string(),
  version: opt(z.string()),
  state: CapabilityState,
  attributes: opt(z.record(z.string(), z.string())),
});

export const CapabilityRequirement = z.object({
  name: z.string(),
  version: opt(z.string()),
  attributes: opt(z.record(z.string(), z.string())),
});

export const IsolationLevel = openEnum(['native', 'container', 'vm']);

export const Compatibility = z.object({
  build_hosts: list(PlatformSelector),
  artifact_target: opt(z.string()),
  test_runtime: opt(PlatformSelector),
  requires: list(CapabilityRequirement),
  isolation: IsolationLevel.default('native'),
});
export type Compatibility = z.infer<typeof Compatibility>;

export const PlacementChoice = z.union([
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('any') }),
    z.object({ type: z.literal('prefer'), platform: PlatformSelector }),
    z.object({ type: z.literal('require'), platform: PlatformSelector }),
    z.object({ type: z.literal('machine'), machine: z.string() }),
    z.object({ type: z.literal('pool'), pool: z.string() }),
  ]),
  unknownVariant(['any', 'prefer', 'require', 'machine', 'pool']),
]);
export type PlacementChoice = z.infer<typeof PlacementChoice>;

// -------------------------------------------------------------------- jobs

export const Priority = openEnum(['maintenance', 'background', 'normal', 'interactive', 'urgent']);
export type Priority = z.infer<typeof Priority>;
export const RetryClass = openEnum(['pure', 'isolated_side_effects', 'external_side_effects']);
export const CloudMode = openEnum(['existing_only', 'manual', 'auto_overflow', 'hybrid']);
export type CloudMode = z.infer<typeof CloudMode>;
export const StepKind = openEnum(['task', 'service', 'test', 'cleanup']);

export const CommandSpec = z.union([
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('argv'), argv: z.array(z.string()) }),
    z.object({ type: z.literal('shell'), script: z.string(), shell: opt(z.array(z.string())) }),
  ]),
  unknownVariant(['argv', 'shell']),
]);
export type CommandSpec = z.infer<typeof CommandSpec>;

export const ReadinessProbe = z.union([
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('tcp'), port: u32 }),
    z.object({
      type: z.literal('http'),
      port: u32,
      path: z.string().default(''),
      status: opt(u32),
    }),
    z.object({ type: z.literal('log_line'), contains: z.string() }),
    z.object({ type: z.literal('command'), command: CommandSpec }),
  ]),
  unknownVariant(['tcp', 'http', 'log_line', 'command']),
]);

export const Readiness = z.object({
  probe: ReadinessProbe,
  timeout_secs: u64,
  interval_ms: u64.default(500),
});

export const StepSpec = z.object({
  name: z.string(),
  kind: StepKind.default('task'),
  command: CommandSpec,
  cwd: opt(z.string()),
  env: opt(z.record(z.string(), z.string())),
  depends_on: list(z.string()),
  readiness: opt(Readiness),
  timeout_secs: opt(u64),
  resources: opt(ResourceVector),
  ports: list(u32),
});
export type StepSpec = z.infer<typeof StepSpec>;

export const OutputSpec = z.object({
  artifacts: list(z.string()),
  test_reports: list(z.string()),
  max_log_bytes: u64,
  max_artifact_bytes: u64,
});

export const LeaseSpec = z.object({
  idle_timeout_secs: u64,
  lease_secs: u64,
  max_lifetime_secs: u64,
});
export type LeaseSpec = z.infer<typeof LeaseSpec>;

export const JobSpec = z.object({
  recipe: z.string(),
  recipe_digest: Digest,
  steps: z.array(StepSpec),
  envelope: ResourceEnvelope,
  compatibility: Compatibility.default({
    build_hosts: [],
    requires: [],
    isolation: 'native',
  }),
  placement: PlacementChoice.default({ type: 'any' }),
  priority: Priority.default('normal'),
  retry_class: RetryClass.default('pure'),
  max_attempts: u32,
  timeout_secs: u64,
  cleanup_timeout_secs: u64,
  cloud: CloudMode.default('existing_only'),
  source_lan_only: z.boolean().default(false),
  outputs: opt(OutputSpec),
  environment: opt(LeaseSpec),
  env: opt(z.record(z.string(), z.string())),
  caches: list(CacheMount),
  disconnected_continuation_secs: u64.default(0),
  parallelism: opt(u32),
});
export type JobSpec = z.infer<typeof JobSpec>;

export const JobPhase = openEnum([
  'capturing',
  'queued',
  'offered',
  'preparing',
  'executing',
  'collecting',
  'cleaning',
  'finished',
  'quarantined',
]);
export type JobPhase = z.infer<typeof JobPhase>;

export const Outcome = z.union([
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('succeeded') }),
    z.object({ type: z.literal('failed'), step: opt(z.string()), exit_code: opt(i32) }),
    z.object({ type: z.literal('cancelled') }),
    z.object({ type: z.literal('timed_out'), step: opt(z.string()) }),
    z.object({ type: z.literal('resource_exhausted'), detail: z.string() }),
    z.object({ type: z.literal('infra_interrupted'), detail: z.string() }),
    z.object({ type: z.literal('rejected'), detail: z.string() }),
  ]),
  unknownVariant([
    'succeeded',
    'failed',
    'cancelled',
    'timed_out',
    'resource_exhausted',
    'infra_interrupted',
    'rejected',
  ]),
]);
export type Outcome = z.infer<typeof Outcome>;

export const CleanupState = openEnum([
  'not_started',
  'requested',
  'worker_acknowledged',
  'processes_stopped',
  'cleanup_complete',
  'released',
  'quarantined',
]);
export type CleanupState = z.infer<typeof CleanupState>;

export const QueueReasonCode = openEnum([
  'schedulable',
  'waiting_for_capacity',
  'no_compatible_machine',
  'wrong_platform',
  'missing_capability',
  'machine_too_small',
  'foreground_protection',
  'external_reservation',
  'memory_pressure',
  'disk_low',
  'stale_telemetry',
  'machine_unreachable',
  'machine_paused',
  'machine_draining',
  'on_battery',
  'overheated',
  'machine_upgrading',
  'builds_disabled',
  'project_not_allowed',
  'machine_concurrency_limit',
  'project_concurrency_limit',
  'environment_quota',
  'placement_constraint',
  'fair_share',
  'reserved_for_older_job',
  'previous_attempt_unresolved',
  'cleanup_pending',
  'quarantined',
  'snapshot_unavailable',
  'source_lan_only',
  'cloud_manual_only',
  'controller_reconciling',
  'offer_rejected',
]);
export type QueueReasonCode = z.infer<typeof QueueReasonCode>;

export const MachineBlocker = z.object({
  machine: z.string(),
  code: QueueReasonCode,
  message: z.string(),
  permanent: z.boolean(),
});
export type MachineBlocker = z.infer<typeof MachineBlocker>;

export const QueueReason = z.object({
  code: QueueReasonCode,
  message: z.string(),
  blockers: list(MachineBlocker),
});
export type QueueReason = z.infer<typeof QueueReason>;

export const StepState = openEnum([
  'pending',
  'running',
  'ready',
  'succeeded',
  'failed',
  'timed_out',
  'skipped',
  'stopped',
]);
export type StepState = z.infer<typeof StepState>;

export const UsageSummary = z.object({
  cpu_time_ms: u64,
  memory_current_bytes: u64,
  memory_peak_bytes: u64,
  processes: u32,
  disk_bytes: u64,
  warm_caches: list(z.string()),
  cold_caches: list(z.string()),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

export const SessionInfo = z.object({
  id: SessionId,
  label: opt(z.string()),
  agent: opt(z.string()),
  origin_machine: opt(z.string()),
  thread_ref: opt(z.string()),
});
export type SessionInfo = z.infer<typeof SessionInfo>;

export const StepView = z.object({
  name: z.string(),
  kind: StepKind,
  state: StepState,
  exit_code: opt(i32),
  started_at: opt(millis),
  finished_at: opt(millis),
});
export type StepView = z.infer<typeof StepView>;

export const AttemptView = z.object({
  id: AttemptId,
  generation: u32,
  machine_id: MachineId,
  machine_name: z.string(),
  phase: JobPhase,
  outcome: opt(Outcome),
  cleanup: CleanupState,
  uncertain: z.boolean(),
  start_committed: z.boolean(),
  reserved: ResourceVector,
  usage: opt(UsageSummary),
  offered_at: millis,
  started_at: opt(millis),
  exited_at: opt(millis),
  released_at: opt(millis),
  quarantine_reason: opt(z.string()),
  steps: list(StepView),
});
export type AttemptView = z.infer<typeof AttemptView>;

export const JobView = z.object({
  id: JobId,
  project_id: ProjectId,
  project_name: z.string(),
  principal_id: PrincipalId,
  session: opt(SessionInfo),
  snapshot_id: SnapshotId,
  recipe: z.string(),
  priority: Priority,
  phase: JobPhase,
  outcome: opt(Outcome),
  cleanup: CleanupState,
  cancel_requested: z.boolean(),
  warnings: list(Warning),
  cache_status: opt(CacheStatus),
  optimization_hints: list(OptimizationHint),
  queue_reason: opt(QueueReason),
  envelope: ResourceEnvelope,
  created_at: millis,
  updated_at: millis,
  attempts: list(AttemptView),
  environment_id: opt(EnvironmentId),
  last_event: u64,
  spec: opt(JobSpec),
});
export type JobView = z.infer<typeof JobView>;

export const LogStream = openEnum(['stdout', 'stderr', 'system']);

export const LogEntry = z.object({
  step: z.string(),
  stream: LogStream,
  text: z.string(),
});
export type LogEntry = z.infer<typeof LogEntry>;

export const LogPage = z.object({
  entries: z.array(LogEntry),
  next_cursor: z.string(),
  truncated: z.boolean(),
  complete: z.boolean(),
});
export type LogPage = z.infer<typeof LogPage>;

export const ArtifactKind = openEnum(['artifact', 'test_report']);

export const ArtifactView = z.object({
  id: ArtifactId,
  job_id: JobId,
  attempt_id: AttemptId,
  snapshot_id: SnapshotId,
  path: z.string(),
  kind: ArtifactKind,
  digest: Digest,
  size: u64,
});
export type ArtifactView = z.infer<typeof ArtifactView>;
