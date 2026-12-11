import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import { z } from 'zod'

import type { McpToolContext } from '../tool-context.js'
import { describeWriteFailure } from './boards.js'

export const DOCUMENT_CURSOR_INVALID = describeWriteFailure({ error: 'CURSOR_INVALID' })

const CURSOR_TTL_MS = 10 * 60 * 1000
const LIST_CURSOR_PREFIX = 'dlc1.'
const VERSIONS_CURSOR_PREFIX = 'dvc1.'

const listCursorSchema = z.object({
  credentialId: z.string().min(1),
  expiresAt: z.number().int(),
  lastPageId: z.string().uuid(),
  limit: z.number().int().positive(),
  organizationId: z.string().uuid(),
  spaceId: z.string().uuid(),
  userId: z.string().min(1),
  version: z.literal(1),
}).strict()

const versionsCursorSchema = z.object({
  beforeVersion: z.number().int().positive(),
  credentialId: z.string().min(1),
  expiresAt: z.number().int(),
  organizationId: z.string().uuid(),
  pageId: z.string().uuid(),
  userId: z.string().min(1),
  version: z.literal(1),
}).strict()

const codec = (secret: string, prefix: string) => ({
  keyPurpose: `nessie:mcp:document:${prefix}:v1`,
  prefix,
  secret,
})

export const hasDocumentCursorAuthority = (context: McpToolContext): boolean =>
  Boolean(context.cursorSecret && context.actorContext.actionContext.agentCredentialId)

const bindingOf = (context: McpToolContext) => {
  const credentialId = context.actorContext.actionContext.agentCredentialId
  if (!context.cursorSecret || !credentialId) return null
  return {
    credentialId,
    organizationId: context.actorContext.tenant.organizationId,
    secret: context.cursorSecret,
    userId: context.actorContext.actor.actorId,
  }
}

const matches = (
  cursor: { credentialId: string; expiresAt: number; organizationId: string; userId: string },
  binding: NonNullable<ReturnType<typeof bindingOf>>,
): boolean => cursor.expiresAt > Date.now()
  && cursor.credentialId === binding.credentialId
  && cursor.organizationId === binding.organizationId
  && cursor.userId === binding.userId

export const sealDocListCursor = (
  context: McpToolContext, spaceId: string, limit: number, lastPageId: string,
): string | null => {
  const binding = bindingOf(context)
  if (!binding) return null
  const { secret, ...identity } = binding
  return sealOpaqueCursor(codec(secret, LIST_CURSOR_PREFIX), listCursorSchema.parse({
    ...identity,
    expiresAt: Date.now() + CURSOR_TTL_MS,
    lastPageId,
    limit,
    spaceId,
    version: 1,
  }))
}

export const openDocListCursor = (
  context: McpToolContext, spaceId: string, limit: number, cursor: string,
): { lastPageId: string } | null => {
  const binding = bindingOf(context)
  if (!binding) return null
  try {
    const parsed = listCursorSchema.parse(openOpaqueCursor(codec(binding.secret, LIST_CURSOR_PREFIX), cursor))
    if (!matches(parsed, binding) || parsed.spaceId !== spaceId || parsed.limit !== limit) return null
    return { lastPageId: parsed.lastPageId }
  } catch {
    return null
  }
}

export const sealDocVersionsCursor = (
  context: McpToolContext, pageId: string, beforeVersion: number,
): string | null => {
  const binding = bindingOf(context)
  if (!binding) return null
  const { secret, ...identity } = binding
  return sealOpaqueCursor(codec(secret, VERSIONS_CURSOR_PREFIX), versionsCursorSchema.parse({
    ...identity,
    beforeVersion,
    expiresAt: Date.now() + CURSOR_TTL_MS,
    pageId,
    version: 1,
  }))
}

export const openDocVersionsCursor = (
  context: McpToolContext, pageId: string, cursor: string,
): { beforeVersion: number } | null => {
  const binding = bindingOf(context)
  if (!binding) return null
  try {
    const parsed = versionsCursorSchema.parse(openOpaqueCursor(codec(binding.secret, VERSIONS_CURSOR_PREFIX), cursor))
    if (!matches(parsed, binding) || parsed.pageId !== pageId) return null
    return { beforeVersion: parsed.beforeVersion }
  } catch {
    return null
  }
}
