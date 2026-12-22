import {
  AGENT_PACKAGE_FORMAT, AgentPackageSchema, type AgentPackage, type AgentPackagePlacement,
} from '@nessie/schemas/agent-packages'

export function newTemplatePackage({ name, role, summary, instructions, placement, key }: {
  name: string; role: string; summary: string; instructions: string; placement: AgentPackagePlacement; key: string
}) {
  const draft: AgentPackage = {
    agents: [{
      id: key.slice(0, 30).replace(/-+$/u, ''), instructions: instructions.trim(), name: name.trim(),
      personality: '', role: role.trim(),
    }],
    format: AGENT_PACKAGE_FORMAT,
    interface: 'work',
    key,
    lead: key.slice(0, 30).replace(/-+$/u, ''),
    minimumAge: null,
    offeredTo: 'everyone',
    placement,
    // A ready-made sub-agent's purpose starts as its summary; its own field is on the template's page.
    ...(placement === 'sub_agent' ? { purpose: summary.trim() } : {}),
    summary: summary.trim(),
    team: [],
  }
  return AgentPackageSchema.safeParse(draft)
}
