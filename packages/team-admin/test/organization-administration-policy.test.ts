import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveDecision, type PolicyRuleRow, type PolicyScopeChain } from '../src/policy-check.js'

const chain = (overrides: Partial<PolicyScopeChain>): PolicyScopeChain => ({
  actorId: 'person', actorRoles: [], scopeIds: ['org'], ...overrides,
})
const rule = (input: Partial<PolicyRuleRow> & Pick<PolicyRuleRow, 'id' | 'effect'>): PolicyRuleRow => ({
  actorId: '*', actorType: 'role', action: 'invoke', conditions: null, priority: 1,
  resourceType: 'tool', scope: 'organization', scopeId: 'org', ...input,
})

test('owner and admin role bindings have equal allow, deny and approval meaning', () => {
  for (const binding of ['owner', 'admin']) {
    for (const role of ['owner', 'admin', 'member', 'viewer']) {
      const actor = chain({ actorRoles: [role] })
      const manager = role === 'owner' || role === 'admin'
      const bound = { actorId: binding, actorType: 'role', id: `manager-${binding}` }
      const allow = rule({ ...bound, effect: 'allow' })
      assert.equal(resolveDecision([allow], actor).allowed, manager, `${binding} allow for ${role}`)
      const denied = resolveDecision([allow, rule({ ...bound, effect: 'deny', id: 'deny' })], actor)
      assert.equal(denied.allowed, false)
      if (manager) assert.equal(denied.reasonCode, 'EXPLICIT_DENY')
      const approval = rule({ ...bound, effect: 'allow', conditions: { requiresApproval: true } })
      assert.equal(resolveDecision([approval], actor).allowed, false)
      assert.equal(resolveDecision([approval], actor, { approvalSatisfied: true }).allowed, manager)
      assert.deepEqual(actor.actorRoles, [role], 'permission matching never rewrites actual roles')
    }
  }
})
