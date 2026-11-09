import type { KnowledgeAccessSummary } from '@nessie/schemas'
import type { KnowledgeSpaceRecord } from '../../../../facades/knowledge/hooks'

/**
 * The small, testable facts the menus need about what they are acting on —
 * the one that matters being which kind of container an item is in. What a
 * delete asks is `delete-confirmation.ts`.
 *
 * They are pure and they are here rather than in the hook because each one is
 * a decision rather than a rendering: whether "Sharing…" can grant at all
 * follows from `spaceAccessSummary` alone.
 */

/**
 * What kind of audience an item's container has. There is deliberately no
 * `KnowledgeSpace.kind` column, so this reads the two metadata flags and the
 * owner agent exactly as the server's own home-line derivation does — a third
 * spelling of the same fact is how "personal" and "project" drift apart.
 *
 * `ownPersonal` is handed in rather than re-derived: only the caller knows who
 * is signed in, and "my own documents" is the whole grant condition.
 */
export const spaceAccessSummary = (
  space: KnowledgeSpaceRecord,
  ownPersonal: boolean,
): KnowledgeAccessSummary => {
  if (space.metadata?.personal === true && ownPersonal) {
    return { canShare: true, mode: 'personal', shareCount: 0 }
  }
  if (space.metadata?.projectDocuments === true) {
    return {
      memberCount: 0,
      mode: 'project',
      projectId: space.projectId,
      // The space is named after the project it documents, so the row's own
      // name is the project's name until the read-out's own fetch says better.
      projectName: space.name,
    }
  }
  if (space.ownerAgentId) {
    return {
      agentId: space.ownerAgentId,
      agentName: space.name.replace(/\s+—\s+Documents$/u, ''),
      memberUserCount: space.memberUserIds.length,
      mode: 'agent',
    }
  }
  return {
    canManageAccess: space.canManageAccess,
    memberAgentCount: space.memberAgentIds.length,
    memberUserCount: space.memberUserIds.length,
    mode: 'space',
    spaceId: space.id,
    spaceName: space.name,
    visibility: space.visibility,
    writeRestricted: space.writeRestricted,
  }
}
