import { hashKey, type QueryKey } from '@tanstack/react-query'
import { FavoriteRecordSchema, type MeResponse } from '@nessie/schemas'
import { favoriteKeys } from '../facades/favorites/keys'

/** Stable product references only. Entity/directory content requires a fresh entitled API read on reload. */
export const projectCachedRead = (key: QueryKey, data: unknown): unknown | undefined => {
  if (hashKey(key) !== hashKey(favoriteKeys.all)) return undefined
  const parsed = FavoriteRecordSchema.array().safeParse(data)
  return parsed.success ? parsed.data : undefined
}

/** Disk partition identity only; the in-memory session boundary owns entitlement comparison. */
export const readCacheScope = (baseUrl: string, me: MeResponse): string => JSON.stringify([
  baseUrl, me.user.id, me.context.organizationId, me.context.teamId,
])
