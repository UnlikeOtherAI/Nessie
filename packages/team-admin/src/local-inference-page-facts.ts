import { availabilityPageFactsSql } from './local-inference-page-sql.js'
import { type PrismaClient, type AgentLocalInferenceBinding, type LocalInferenceHost,
  type Executor, type ExecutorTeamAccess, type ExecutorPersonalInferenceDelegation, type LocalInferenceResource,
  type ScopedSetting, type ModelSubscriptionAgentGrant, type Team, type Agent } from '@prisma/client'
import { decodePrismaJsonRow } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'

export type AvailabilityPageAgent = Pick<Agent, 'id' | 'localInferenceBindingId' | 'ownerUserId' | 'provider' | 'model'
  | 'teamId' | 'visibility' | 'systemManaged' | 'agentKind' | 'systemSlug'>
type UserSource = { id: string; uoaSub: string | null; tokenVersion: number; member: boolean }
export type AvailabilityPageFacts = {
  grants: ModelSubscriptionAgentGrant[]; bindings: AgentLocalInferenceBinding[]; hosts: LocalInferenceHost[]
  executors: Executor[]; shares: ExecutorTeamAccess[]; delegations: ExecutorPersonalInferenceDelegation[]
  resources: LocalInferenceResource[]; settings: ScopedSetting[]; teams: Team[]; users: UserSource[]
  organization: { externalOrgId: string | null } | null
  teamMembers: Array<{ teamId: string; userId: string }>; occupied: Array<{ id: string; count: number }>
  signIns: Array<{ userId: string; teamId: string; identities: UoaSessionIdentity[] }>
}

/** All rows are bounded by this entitled page, its referenced hosts and its effective owners.
 * Each source table is read once, including grants, shares, settings and open-sign-in candidates.
 * JSON-valued inventories and source envelopes are never recursively renamed or interpreted.
 */
export const readAvailabilityPageFacts = async (
  prisma: PrismaClient, agents: readonly AvailabilityPageAgent[],
  input: { organizationId: string; callerUserId?: string | null; selectedTeamId?: string | null },
): Promise<AvailabilityPageFacts> => {
  const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>(availabilityPageFactsSql(agents, input))
  const raw = rows[0]!
  const table = <Row>(model: string, key: string): Row[] => ((raw[key] ?? []) as unknown[])
    .map(value => decodePrismaJsonRow<Row>(model, value)!)
  return {
    grants: table('ModelSubscriptionAgentGrant', 'grants'), bindings: table('AgentLocalInferenceBinding', 'bindings'),
    hosts: table('LocalInferenceHost', 'hosts'), executors: table('Executor', 'executors'),
    shares: table('ExecutorTeamAccess', 'shares'), delegations: table('ExecutorPersonalInferenceDelegation', 'delegations'),
    resources: table('LocalInferenceResource', 'resources'), settings: table('ScopedSetting', 'settings'),
    teams: table('Team', 'teams'), users: (raw.users ?? []) as UserSource[],
    organization: raw.organization as AvailabilityPageFacts['organization'],
    teamMembers: (raw.teamMembers ?? []) as AvailabilityPageFacts['teamMembers'],
    occupied: (raw.occupied ?? []) as AvailabilityPageFacts['occupied'],
    signIns: (raw.signIns ?? []) as AvailabilityPageFacts['signIns'],
  }
}
