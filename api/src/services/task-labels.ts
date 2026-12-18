import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { type AuthorizedActionContext, type TaskEventOrigin } from '@nessie/schemas'
import {
  createBoardSourceWriteBack,
  setTaskLabels as setTaskLabelsShared,
  type TaskActor,
} from '@nessie/team-admin'

import { projectViewerOf } from '../lib/viewer-scope.js'

// The label work is shared with the MCP tools and the worker's ticket tools
// in @nessie/team-admin; the route only maps its typed results to statuses.
export {
  createBoardLabel,
  deleteBoardLabel,
  isTaskLabelError,
  listBoardLabels,
  listProjectLabels,
  updateBoardLabel,
} from '@nessie/team-admin'

/**
 * The acting member a route hands the shared ticket functions. `origin` is the
 * credential the request authenticated with (`taskEventOriginFor`), or the MCP
 * credential; absent, the events it writes are `system` and start nothing.
 */
export const taskActorFromContext = (
  actorContext: AuthorizedActionContext,
  origin?: TaskEventOrigin,
): TaskActor => ({
  // A project guest's reach rides along (`projectViewerOf`), so every ticket door asks about their projects.
  ...projectViewerOf(actorContext),
  ...(origin?.kind === 'session' ? { humanAuthorityContext: actorContext } : {}),
  ...(origin ? { origin } : {}),
})

export const setTaskLabels = (
  prisma: PrismaClient,
  actor: TaskActor,
  input: { taskId: string; labelIds: readonly string[] },
  encryptionSecret: EncryptionKeyRingInput,
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission,
) => setTaskLabelsShared(prisma, actor, input, createBoardSourceWriteBack({ prisma, encryptionSecret, humanAuthority }))
