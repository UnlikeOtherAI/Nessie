import { z } from 'zod/v4';
import { openEnum, u64, u32, millis, opt, list, FleetId, MachineId, PrincipalId, ProjectId, JobId, AttemptId, EnvironmentId, ReservationId, SnapshotId, Tokens, ResourceVector, EnforcementReport, Platform, PlatformSelector, Capability, IsolationLevel, PlacementChoice, CloudMode, LeaseSpec, JobPhase, MachineBlocker, JobView } from './job-schemas';
import { OptimizationHint, Warning } from './optimization-schemas';
export * from './job-schemas';
export * from './optimization-schemas';

// ------------------------------------------------------------ environments

export const Lease = z.object({
  spec: LeaseSpec,
  created_at: millis,
  last_activity_at: millis,
  lease_until: millis,
});
export type Lease = z.infer<typeof Lease>;

export const Endpoint = z.object({
  step: z.string(),
  host: z.string(),
  port: u32,
});

export const EnvironmentState = openEnum(['starting', 'ready', 'finishing', 'ended', 'quarantined']);
export type EnvironmentState = z.infer<typeof EnvironmentState>;

export const EnvironmentView = z.object({
  id: EnvironmentId,
  job_id: JobId,
  attempt_id: AttemptId,
  project_id: ProjectId,
  machine_id: MachineId,
  machine_name: z.string(),
  snapshot_id: SnapshotId,
  state: EnvironmentState,
  endpoints: z.array(Endpoint),
  lease: Lease,
  effective_deadline: millis,
  reserved: ResourceVector,
  ended_reason: opt(z.string()),
});
export type EnvironmentView = z.infer<typeof EnvironmentView>;

// ---------------------------------------------------------------- machines

export const MachineProfile = openEnum([
  'protected_workstation',
  'dedicated_builder',
  'portable_builder',
  'infrastructure_only',
  'ephemeral_cloud',
]);
export type MachineProfile = z.infer<typeof MachineProfile>;

export const DedicationRule = z.union([
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('platform'), platform: PlatformSelector }),
    z.object({ kind: z.literal('target'), target: z.string() }),
    z.object({ kind: z.literal('capability'), capability: z.string() }),
    z.object({ kind: z.literal('pool'), pool: z.string() }),
    z.object({ kind: z.literal('pinned_only') }),
  ]),
  z.looseObject({ kind: z.string() }),
]);
export type DedicationRule = z.infer<typeof DedicationRule>;

export const ReservationShare = z.union([
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('whole') }),
    z.object({
      kind: z.literal('percent'),
      cpu_percent: u32.default(0),
      memory_percent: u32.default(0),
      disk_bytes: u64.default(0),
    }),
    z.object({
      kind: z.literal('resources'),
      cpu_milli: u64.default(0),
      memory_bytes: u64.default(0),
      disk_bytes: u64.default(0),
    }),
  ]),
  z.looseObject({ kind: z.string() }),
]);
export type ReservationShare = z.infer<typeof ReservationShare>;

export const ExternalReservationView = z.object({
  id: ReservationId,
  machine_id: MachineId,
  machine_name: z.string(),
  owner_id: PrincipalId,
  owner_name: z.string(),
  share: ReservationShare,
  exclusive: z.boolean(),
  resources: ResourceVector,
  reason: z.string().default(''),
  created_at: millis,
  expires_at: opt(millis),
  released_at: opt(millis),
  release_reason: opt(z.string()),
});
export type ExternalReservationView = z.infer<typeof ExternalReservationView>;

export interface CreateReservationRequest {
  share:
    | { kind: 'whole' }
    | { kind: 'percent'; cpu_percent: number; memory_percent: number; disk_bytes?: number }
    | { kind: 'resources'; cpu_milli: number; memory_bytes: number; disk_bytes?: number };
  duration_secs?: number;
  indefinite?: boolean;
  reason?: string;
}

export interface RenewReservationRequest {
  duration_secs?: number;
  indefinite?: boolean;
}

// Loose: the policy is sent back whole on save, so fields this dashboard
// does not know must survive the round trip.
export const MachinePolicy = z.looseObject({
  revision: u64,
  profile: MachineProfile,
  accept_builds: z.boolean(),
  foreground_cpu_percent: u32,
  foreground_memory_percent: u32,
  foreground_memory_min_bytes: u64,
  available_memory_floor_bytes: u64,
  disk_free_floor_percent: u32,
  disk_free_floor_min_bytes: u64,
  max_managed: opt(ResourceVector),
  max_concurrent_attempts: opt(u32),
  low_priority: z.boolean(),
  require_ac_power: z.boolean(),
  min_battery_percent: opt(u32),
  allowed_projects: opt(z.array(ProjectId)),
  tokens: opt(Tokens),
  pools: list(z.string()),
  dedicated_to: list(DedicationRule),
  max_disconnected_secs: u64,
  cleanup_grace_secs: u64,
});
export type MachinePolicy = z.infer<typeof MachinePolicy>;

