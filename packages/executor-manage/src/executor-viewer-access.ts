import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorHumanAssignmentWhere } from './executor-private-assignment-authority.js'
import type { ExecutorViewerAccess } from '@nessie/schemas'

type ProjectFacts = {
  id: string
  name: string
  visibility: string
  /** Narrowed by the read to the reader's own membership row, if any. */
  members: Array<{ userId: string }>
}

/** What a list read includes so each row can say how its reader reaches it. */
export type ExecutorViewerAccessRow = {
  pairingOwnerUserId: string
  scopeKind: 'private' | 'project' | 'organization'
  pairingOwner: { id: string; displayName: string | null; uoaSub: string | null }
  /** Narrowed by the read to the reader's own direct share, if any. */
  privateAssignments: Array<{ role: 'use' | 'admin' }>
  teamAccess: { everyone: boolean } | null
  projectAccess: Array<{ project: ProjectFacts }>
  project: ProjectFacts | null
}

/** The include that fills an ExecutorViewerAccessRow for one reader. */
export const executorViewerAccessInclude = (userId: string, actor?: AuthorizedActionContext) => {
  const project = {
    select: {
      id: true, name: true, visibility: true,
      members: { where: { userId }, select: { userId: true } },
    },
  }
  return {
    pairingOwner: { select: { id: true, displayName: true, uoaSub: true } },
    privateAssignments: { where: executorHumanAssignmentWhere(userId, actor), select: { role: true } },
    projectAccess: { select: { project } },
    project,
  }
}

// A project the reader could not open keeps its place in the answer but not
// its name — the same rule the sharing view applies to its project list.
const namedFor = (project: ProjectFacts) => ({
  projectId: project.id,
  name: project.visibility === 'public' || project.members.length > 0 ? project.name : null,
})

/**
 * How the reader reaches a computer they can see, most personal first: they
 * paired it; its owner named them; the whole team may use it; or a project
 * does. The order matters only when more than one is true, and then the
 * nearer reason is the one a person recognises.
 */
export const executorViewerAccess = (row: ExecutorViewerAccessRow, userId: string): ExecutorViewerAccess => {
  if (row.pairingOwnerUserId === userId) return { kind: 'owner' }
  if (row.privateAssignments.length > 0) {
    return { kind: 'person', owner: { userId: row.pairingOwner.id, name: row.pairingOwner.uoaSub ? null : row.pairingOwner.displayName } }
  }
  if (row.teamAccess?.everyone || row.scopeKind === 'organization') return { kind: 'team' }
  const projects = row.projectAccess.map((entry) => entry.project)
  if (row.scopeKind === 'project' && row.project) projects.push(row.project)
  return { kind: 'project', projects: projects.map(namedFor) }
}
