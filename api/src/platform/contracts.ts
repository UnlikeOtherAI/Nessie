import type { Prisma } from '@prisma/client'
import { z } from 'zod'

export const TimestampSchema = z.string().min(1)
export const NonEmptyStringSchema = z.string().min(1)

/**
 * The two user-selectable visibilities shared by projects and channels.
 * `private` is reserved for direct messages and system-managed surfaces.
 */
export const SelectableVisibilitySchema = z.enum(['public', 'protected'])
export type SelectableVisibility = z.infer<typeof SelectableVisibilitySchema>

export const parseOptional = <T>(
  value: string | null | undefined,
  parser: (value: string) => T,
): T | undefined => (value ? parser(value) : undefined)

export const toJsonRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

export const toInputJsonObject = (
  value: Record<string, unknown> | undefined,
): Prisma.InputJsonObject | undefined =>
  value ? (value as Prisma.InputJsonObject) : undefined

export const toInputJsonObjectWithDefault = (
  value: Record<string, unknown> | undefined,
): Prisma.InputJsonObject => (value ?? {}) as Prisma.InputJsonObject