export const Hardware = z.object({
  logical_cpus: u32,
  physical_cpus: opt(u32),
  cpu_model: z.string().default(''),
  memory_bytes: u64,
  disks: list(
    z.object({
      mount: z.string(),
      total_bytes: u64,
      filesystem: z.string().default(''),
    }),
  ),
  gpus: list(z.string()),
});
export type Hardware = z.infer<typeof Hardware>;

export const Inventory = z.object({
  revision: u64,
  hardware: Hardware,
  os: z.object({
    platform: Platform,
    os_version: z.string(),
    kernel: z.string().default(''),
    hostname: z.string().default(''),
  }),
  capabilities: list(Capability),
  executors: list(
    z.object({
      isolation: IsolationLevel,
      mechanism: z.string(),
      enforcement: EnforcementReport,
    }),
  ),
  worker_version: z.string(),
});

export const PressureLevel = openEnum(['unknown', 'normal', 'warning', 'critical']);
export const ThermalState = openEnum(['unknown', 'nominal', 'fair', 'serious', 'critical']);
export const MeasurementQuality = openEnum(['good', 'degraded', 'unknown']);

export const Telemetry = z.object({
  sampled_at: millis,
  cpu_used_milli: u64,
  cpu_managed_milli: u64,
  memory_total_bytes: u64,
  memory_available_bytes: u64,
  memory_managed_bytes: u64,
  swap_used_bytes: u64,
  memory_pressure: PressureLevel,
  disk_total_bytes: u64,
  disk_free_bytes: u64,
  power: z.object({
    on_ac: opt(z.boolean()),
    battery_percent: opt(u32),
  }),
  thermal: ThermalState,
  quality: MeasurementQuality,
});
export type Telemetry = z.infer<typeof Telemetry>;

export const AvailabilityFlag = openEnum([
  'draining',
  'user_paused',
  'pressure_limited',
  'on_battery',
  'overheated',
  'disk_low',
  'sleeping',
  'stale',
  'unreachable',
  'quarantined',
  'upgrading',
  'builds_disabled',
]);
export type AvailabilityFlag = z.infer<typeof AvailabilityFlag>;

export const MachineLifecycle = openEnum(['enrolling', 'probing', 'ready', 'retired', 'revoked']);

export const LocalControl = z.object({
  paused: z.boolean(),
  draining: z.boolean(),
  boost_until: opt(millis),
});

export const ActiveAttemptView = z.object({
  attempt_id: AttemptId,
  job_id: JobId,
  project_name: z.string(),
  recipe: z.string(),
  phase: JobPhase,
  reserved: ResourceVector,
  uncertain: z.boolean(),
});
export type ActiveAttemptView = z.infer<typeof ActiveAttemptView>;

export const AdaptiveLoadView = z.object({
  cpu_scale_bps: z.number(),
  avg_cpu_used_milli: u64,
  avg_cpu_percent: z.number(),
  clean_runs: u32,
  distress_events: u32,
  last_distress_at: opt(millis),
  last_distress_reason: opt(z.string()),
});
export type AdaptiveLoadView = z.infer<typeof AdaptiveLoadView>;

export const MachineView = z.object({
  id: MachineId,
  name: z.string(),
  lifecycle: MachineLifecycle,
  connected: z.boolean(),
  flags: list(AvailabilityFlag),
  policy: MachinePolicy,
  inventory: Inventory,
  telemetry: opt(Telemetry),
  last_seen_at: opt(millis),
  local_control: LocalControl,
  managed_ceiling: ResourceVector,
  effective_budget: opt(ResourceVector),
  reserved: ResourceVector,
  enforcement: EnforcementReport,
  attempts: list(ActiveAttemptView),
  adaptive: opt(AdaptiveLoadView),
  external_reservations: list(ExternalReservationView),
  external_reserved: ResourceVector.optional(),
  external_exclusive: z.boolean().default(false),
});
export type MachineView = z.infer<typeof MachineView>;

export const FleetOverview = z.object({
  fleet_id: FleetId,
  controller_version: z.string(),
  controller_epoch: u64,
  server_time: millis,
  reconciling: z.boolean(),
  machines: z.array(MachineView),
  queued: u32,
  running: u32,
  environments: u32,
  warnings: list(Warning),
  optimization_hints: list(OptimizationHint),
});
export type FleetOverview = z.infer<typeof FleetOverview>;

