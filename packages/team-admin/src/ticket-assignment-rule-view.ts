import { TicketChangedStoredConfigSchema, type InactiveAssignmentRule } from '@nessie/schemas'

export const inactiveRuleStatus = (status: string | undefined): Pick<InactiveAssignmentRule, 'status'> =>
  status === 'error' || status === 'needs_reauthorization' ? { status } : {}

export const assignmentRule = (
  trigger: {
    id: string; name: string | null; config: unknown; enabled: boolean; status: string; retiredAt: Date | null
  },
  agentName: string,
  typeId: string | null,
  binding: boolean,
  parsed = TicketChangedStoredConfigSchema.safeParse(trigger.config),
): (InactiveAssignmentRule & { active: boolean; research: boolean; combined?: boolean })[] => {
  if (trigger.retiredAt && binding) return [{ id: trigger.id, name: trigger.name ?? agentName,
    active: false, research: false, removed: true }]
  if (!parsed.success || (!parsed.data.onAssignment && parsed.data.admission !== 'manual')) return []
  const { typeIds } = parsed.data
  return typeIds.length === 0 || (typeId && typeIds.includes(typeId))
    ? [{ id: trigger.id, name: trigger.name ?? agentName,
        active: !trigger.retiredAt && trigger.enabled && trigger.status === 'active',
        combined: parsed.data.admission === 'assignment_and_column',
        research: Boolean(parsed.data.boardResearch), removed: Boolean(trigger.retiredAt),
        ...inactiveRuleStatus(trigger.status) }]
    : []
}
