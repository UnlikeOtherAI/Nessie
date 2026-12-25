import { z } from 'zod/v4';

type Open<T extends string> = T | (string & {});
function openEnum<const T extends readonly [string, ...string[]]>(known: T) {
  const schema = z.string() as unknown as z.ZodType<Open<T[number]>, Open<T[number]>>;
  return Object.assign(schema, { known });
}
const opt = <T extends z.ZodType>(schema: T) => schema.nullish();
const list = <T extends z.ZodType>(schema: T) => z.array(schema).default([]);
const JobId = z.string().regex(/^job_[0-9a-f]{32}$/, 'expected a job_ identifier');

export const CacheScope = openEnum(['recipe', 'project']);
export type CacheScope = z.infer<typeof CacheScope>;

export const CacheMount = z.object({
  name: z.string(),
  path: z.string(),
  scope: CacheScope.default('recipe'),
});
export type CacheMount = z.infer<typeof CacheMount>;

export const CacheStatus = openEnum([
  'result_hit',
  'shared_running',
  'warm_cache',
  'cold_cache',
  'result_cacheable',
  'uncached',
]);
export type CacheStatus = z.infer<typeof CacheStatus>;

export const OptimizationSeverity = openEnum(['info', 'warning']);
export type OptimizationSeverity = z.infer<typeof OptimizationSeverity>;

export const OptimizationCode = openEnum([
  'uncached_build',
  'cold_cache_prime',
  'overreserved_memory',
  'overreserved_cpu',
  'single_host_pin',
  'ad_hoc_heavy_job',
  'project_queue_backlog',
]);
export type OptimizationCode = z.infer<typeof OptimizationCode>;

export const OptimizationHint = z.object({
  code: OptimizationCode,
  severity: OptimizationSeverity,
  title: z.string(),
  message: z.string(),
  action: opt(z.string()),
  related_jobs: list(JobId),
});
export type OptimizationHint = z.infer<typeof OptimizationHint>;

export const WarningCode = openEnum([
  'never_runnable',
  'no_machine_online',
  'queued_too_long',
  'machine_offline',
  'project_queue_backlog',
  'other',
]);
export type WarningCode = z.infer<typeof WarningCode>;

export const Warning = z.object({
  code: WarningCode,
  scope: opt(z.string()),
  message: z.string(),
  fix: opt(z.string()),
  jobs: list(JobId),
  machines: list(z.string()),
  since: opt(z.number().nonnegative()),
});
export type Warning = z.infer<typeof Warning>;
