import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { PolicyActionSchema, type PolicyResourceType } from '@nessie/schemas'
import { POLICY_RESOURCE_TYPES, policyActionsFor, isTeamFinanceRule, isNativeFinanceRule,
  policyRuleBody, type CreateRuleInput } from '../src/facades/policy/form'

const matrix = {
  finance_issuer: ['view', 'admin'], finance_invoice: ['view', 'create', 'assign', 'edit'],
  finance_credit: ['view', 'create'], finance_settlement: ['view', 'create', 'link', 'revoke'],
  finance_forecast: ['view', 'create'],
  finance_cash: ['view', 'create', 'edit', 'link', 'revoke', 'bind'],
  finance_cash_recovery: ['view'], finance_payroll_people: ['view', 'create', 'edit'],
  finance_payroll_run: ['view', 'create', 'edit', 'approve', 'export'], finance_payroll_setup: ['view', 'admin', 'bind'],
} as const
const resources = Object.keys(matrix) as Array<keyof typeof matrix>
const context = { organizationId: 'org', teamId: 'selected-team', projectId: 'ambient-project' }
const input: CreateRuleInput = { resourceType: 'finance_invoice', action: 'create', effect: 'allow',
  bindings: [{ actorType: 'role', actorId: 'member' }] }

test('the existing Access rules form offers exactly the independent native resource/action matrix', () => {
  for (const resource of resources) {
    assert.ok(POLICY_RESOURCE_TYPES.includes(resource))
    assert.deepEqual(policyActionsFor(resource), matrix[resource])
    assert.equal(isTeamFinanceRule(resource), true)
    assert.equal(isNativeFinanceRule(resource), true)
  }
  assert.deepEqual(policyActionsFor('finance_draft'), ['view', 'create', 'edit', 'revoke', 'admin'])
  assert.deepEqual(policyActionsFor('finance_books'), ['view', 'admin'])
  assert.deepEqual(policyActionsFor('agent'), ['view', 'invoke', 'create', 'edit', 'bind', 'admin', 'approve'])
})

test('all valid native actions force current selected-team scope and retain exact effect/bindings', () => {
  for (const resourceType of resources) for (const action of matrix[resourceType]) for (const effect of ['allow', 'deny'] as const) {
    const value = { ...input, resourceType, action, effect }
    const body = policyRuleBody(value, context)
    assert.deepEqual(body, { ...value, scope: 'team', scopeId: 'selected-team', priority: 100 })
    assert.equal(policyRuleBody(value, { ...context, teamId: 'next-team' }).scopeId, 'next-team')
    const forged = { ...value, scope: 'organization', scopeId: 'foreign-team', priority: 999 }
    assert.deepEqual(policyRuleBody(forged, context), body, 'caller input cannot override the scope fence')
  }
  assert.equal(policyRuleBody({ ...input, resourceType: 'agent' }, context).scope, 'organization')
})

test('missing selected team and every invalid native action refuse before API submission', () => {
  for (const resourceType of resources) {
    assert.throws(() => policyRuleBody({ ...input, resourceType, action: 'view' }, { organizationId: 'org' }),
      { code: 'FORBIDDEN', status: 403 })
    const invalid = PolicyActionSchema.options.filter(action =>
      !(matrix[resourceType] as readonly string[]).includes(action))
    for (const action of invalid)
      assert.throws(() => policyRuleBody({ ...input, resourceType, action }, context),
        { code: 'VALIDATION_ERROR', status: 400 })
  }
  for (const resourceType of ['finance_draft', 'finance_books'] as PolicyResourceType[])
    assert.equal(policyRuleBody({ ...input, resourceType, action: 'view' }, context).scopeId, 'selected-team')
})

test('every new native choice and scope explanation has nonempty policy copy in all supported locales', () => {
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
    const policy = JSON.parse(readFileSync(new URL('../src/i18n/locales/' + locale + '/operations.json', import.meta.url), 'utf8')).policy
    assert.ok(policy.financeNativeScope.trim())
    assert.ok(policy.financeCashReceiptScope.includes(policy.action.view))
    assert.ok(policy.financeCashRecoveryScope.trim())
    for (const resourceType of resources) {
      assert.ok(policy.resource[resourceType].trim(), locale + ' ' + resourceType)
      assert.notEqual(policy.resource[resourceType], resourceType)
      for (const action of matrix[resourceType]) assert.ok(policy.action[action].trim(), locale + ' ' + action)
    }
  }
})
