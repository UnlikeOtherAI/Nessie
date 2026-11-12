/** Live product grants only. Organisation/team admission is supplied by the caller. */
export const readableMemoryChannelSql = (userParameter: number): string =>
  `(c.deleted_at IS NULL AND p.deleted_at IS NULL
    AND ((c.type = 'standard' AND c.system_channel_type IS NULL AND c.visibility = 'public')
      OR EXISTS (SELECT 1 FROM channel_members cm
        WHERE cm.channel_id = c.id AND cm.user_id = $${userParameter}::uuid)))`

/** A source must still exist even if its historical memberships were retained. */
export const liveMemoryChannelSql = 'c.deleted_at IS NULL AND p.deleted_at IS NULL'
