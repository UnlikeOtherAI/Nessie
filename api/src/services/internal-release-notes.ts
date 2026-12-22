import { fileURLToPath } from 'node:url'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { ReleaseNote } from '../../../admin/scripts/release-notes.mjs'
import { isPlatformSuperAdmin } from '../lib/super-admin.js'

// Stable UOA directory id, independent of the team's editable name and support routing.
const UNLIKE_OTHER_AI = 'cmrs7h6tz0005s61g7ocb1qi6'

export async function mayReadInternalNotes(prisma: Pick<PrismaClient, 'team' | 'user'>, actor: AuthorizedActionContext) {
  const { tenant, actionContext } = actor
  const identity = actionContext.uoaIdentity
  if (identity?.teamId !== UNLIKE_OTHER_AI || !tenant.teamId || actionContext.agentCredentialId
    || actionContext.agentId || (actionContext.teamId && actionContext.teamId !== tenant.teamId)
    || !(await isPlatformSuperAdmin(prisma, actor))) return false
  const selected = await prisma.team.findFirst({
    where: {
      id: tenant.teamId, systemManaged: false, externalTeamId: identity.teamId, externalOrgId: identity.organizationId,
      project: { organizationId: tenant.organizationId, organization: { externalOrgId: identity.organizationId } },
    },
    select: { id: true },
  })
  return Boolean(selected)
}

// Only the immutable source snapshot is shared by requests. Recheck access on each page.
export function createInternalNotesReader() {
  let history: Promise<ReleaseNote[]> | undefined
  return async (before?: string) => {
    history ??= import('../../../admin/scripts/release-notes.mjs')
      .then(({ readReleaseNotes }) => readReleaseNotes(fileURLToPath(new URL('../../../admin/release-notes/', import.meta.url))))
      .then((notes) => notes.filter((note) => note.audience === 'internal'))
      .catch((error: unknown) => { history = undefined; throw error })
    const all = await history
    const remaining = before ? all.filter((note) => note.id < before) : all
    const notes = remaining.slice(0, 10)
    return { notes, before: remaining.length > notes.length ? notes.at(-1)?.id : null }
  }
}
