import { Prisma, type PrismaClient, type KnowledgeSpace, type KnowledgePage, type Attachment,
  type KnowledgePageVersion } from '@prisma/client'
import { decodePrismaJsonRow } from '@nessie/runtime'
import { mapSpace } from './native-mappers.js'
import type { AgentCoreReadFacts } from './agent-core-documents.js'

/** The home and its exact published source graph, read without any provisioning.
 * Validation remains in readActiveAgentCoreSources; SQL only collects the facts.
 */
export const readAgentPageDocumentFacts = async (prisma: PrismaClient,
  input: { agentId: string; organizationId: string }) => {
  type Source = { role: AgentCoreReadFacts['rows'][number]['role']; page: unknown; space: unknown;
    version: unknown; basis: Array<{ scopeId: string; scopeType: string }>;
    sources: Array<{ sourceAuthorUserId: string | null; sourceChannelId: string }> }
  const rows = await prisma.$queryRaw<Array<{ home: unknown; ownerName: string | null;
    members: Array<{ userId: string | null; agentId: string | null }>;
    marker: AgentCoreReadFacts['marker']; documents: Source[]; attachments: unknown[] }>>(Prisma.sql`
    SELECT (SELECT to_jsonb(h) FROM knowledge_spaces h WHERE h.owner_agent_id = ${input.agentId}::uuid
      AND h.organization_id = ${input.organizationId}::uuid AND h.deleted_at IS NULL LIMIT 1) AS home,
      (SELECT a.name FROM agents a WHERE a.id = ${input.agentId}::uuid
        AND a.organization_id = ${input.organizationId}::uuid) AS "ownerName",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('userId', m.user_id, 'agentId', m.agent_id))
        FROM knowledge_space_members m JOIN knowledge_spaces h ON h.id = m.space_id
        WHERE h.owner_agent_id = ${input.agentId}::uuid AND h.organization_id = ${input.organizationId}::uuid
          AND h.deleted_at IS NULL), '[]'::jsonb) AS members,
      (SELECT jsonb_build_object('documentCount', m.document_count) FROM agent_core_document_migrations m
        WHERE m.agent_id = ${input.agentId}::uuid) AS marker,
      COALESCE((SELECT jsonb_agg(jsonb_set(to_jsonb(f), '{size_bytes}', to_jsonb(f.size_bytes::text)))
        FROM attachments f WHERE f.id IN (SELECT v.attachment_id FROM agent_core_documents d
          JOIN knowledge_pages p ON p.id = d.page_id JOIN knowledge_page_versions v ON v.id = p.published_version_id
          JOIN agents a ON a.id = d.agent_id WHERE d.agent_id = ${input.agentId}::uuid
            AND a.organization_id = ${input.organizationId}::uuid)), '[]'::jsonb) AS attachments,
      COALESCE((SELECT jsonb_agg(source ORDER BY source->>'role') FROM (
        SELECT jsonb_build_object('role', d.role, 'page', to_jsonb(p), 'space', to_jsonb(s),
          'version', to_jsonb(v), 'basis', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'scopeId', b.scope_id, 'scopeType', b.scope_type)) FROM knowledge_page_version_basis_scopes b
            WHERE b.version_id = v.id), '[]'::jsonb),
          'sources', COALESCE((SELECT jsonb_agg(jsonb_build_object('sourceAuthorUserId', l.source_author_user_id,
            'sourceChannelId', l.source_channel_id)) FROM knowledge_page_version_disclosure_sources l
            WHERE l.version_id = v.id), '[]'::jsonb)) AS source
        FROM agent_core_documents d JOIN agents a ON a.id = d.agent_id
        JOIN knowledge_pages p ON p.id = d.page_id JOIN knowledge_spaces s ON s.id = p.space_id
        LEFT JOIN knowledge_page_versions v ON v.id = p.published_version_id
        WHERE d.agent_id = ${input.agentId}::uuid AND a.organization_id = ${input.organizationId}::uuid
        ORDER BY d.role LIMIT 3
      ) documents), '[]'::jsonb) AS documents
  `)
  const raw = rows[0]!
  const home = decodePrismaJsonRow<KnowledgeSpace>('KnowledgeSpace', raw.home)
  const space = home ? mapSpace({ ...home, ownerAgent: raw.ownerName ? { name: raw.ownerName } : null,
    members: raw.members }) : null
  const sourceFacts: AgentCoreReadFacts = { marker: raw.marker, rows: raw.documents.map(row => {
    const page = decodePrismaJsonRow<KnowledgePage>('KnowledgePage', row.page)!
    const version = decodePrismaJsonRow<KnowledgePageVersion>('KnowledgePageVersion', row.version)
    return { role: row.role, page: { ...page,
      space: decodePrismaJsonRow<KnowledgeSpace>('KnowledgeSpace', row.space)!,
      publishedVersion: version ? { ...version, basisScopes: row.basis, disclosureSources: row.sources } : null,
    } }
  }) }
  return { space, sourceFacts, attachments: raw.attachments
    .map(row => decodePrismaJsonRow<Attachment>('Attachment', row)!) }
}
