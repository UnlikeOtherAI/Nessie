import type { Prisma, PrismaClient, UserAlertKind } from '@prisma/client'
import { readTeamSectionPolicy } from '@nessie/db'
import { allowedTeamSections, type ConfigurableTeamSection } from '@nessie/schemas'

const sectionAlertKinds: Partial<Record<ConfigurableTeamSection, UserAlertKind[]>> = {
  projects: ['task_set_health', 'task_assigned', 'task_due', 'board_ticket_changed', 'board_source_health'],
  comms: ['clients_attention', 'call_missed', 'sms_application_decision'],
  dev: ['executor_session'],
  admin: ['agent_store', 'trigger_health', 'workflow_run_failed', 'local_inference_health',
    'deep_crm_tools_changed', 'deep_crm_sync_health', 'trigger_machine_access'],
}

export async function sectionAlertFilter(
  db: Pick<PrismaClient, 'teamSectionRule' | 'guestSetup'>, reader: { teamId: string; userId: string },
): Promise<Prisma.UserAlertWhereInput> {
  const allowed = allowedTeamSections(await readTeamSectionPolicy(db, reader.teamId, reader.userId))
  const excluded = Object.entries(sectionAlertKinds).flatMap(([section, kinds]) =>
    allowed.includes(section as ConfigurableTeamSection) ? [] : kinds)
  return excluded.length ? { kind: { notIn: excluded } } : {}
}
