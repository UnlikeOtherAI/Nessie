import { z } from 'zod'

import { TimestampSchema } from './schema-primitives.js'

/**
 * What a computer is doing with itself: how hard its processor, its memory
 * and its graphics card are working right now. The daemon samples it and it
 * rides the heartbeat beside `localMcp`, for the same reason that one does —
 * it changes constantly and without a policy change, so putting it in the
 * signed descriptor would cost a reviewed revision every twenty seconds.
 *
 * It is a reading of the machine, never of what is on it: no process names,
 * no window titles, no paths, no per-application figures. A person watching
 * their build box should learn that it is pinned at 98% and out of memory,
 * and nothing about what anyone else is running on it.
 *
 * Every field below the root is optional because the platforms differ and
 * honesty about that is the point: a Linux box with an NVIDIA card answers
 * `nvidia-smi`, an Apple Silicon Mac answers the accelerator's own
 * statistics, and a Windows PC without a discrete card answers neither.
 * **Absent means the computer did not say, never zero** — the rule the whole
 * executor protocol is written to, because a silent "0% GPU" on a machine
 * that is actually pinned is worse than an empty space.
 */

/** A byte count that fits a double exactly, which every size here is. */
const ByteCountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)

/** A fraction of capacity, 0 to 1. Percentages are the reader's business. */
const LoadSchema = z.number().min(0).max(1)

const UsageSchema = z.object({
  usedBytes: ByteCountSchema,
  totalBytes: ByteCountSchema,
}).strict().refine((usage) => usage.usedBytes <= usage.totalBytes, 'Used bytes cannot exceed the total.')

export const ExecutorMachineCpuSchema = z.object({
  /** Logical processors, as the operating system counts them. */
  cores: z.number().int().min(1).max(4_096),
  /** Busy fraction across every core since the previous sample. */
  load: LoadSchema,
  /** The 1, 5 and 15 minute averages where the platform keeps them (never Windows). */
  loadAverage: z.tuple([z.number().min(0), z.number().min(0), z.number().min(0)]).optional(),
}).strict()
export type ExecutorMachineCpu = z.infer<typeof ExecutorMachineCpuSchema>

/**
 * One graphics card. `name` is the adapter's own model name — a fact about
 * the hardware, like the CPU's core count, and never about its user.
 * Integrated graphics that share system memory report the memory they are
 * using as `memoryUsedBytes` with no total, because there is no separate pool
 * to be a fraction of.
 */
export const ExecutorMachineGpuSchema = z.object({
  memoryTotalBytes: ByteCountSchema.optional(),
  memoryUsedBytes: ByteCountSchema.optional(),
  load: LoadSchema.optional(),
  name: z.string().min(1).max(64),
}).strict()
export type ExecutorMachineGpu = z.infer<typeof ExecutorMachineGpuSchema>

/** At most this many cards are reported; a rig with more says so by its first four. */
export const EXECUTOR_MACHINE_GPU_MAXIMUM = 4

export const ExecutorMachineStatsSchema = z.object({
  cpu: ExecutorMachineCpuSchema.optional(),
  /**
   * One volume, not every disk: the one the executor's own state directory
   * sits on, which is the one that fills up and stops work. Which volume that
   * is stays on the host, as every path does.
   */
  disk: UsageSchema.optional(),
  gpus: z.array(ExecutorMachineGpuSchema).max(EXECUTOR_MACHINE_GPU_MAXIMUM).optional(),
  memory: UsageSchema.optional(),
  /** When the daemon took the sample, by its own clock. */
  sampledAt: TimestampSchema,
  swap: UsageSchema.optional(),
  /** Seconds since the machine booted, where the platform says. */
  uptimeSeconds: z.number().int().min(0).max(100 * 365 * 24 * 60 * 60).optional(),
}).strict()
export type ExecutorMachineStats = z.infer<typeof ExecutorMachineStatsSchema>

/**
 * The stats as a reader is answered, with the control plane's own clock on
 * them. `observedAt` is when the heartbeat carrying them arrived, which is
 * what tells a reader the figures are stale — a machine that went offline
 * mid-sample leaves its last reading behind, and nothing but the clock says
 * so.
 */
export const ExecutorMachineStatsViewSchema = z.object({
  observedAt: TimestampSchema,
  stats: ExecutorMachineStatsSchema,
}).strict()
export type ExecutorMachineStatsView = z.infer<typeof ExecutorMachineStatsViewSchema>
