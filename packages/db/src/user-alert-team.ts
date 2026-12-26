import type { Prisma, UserAlertKind } from '@prisma/client'
import { approvalInTeamWhere, channelInTeamWhere, knowledgeSpaceInTeamWhere,
  projectInTeamWhere, taskSetInTeamWhere, taskInTeamWhere, workflowInstallationInTeamWhere } from './team-scope.js'
import { filterAlertArmsByKinds } from './user-alert-authority.js'
import { readerAlertsWhere } from './user-alert-bounds.js'

/**
 * Resource ownership, independent of the recipient's organisation administration role. An arm whose
 * resource is not found through the team's own rows is bounded by the reader's tenant (`readerAlertsWhere`).
 */
export const userAlertTeamWhere = (
  teamId: string, reader: { organizationId: string; userId: string; onlyKinds?: readonly UserAlertKind[] },
): Prisma.UserAlertWhereInput => filterAlertArmsByKinds([
  { kind: 'mention', channel: { is: channelInTeamWhere(teamId, reader.userId) } },
  { kind: { in: ['task_assigned', 'task_due', 'board_ticket_changed'] }, task: { is: taskInTeamWhere(teamId, reader.userId) } },
  { kind: 'task_set_health', taskSet: { is: { organizationId: reader.organizationId,
    ...taskSetInTeamWhere(teamId) } } },
  { kind: { in: ['trigger_health', 'trigger_machine_access'] }, trigger: { is: {
    healthAlerts: readerAlertsWhere(reader),
    OR: [
      { scopeProject: { is: projectInTeamWhere(teamId, reader.userId) } },
      { targetChannel: { is: channelInTeamWhere(teamId, reader.userId) } },
      { agent: { is: { teamId } } },
      { workflowInstallation: { is: workflowInstallationInTeamWhere(teamId) } },
    ],
  } } },
  { kind: { in: ['deep_crm_tools_changed', 'deep_crm_sync_health'] }, productTeamEnablement: { is: { teamId } } },
  { kind: 'automatic_membership_health', automaticMembershipRule: { is: { teamId } } },
  { kind: 'board_source_health', boardSource: { is: { project: { is: projectInTeamWhere(teamId, reader.userId) } } } },
  { kind: 'approval_requested', approvalRequest: { is: approvalInTeamWhere(teamId, reader.userId) } },
  { kind: 'workflow_run_failed', workflowRun: { is: {
    installation: { is: workflowInstallationInTeamWhere(teamId) },
  } } },
  { kind: 'call_missed', call: { is: { channel: { is: channelInTeamWhere(teamId, reader.userId) } } } },
  { kind: 'knowledge_published', knowledgePage: { is: {
    space: { is: knowledgeSpaceInTeamWhere(teamId, reader.userId) },
  } } },
  // Handed to this person by name, so anywhere in the team, a guest's reach included.
  { kind: 'knowledge_shared', knowledgePage: { is: { space: { is: knowledgeSpaceInTeamWhere(teamId, null) } } } },
  { kind: 'clients_attention', commsEndpoint: { is: { teamId } } },
  // A person's own Google or Microsoft account is the team's it was connected
  // in; a mailbox they connected by password is theirs in the organisation.
  { kind: 'connection_health', commsConnection: { is: { teamId } } },
  { kind: 'connection_health', mailboxConnection: { is: { organizationId: reader.organizationId, teamId: null,
    ownerUserId: reader.userId } } },
  // An agent belongs to its team; a personal assistant, which has none, is its owner's in the organisation.
  { kind: 'agent_model_health', actorAgent: { is: { organizationId: reader.organizationId,
    OR: [{ teamId }, { teamId: null, ownerUserId: reader.userId }] } } },
  // The team the computer's sync was allowed in (`ExecutorFolderSync.teamId`, a local Team id).
  { kind: 'executor_folder_sync', executor: { is: { folderSync: { is: { teamId } } } } },
  // The local team the computer was visible to its owner in when the alert was
  // written; a computer's team is fixed when it is paired.
  { kind: 'executor_session', metadata: { path: ['teamId'], equals: teamId } },
  { kind: 'agent_store', agentListingVersion: { is: { listing: { is: { teamId } } } } },
  { kind: 'agent_store', metadata: { path: ['reason'], equals: 'submitted' },
    user: { id: reader.userId, superAdmin: true } },
  // The concern's own team: an admin of another team of the organisation never sees it.
  { kind: 'supervisor_concern', supervisorConcern: { is: { teamId } } },
  // A case is no team's content; the reviewer reads it in whichever team they are in.
  { kind: 'safeguarding_case', user: { id: reader.userId, superAdmin: true, safeguardingReviewer: true } },
  { kind: 'billing_attention', billingTeamId: null,
    metadata: { path: ['financial_scope'], equals: 'organisation' } },
  // A member's nonfinancial request is addressed to organisation billing managers.
  { kind: 'billing_funding_request' },
  { kind: 'budget_alert', OR: [
    { budgetAlert: { is: { organizationId: reader.organizationId, scopeType: 'organization' } } },
    { budgetAlert: { is: { organizationId: reader.organizationId, scopeType: 'team', scopeId: teamId } } },
    { project: { is: projectInTeamWhere(teamId, reader.userId) } },
  ] },
  // The team whose calendar the shift is, or was, on.
  { kind: 'calendar_shift', metadata: { path: ['teamId'], equals: teamId } },
  // These are expressly organisation/personal resources, not another team's content.
  { kind: { in: ['team_invitation', 'sms_application_decision', 'local_inference_health'] } },
], reader.onlyKinds)
