import type { NessieConfig } from '@nessie/config'
import { isUoaDeploymentConfigured, type HumanAuthorityAdmission, type HumanAuthorityScope } from '@nessie/runtime'
import { isPersonalInferenceBuiltin, type PersonalInferencePrincipal } from '@nessie/schemas'
import { projectLocalInferenceEditorSource } from './personal-inference-binding-authority.js'
import { projectExecutorOwnerReadSource } from './executor-owner-principal.js'
import { projectPersonalInferenceHostFacts, checkPersonalInferenceHostPrincipal } from './personal-inference-host-authority.js'
import type { AvailabilityPageAgent, AvailabilityPageFacts } from './local-inference-page-facts.js'

type ReadAuthority = { principal?: PersonalInferencePrincipal } | Error
type Candidate = { editor?: HumanAuthorityScope; host?: HumanAuthorityScope; principal?: PersonalInferencePrincipal }

/** Read-only source projection, never an execution/preparation token. Structural checks are
 * shared with mutation authority; all owners' live decisions use one batched application call.
 */
export const projectAvailabilityPageAuthorities = async (
  agents: readonly AvailabilityPageAgent[], facts: AvailabilityPageFacts,
  input: { organizationId: string; callerUserId?: string | null; selectedTeamId?: string | null;
    config?: NessieConfig; humanAuthority?: HumanAuthorityAdmission },
): Promise<Map<string, ReadAuthority>> => {
  const candidates = new Map<string, Candidate[] | Error>()
  const scopes = new Map<string, HumanAuthorityScope>()
  const key = (scope: HumanAuthorityScope) => JSON.stringify(scope)
  for (const agent of agents) {
    const builtin = agent.systemManaged && isPersonalInferenceBuiltin(agent)
    const grant = builtin ? facts.grants.find(row => row.agentId === agent.id) : null
    const bindingId = agent.systemManaged ? grant?.localInferenceBindingId : agent.localInferenceBindingId
    if (!bindingId) continue
    try {
      const ownerId = builtin ? input.callerUserId : agent.ownerUserId
      const teamId = builtin ? input.selectedTeamId : agent.teamId
      const binding = facts.bindings.find(row => row.id === bindingId)
      const host = facts.hosts.find(row => row.id === binding?.hostId)
      if (!ownerId || !binding || binding.preparedEditorUserId !== ownerId || binding.status !== 'active') {
        throw new Error('CHATGPT_BINDING_UNAVAILABLE')
      }
      if (!host || host.custodianUserId !== ownerId || host.revokedAt) throw new Error('CHATGPT_HOST_UNAVAILABLE')
      const user = facts.users.find(row => row.id === ownerId) ?? null
      const team = facts.teams.find(row => row.id === teamId) ?? null
      const identities = facts.signIns.find(row => row.userId === ownerId && row.teamId === teamId)?.identities
        .filter(identity => binding.preparedEditorUoaSubject === null
          || binding.preparedEditorUoaSubject === identity.subject) ?? []
      const prepared: Candidate[] = []
      for (const identity of identities.length ? identities : [undefined]) {
        const source = projectLocalInferenceEditorSource({ organizationId: input.organizationId,
          editorUserId: ownerId, teamId, hostId: host.id, modelName: binding.modelName,
          manifestDigest: binding.manifestDigest, ...(identity ? { editorUoaIdentity: identity } : {}) },
        { organization: facts.organization, user, team })
        if (!source.scope && (!user?.member || isUoaDeploymentConfigured())) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
        let principal: PersonalInferencePrincipal | undefined
        let hostScope: HumanAuthorityScope | undefined
        if (host.role === 'chatgpt') {
          if (!input.config || !teamId || host.transport !== 'executor' || host.personalTeamId !== teamId) {
            throw new Error('CHATGPT_HOST_UNAVAILABLE')
          }
          const hostInput = { config: input.config, hostId: host.id, organizationId: input.organizationId,
            teamId, ownerUserId: ownerId }
          const loaded = projectPersonalInferenceHostFacts(hostInput, { ...host,
            personalDelegation: facts.delegations.find(row => row.id === host.personalDelegationId) ?? null })
          const computer = facts.executors.find(row => row.id === host.executorId) ?? null
          const computerOwner = facts.users.find(row => row.id === computer?.pairingOwnerUserId) ?? null
          const computerTeam = facts.teams.find(row => row.id === computer?.pairingTeamId
            || row.externalTeamId === computer?.pairingTeamId) ?? null
          const original = await projectExecutorOwnerReadSource(loaded.principalInput, {
            executor: computer, organization: facts.organization, user: computerOwner, team: computerTeam,
            localTeamMember: Boolean(computerOwner?.member && facts.teamMembers.some(row =>
              row.teamId === computerTeam?.id && row.userId === computerOwner.id)),
          })
          principal = checkPersonalInferenceHostPrincipal(hostInput, loaded.delegation, original.principal)
          hostScope = original.scope
        }
        if (source.scope) scopes.set(key(source.scope), source.scope)
        if (hostScope) scopes.set(key(hostScope), hostScope)
        prepared.push({ editor: source.scope, host: hostScope, principal })
      }
      candidates.set(bindingId, prepared)
    } catch (error) {
      candidates.set(bindingId, error instanceof Error && error.message === 'CHATGPT_EDITOR_PROOF_REQUIRED'
        ? new Error('LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED') : error instanceof Error ? error : new Error('CHATGPT_AUTHORITY_CHANGED'))
    }
  }
  const requested = [...scopes.values()]
  const indices = new Map(requested.map((scope, index) => [key(scope), index]))
  const alternatives = new Map<string, number[]>()
  const required = new Set<number>()
  for (const choices of candidates.values()) {
    if (choices instanceof Error) continue
    const group = [...new Set(choices.flatMap(choice => choice.editor ? [indices.get(key(choice.editor))!] : []))]
    if (group.length) alternatives.set(JSON.stringify(group), group)
    for (const choice of choices) if (choice.host) required.add(indices.get(key(choice.host))!)
  }
  const decisions = requested.length && input.humanAuthority?.readMany
    ? await input.humanAuthority.readMany(requested,
      { alternatives: [...alternatives.values()], required: [...required] }) : []
  const byScope = new Map(requested.map((scope, index) => [key(scope), decisions[index]]))
  return new Map<string, ReadAuthority>([...candidates].map(([bindingId, choices]): [string, ReadAuthority] => {
    if (choices instanceof Error) return [bindingId, choices]
    const allowed = choices.find(choice => [choice.editor, choice.host].every(scope =>
      !scope || byScope.get(key(scope))?.status === 'allowed'))
    if (allowed) return [bindingId, { ...(allowed.principal ? { principal: allowed.principal } : {}) }]
    const editors = choices.filter(choice => !choice.editor || byScope.get(key(choice.editor))?.status === 'allowed')
    if (editors.some(choice => choice.host && byScope.get(key(choice.host))?.status === 'denied')) {
      return [bindingId, new Error('CHATGPT_TEAM_ACCESS_REVOKED')]
    }
    const considered = editors.length ? editors : choices
    const unavailable = considered.some(choice =>
      [choice.editor, ...(editors.length ? [choice.host] : [])].some(scope => scope
        && (!byScope.get(key(scope)) || byScope.get(key(scope))?.status === 'unavailable')))
    return [bindingId, new Error(unavailable ? 'CHATGPT_AUTHORITY_UNAVAILABLE' : 'LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED')]
  }))
}
