import { Prisma } from '@prisma/client'

/** Explicit current executor choice or immutable earlier personal provenance; never SQL NULL. */
export const privateMessageEmbeddingSourcePredicate = Prisma.sql`
  ((c.dm_key IS NOT NULL
    AND (c.dm_key LIKE 'agent:%' OR c.dm_key LIKE 'pa:%' OR c.dm_key LIKE 'gagent:agent-designer:%'))
    AND t.agent_id IS NULL AND NOT EXISTS (SELECT 1 FROM agent_bindings ab WHERE ab.channel_id = c.id))
  OR EXISTS (SELECT 1 FROM runs r WHERE r.thread_id = t.id AND r.personal_inference_snapshot IS NOT NULL)
  OR EXISTS (
    SELECT 1 FROM agents source_agent
    WHERE (source_agent.id = t.agent_id OR EXISTS (
      SELECT 1 FROM agent_bindings ab WHERE ab.channel_id = c.id AND ab.agent_id = source_agent.id
    )) AND (
      (source_agent.system_managed AND c.type = 'dm' AND c.visibility = 'private'
        AND (c.dm_key LIKE 'pa:%' OR c.dm_key LIKE 'gagent:agent-designer:%')
        AND (source_agent.agent_kind = 'personal_assistant' OR source_agent.system_slug = 'agent-designer')
        AND (SELECT count(*) FROM channel_members cm WHERE cm.channel_id = c.id) <> 1)
      OR source_agent.provider IN ('executor/chatgpt', 'local/ollama')
      OR source_agent.local_inference_binding_id IS NOT NULL
      OR EXISTS (
        SELECT 1 FROM model_subscription_agent_grants g
        WHERE g.organization_id = c.organization_id AND g.agent_id = source_agent.id
          AND (g.provider IN ('executor/chatgpt', 'local/ollama') OR g.local_inference_binding_id IS NOT NULL)
          AND ((g.scope_user_id = '' AND NOT source_agent.system_managed) OR (
            source_agent.system_managed AND c.type = 'dm' AND c.visibility = 'private'
            AND (source_agent.agent_kind = 'personal_assistant'
              OR (source_agent.agent_kind = 'shared' AND source_agent.system_slug = 'agent-designer'))
            AND g.scope_user_id = (
              SELECT min(cm.user_id::text) FROM channel_members cm WHERE cm.channel_id = c.id HAVING count(*) = 1
            )
          ))
      )
    )
  )
`

/** Metadata-only source stamp, serialized with the existing model Save writer. */
export const admitMessageEmbeddingSourceInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { id: string; organizationId: string },
): Promise<boolean> => {
  const candidates = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT DISTINCT a.id::text AS id FROM messages m
    JOIN threads t ON t.id = m.thread_id JOIN channels c ON c.id = t.channel_id
    JOIN agents a ON a.id = t.agent_id OR EXISTS (
      SELECT 1 FROM agent_bindings ab WHERE ab.channel_id = c.id AND ab.agent_id = a.id
    )
    WHERE m.id = ${input.id}::uuid AND c.organization_id = ${input.organizationId}::uuid
    ORDER BY id
  `)
  for (const agent of candidates) await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`${agent.id}:tool_policy`}, 0))
  `)
  const rows = await tx.$queryRaw<Array<{ source: 'deployment' | 'omitted_private_source' }>>(Prisma.sql`
    UPDATE messages m
    SET embedding_source = CASE
      WHEN m.embedding_source = 'omitted_private_source' OR (${privateMessageEmbeddingSourcePredicate})
        THEN 'omitted_private_source'::"MessageEmbeddingSource"
      ELSE 'deployment'::"MessageEmbeddingSource" END
    FROM threads t JOIN channels c ON c.id = t.channel_id
    WHERE m.id = ${input.id}::uuid AND m.thread_id = t.id
      AND c.organization_id = ${input.organizationId}::uuid
      AND m.deleted_at IS NULL AND m.role IN ('user', 'assistant')
      AND ARRAY(SELECT DISTINCT a.id::text FROM agents a
        WHERE a.id = t.agent_id OR EXISTS (
          SELECT 1 FROM agent_bindings ab WHERE ab.channel_id = c.id AND ab.agent_id = a.id
        ) ORDER BY a.id::text) = ${candidates.map(agent => agent.id)}::text[]
    RETURNING m.embedding_source AS source
  `)
  if (rows[0]?.source === 'omitted_private_source') await tx.$executeRaw(Prisma.sql`
    DELETE FROM message_embeddings WHERE message_id = ${input.id}::uuid
  `)
  return rows[0]?.source === 'deployment'
}
