import type { Prisma } from '@prisma/client'
import { buildDisclosureReadableThreadWhere, type AgentVisibilityScope } from '@nessie/team-admin'

export const buildAccessibleRunWhere = (
  visibility?: AgentVisibilityScope & { teamId: string; readableMailboxIds?: readonly string[] },
): Prisma.RunWhereInput =>
  visibility ? { thread: buildDisclosureReadableThreadWhere(visibility) } : {}

export const toTimestamp = (value: Date | null | undefined): string | undefined =>
  value ? value.toISOString() : undefined
