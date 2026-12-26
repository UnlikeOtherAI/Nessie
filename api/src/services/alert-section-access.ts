import type { Prisma, PrismaClient, UserAlertKind } from '@prisma/client'
import { readTeamSectionPolicy } from '@nessie/db'
import { allowedTeamSections, type AuthorizedActionContext, type ConfigurableTeamSection } from '@nessie/schemas'
import { requestAdmissionFactsOf } from './request-admission-cache.js'

const sectionAlertKinds: Partial<Record<ConfigurableTeamSection, UserAlertKind[]>> = {
  projects: ['task_set_health', 'task_assigned', 'task_due', 'board_ticket_changed', 'board_source_health'],
  comms: ['clients_attention', 'sms_application_decision', 'calendar_shift'],
  dev: ['executor_session'],
  admin: ['agent_store', 'trigger_health', 'workflow_run_failed', 'local_inference_health',
    'deep_crm_tools_changed', 'deep_crm_sync_health', 'trigger_machine_access', 'agent_model_health'],
}

export async function sectionAlertFilter(
  db: Pick<PrismaClient, 'teamSectionRule' | 'guestSetup'>,
  reader: { teamId: string; userId: string; sourceActor?: AuthorizedActionContext },
  presentKinds?: readonly UserAlertKind[],
): Promise<Prisma.UserAlertWhereInput> {
  const sections = Object.entries(sectionAlertKinds)
  if (presentKinds && !sections.some(([, kinds]) => kinds.some(kind => presentKinds.includes(kind)))) return {}
  const admitted = requestAdmissionFactsOf(reader.sourceActor)
  const policy = admitted && admitted.teamId === reader.teamId && admitted.userId === reader.userId
    ? admitted.teamSectionPolicy
    : await readTeamSectionPolicy(db, reader.teamId, reader.userId)
  const allowed = allowedTeamSections(policy)
  const excluded = sections.flatMap(([section, kinds]) =>
    allowed.includes(section as ConfigurableTeamSection) ? [] : kinds)
  return excluded.length ? { kind: { notIn: excluded } } : {}
}