/** Body of `PATCH /machines/{id}`. Absent fields are left unchanged. */
export interface UpdateMachineRequest {
  change_physical_host?: boolean;
  change_dedicated_to?: boolean;
  name?: string;
  policy?: MachinePolicy;
  drain?: boolean;
  retire?: boolean;
}

// ------------------------------------------------------------------- queue

export const QueueEntry = z.object({
  position: u32,
  waiting_ms: u64,
  job: JobView,
});
export type QueueEntry = z.infer<typeof QueueEntry>;

export const ProjectShare = z.object({
  project_id: ProjectId,
  name: z.string(),
  weight: u32,
  queued: u32,
  running: u32,
  reserved: ResourceVector,
});
export type ProjectShare = z.infer<typeof ProjectShare>;

export const QueueView = z.object({
  entries: z.array(QueueEntry),
  shares: z.array(ProjectShare),
  optimization_hints: list(OptimizationHint),
});
export type QueueView = z.infer<typeof QueueView>;

export const UnpinQueueResponse = z.object({
  unpinned: z.array(JobView),
});
export type UnpinQueueResponse = z.infer<typeof UnpinQueueResponse>;

export const CompatibilityMachine = z.object({
  id: MachineId,
  name: z.string(),
  platform: Platform,
  os_version: z.string(),
  connected: z.boolean(),
  managed_ceiling: ResourceVector,
  dedicated_to: list(DedicationRule),
});
export type CompatibilityMachine = z.infer<typeof CompatibilityMachine>;

export const CompatibilityCell = z.object({
  machine_id: MachineId,
  eligible_now: z.boolean(),
  blocker: opt(MachineBlocker),
});
export type CompatibilityCell = z.infer<typeof CompatibilityCell>;

export const JobCompatibility = z.object({
  job_id: JobId,
  project: z.string(),
  recipe: z.string(),
  phase: JobPhase,
  running_on: opt(z.string()),
  placement: PlacementChoice,
  peak: ResourceVector,
  cells: z.array(CompatibilityCell),
});
export type JobCompatibility = z.infer<typeof JobCompatibility>;

export const FleetCompatibility = z.object({
  machines: z.array(CompatibilityMachine),
  jobs: z.array(JobCompatibility),
});
export type FleetCompatibility = z.infer<typeof FleetCompatibility>;

// --------------------------------------------------- identity and projects

export const Role = openEnum(['viewer', 'developer', 'admin']);
export type Role = z.infer<typeof Role>;

export const WhoAmI = z.object({
  fleet_id: FleetId,
  principal_id: PrincipalId,
  name: z.string(),
  role: Role,
});
export type WhoAmI = z.infer<typeof WhoAmI>;

export interface CreateTokenRequest {
  name: string;
  role: Role;
}

export const TokenResponse = z.object({
  principal_id: PrincipalId,
  token: z.string().min(1),
});
export type TokenResponse = z.infer<typeof TokenResponse>;

export interface CreatePairingCodeRequest {
  profile: MachineProfile;
  ttl_secs?: number;
}

export const PairingCodeResponse = z.object({
  code: z.string().min(1),
  expires_at: millis,
  enrollment: z.string().min(1),
});
export type PairingCodeResponse = z.infer<typeof PairingCodeResponse>;

// Loose for the same reason as `MachinePolicy`: it is sent back whole.
export const ProjectPolicy = z.looseObject({
  weight: u32,
  max_concurrent_attempts: opt(u32),
  max_environments: opt(u32),
  cloud: CloudMode.default('existing_only'),
  source_lan_only: z.boolean().default(false),
  allow_urgent: z.boolean().default(false),
});
export type ProjectPolicy = z.infer<typeof ProjectPolicy>;

export const ProjectView = z.object({
  id: ProjectId,
  name: z.string(),
  policy: ProjectPolicy,
  created_at: millis,
});
export type ProjectView = z.infer<typeof ProjectView>;

// ------------------------------------------------------------------ events

export const EntityKind = openEnum([
  'fleet',
  'machine',
  'project',
  'snapshot',
  'job',
  'attempt',
  'environment',
  'reservation',
  'cloud',
]);

export const EventRecord = z.object({
  seq: u64,
  at: millis,
  entity: EntityKind,
  entity_id: z.string(),
  kind: z.string(),
  job_id: opt(JobId),
  data: z.unknown().optional(),
});
export type EventRecord = z.infer<typeof EventRecord>;

// ------------------------------------------------------------------ errors

export const ApiErrorBody = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});
