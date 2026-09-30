import type { Pool, PoolClient } from 'pg'
import type { CaptureThoughtInput } from './capture.js'
import { insertThoughtDisclosureSources, type PrivateConversationSource } from './disclosure-sources.js'
import { withTransaction } from './transaction.js'

export const preserveLegacyPrivateAudienceSource = async (
  pool: Pool,
  input: CaptureThoughtInput,
  sources: readonly PrivateConversationSource[],
  thoughtId: string,
  beforePersist?: (client: Pick<PoolClient, 'query'>) => Promise<void>,
): Promise<void> => {
  if (sources.length === 0) return

  await withTransaction(pool, async (client) => {
    await beforePersist?.(client)
    const thoughtResult = await client.query(
      `SELECT
         t.audience_type AS "audienceType",
         t.audience_id AS "audienceId",
         c.visibility AS "channelVisibility"
       FROM thoughts t
       LEFT JOIN channels c ON c.id = t.audience_id
       WHERE t.id = $1::uuid
       FOR UPDATE OF t`,
      [thoughtId],
    )
    const thought = thoughtResult.rows[0] as {
      audienceId: string | null
      audienceType: string | null
      channelVisibility: string | null
    } | undefined
    const privateAudienceId =
      thought?.audienceType === 'channel'
      && thought.audienceId
      && thought.channelVisibility !== 'public'
        ? thought.audienceId
        : null
    const sourceRows = privateAudienceId
      ? await client.query(
        `SELECT source_channel_id AS "sourceChannelId"
         FROM thought_disclosure_sources
         WHERE thought_id = $1::uuid`,
        [thoughtId],
      )
      : { rows: [] }
    const hasAudienceSource = sourceRows.rows.some((row) =>
      (row as { sourceChannelId: string }).sourceChannelId === privateAudienceId,
    )
    const legacyUnknown = privateAudienceId
      && !hasAudienceSource
      && sources.some((source) => source.sourceChannelId === privateAudienceId)
        ? [{ sourceAuthorUserId: null, sourceChannelId: privateAudienceId }]
        : []

    await insertThoughtDisclosureSources(client, {
      organizationId: input.organizationId,
      sources: [...legacyUnknown, ...sources],
      thoughtId,
    })
  })
}

export const sourcesForCapture = async (
  pool: Pool,
  input: CaptureThoughtInput,
): Promise<PrivateConversationSource[]> => {
  const sources = input.privateConversationSources
  if (sources === undefined || !input.channelId) return [...(sources ?? [])]
  const channel = await pool.query(
    `SELECT visibility::text AS "visibility"
     FROM channels
     WHERE id = $1::uuid`,
    [input.channelId],
  )
  const visibility = (channel.rows[0] as { visibility: string } | undefined)?.visibility
  if (!visibility || visibility === 'public' || sources.some(
    (source) => source.sourceChannelId === input.channelId,
  )) return [...sources]
  return [...sources, { sourceAuthorUserId: null, sourceChannelId: input.channelId }]
}
