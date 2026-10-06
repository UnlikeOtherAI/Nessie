/**
 * Who a workflow run's Ledger-signed steps are made for.
 *
 * Ledger signs every call as a person in a team. A run somebody started names
 * that person itself. A run a trigger fired acts as its installation and names
 * nobody, so a classifier or a web search in it could never be signed — and a
 * gate in a scheduled, webhook or event-fired workflow is what those steps are
 * mostly for.
 *
 * The person is the one who armed the trigger: their launch origin, captured
 * from their live session when the trigger was created
 * (`createWorkflowTrigger`) and read back through the same resolver and the
 * same membership recheck an agent schedule's fire uses. Nothing is invented
 * from anything mutable — a trigger with no saved origin lends nobody, and the
 * step says how to give it one: save the trigger again.
 *
 * This is attribution and signing only. The context returned here is handed to
 * the call's Ledger attribution and nowhere else: the run keeps acting as its
 * installation, so what it may read or do is unchanged, and the person never
 * reaches the job payload, a mailbox message or a later agent run. It is
 * resolved when the step runs rather than when the trigger fires, so a creator
 * who has since left stops lending their name at the next step, not the next
 * edit.
 */
import type { PrismaClient } from '@prisma/client'
import { isJsonRecord } from '@nessie/runtime'
import { parseTeamId, parseUserId, type AuthorizedActionContext } from '@nessie/schemas'

import {
  TriggerLaunchOriginError,
  assertTriggerExecutionOriginTenant,
  resolveTriggerExecutionOrigin,
} from './trigger-origin.js'

export type WorkflowLedgerActor =
  | { ok: true; actorContext: AuthorizedActionContext }
  | { ok: false; summary: string }

// A trigger that names nobody takes the identity of whoever saves it next
// (`resolveWorkflowTriggerLaunchIdentity`). One that names somebody keeps
// them through every edit, so a wrong or departed creator needs a new trigger.
const SAVE_AGAIN =
  'Open the trigger and save it again while signed in: whoever saves it is who the call is made for.'
const RECREATE = 'Create the trigger again while signed in, then pause the old one.'

const refused = (detail: string, remedy: string = RECREATE): WorkflowLedgerActor => ({
  ok: false,
  summary:
    'This step\'s call is signed as the person who created the trigger that started this run, '
    + `which is not possible: ${detail}. ${remedy}`,
})

export const resolveWorkflowLedgerActorContext = async (
  prisma: Pick<PrismaClient, 'organizationMember' | 'project' | 'team' | 'workflowRun'>,
  input: { actorContext: AuthorizedActionContext; workflowRunId: string },
): Promise<WorkflowLedgerActor> => {
  const { actor, actionContext } = input.actorContext
  // A person started this run, or it already acts for one: that is who it names.
  if (actor.actorType === 'user' || actionContext.effectiveUserId) {
    return { ok: true, actorContext: input.actorContext }
  }

  const run = await prisma.workflowRun.findUnique({
    where: { id: input.workflowRunId },
    select: {
      installation: { select: { id: true, organizationId: true, projectId: true, teamId: true } },
      trigger: { select: { config: true, type: true, workflowInstallationId: true } },
    },
  })
  // Not fired by one of this installation's triggers, so there is no creator
  // to ask. The call's own attribution check then says the run names nobody.
  if (!run?.trigger || run.trigger.workflowInstallationId !== run.installation.id) {
    return { ok: true, actorContext: input.actorContext }
  }

  const { installation, trigger } = run
  const config = isJsonRecord(trigger.config) ? trigger.config : {}
  if (!Object.hasOwn(config, 'createdByUserId') && !Object.hasOwn(config, 'launchOrigin')) {
    return refused('the trigger has no person saved on it', SAVE_AGAIN)
  }

  try {
    const origin = resolveTriggerExecutionOrigin({
      agent: {
        organizationId: installation.organizationId,
        projectId: installation.projectId,
        teamId: installation.teamId,
      },
      channelOrganizationId: installation.organizationId,
      config,
      triggerType: trigger.type,
    })
    if (!origin.userId || !origin.teamId) {
      return refused('the trigger has no person saved on it', SAVE_AGAIN)
    }
    // The call is billed through the team it is attributed to, and that is the
    // workflow's own team, never whichever one the creator happened to stand in.
    if (installation.teamId && origin.teamId !== installation.teamId) {
      return refused(
        'the trigger was created from a different team than this workflow\'s',
        'Create the trigger again from this workflow\'s team, then pause the old one.',
      )
    }
    await assertTriggerExecutionOriginTenant(prisma, origin)

    return {
      ok: true,
      actorContext: {
        ...input.actorContext,
        tenant: { ...input.actorContext.tenant, teamId: parseTeamId(origin.teamId) },
        actionContext: {
          ...actionContext,
          effectiveUserId: parseUserId(origin.userId),
          // The creator's captured identity or none at all: an origin saved
          // without one must not borrow whatever the run's context carries.
          uoaIdentity: origin.uoaIdentity,
        },
      },
    }
  } catch (error) {
    if (!(error instanceof TriggerLaunchOriginError)) throw error
    return error.reason === 'member_inactive' || error.reason === 'team_unreachable'
      ? refused(
          error.detail,
          'Restore that person\'s access, or create the trigger again as someone in this team and pause the old one.',
        )
      : refused(error.detail)
  }
}
