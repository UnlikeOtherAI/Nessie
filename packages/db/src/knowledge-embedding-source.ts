import { Prisma } from '@prisma/client'

export const lockKnowledgeSourcePolicyAgentIdsInTransaction = async (
  tx: Prisma.TransactionClient, agentIds: readonly string[],
): Promise<void> => {
  for (const agentId of [...new Set(agentIds)].sort()) await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`${agentId}:tool_policy`}, 0))
  `)
}

export const knowledgePageSourcePolicyAgentIdsInTransaction = async (
  tx: Prisma.TransactionClient, organizationId: string, pageId: string,
): Promise<string[]> => {
  const agents = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT DISTINCT a.id::text AS id FROM knowledge_pages p
    JOIN knowledge_spaces s ON s.id = p.space_id
    JOIN agents a ON a.id = COALESCE(p.private_to_agent_id, s.private_to_agent_id)
      OR EXISTS (SELECT 1 FROM agent_core_documents d WHERE d.page_id = p.id AND d.agent_id = a.id)
    WHERE p.id = ${pageId}::uuid AND p.organization_id = ${organizationId}::uuid ORDER BY id
  `)
  return agents.map((agent) => agent.id)
}

/** Writers acquire source policy locks before page and attachment row locks. */
export const lockKnowledgePageSourcePoliciesInTransaction = async (
  tx: Prisma.TransactionClient, organizationId: string, pageId: string,
): Promise<string[]> => {
  const agentIds = await knowledgePageSourcePolicyAgentIdsInTransaction(tx, organizationId, pageId)
  await lockKnowledgeSourcePolicyAgentIdsInTransaction(tx, agentIds)
  return agentIds
}

/** Content-free version admission; terminal omission survives model changes and backfill. */
export const admitKnowledgeEmbeddingSourceInTransaction = async (
  tx: Prisma.TransactionClient, input: { versionId: string; organizationId: string },
): Promise<boolean> => {
  const agents = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT DISTINCT a.id::text AS id FROM knowledge_page_versions v
    JOIN knowledge_pages p ON p.id = v.page_id JOIN knowledge_spaces s ON s.id = p.space_id
    JOIN agents a ON a.id = COALESCE(p.private_to_agent_id, s.private_to_agent_id)
      OR EXISTS (SELECT 1 FROM agent_core_documents d WHERE d.page_id = p.id AND d.agent_id = a.id)
    WHERE v.id = ${input.versionId}::uuid AND p.organization_id = ${input.organizationId}::uuid ORDER BY id
  `)
  await lockKnowledgeSourcePolicyAgentIdsInTransaction(tx, agents.map((agent) => agent.id))
  const result = await tx.$queryRaw<Array<{ source: string }>>(Prisma.sql`
    UPDATE knowledge_page_versions v SET embedding_source = CASE
      WHEN v.embedding_source = 'omitted_private_source'
      OR (COALESCE(p.private_to_agent_id, space.private_to_agent_id) IS NOT NULL
        AND cardinality(${agents.map(a => a.id)}::text[]) = 0)
      OR EXISTS (SELECT 1 FROM knowledge_page_versions previous
        WHERE previous.page_id = v.page_id AND previous.embedding_source = 'omitted_private_source')
      OR EXISTS (SELECT 1 FROM run_core_document_snapshots snap JOIN runs r ON r.id = snap.run_id
        WHERE snap.version_id = v.id AND r.personal_inference_snapshot IS NOT NULL)
      OR EXISTS (SELECT 1 FROM agents a WHERE a.id::text = ANY(${agents.map(a => a.id)}::text[])
        AND (a.provider IN ('executor/chatgpt', 'local/ollama') OR a.local_inference_binding_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM model_subscription_agent_grants g WHERE g.agent_id = a.id
            AND g.organization_id = p.organization_id AND g.scope_user_id = v.author_id
            AND (g.provider IN ('executor/chatgpt', 'local/ollama') OR g.local_inference_binding_id IS NOT NULL))))
      THEN 'omitted_private_source'::"MessageEmbeddingSource" ELSE 'deployment'::"MessageEmbeddingSource" END
    FROM knowledge_pages p JOIN knowledge_spaces space ON space.id = p.space_id
    WHERE p.id = v.page_id AND v.id = ${input.versionId}::uuid
      AND p.organization_id = ${input.organizationId}::uuid
      AND ARRAY(SELECT DISTINCT a.id::text FROM agents a
        WHERE a.id = COALESCE(p.private_to_agent_id, space.private_to_agent_id)
          OR EXISTS (SELECT 1 FROM agent_core_documents d WHERE d.page_id = p.id AND d.agent_id = a.id)
        ORDER BY a.id::text) = ${agents.map(a => a.id)}::text[]
    RETURNING v.embedding_source AS source
  `)
  if (result[0]?.source === 'omitted_private_source') await tx.$executeRaw(Prisma.sql`
    UPDATE knowledge_page_chunks SET embedding = NULL, embedding_model = NULL, dims = NULL
    WHERE version_id = ${input.versionId}::uuid
  `)
  return result[0]?.source === 'deployment'
}
