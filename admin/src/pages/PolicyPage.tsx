import type { PolicyAction, PolicyResourceType } from '@nessie/schemas'
import { useIsSuperAdmin } from '../facades/auth/hooks'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pill } from '../components/primitives/Pill'
import { Dialog } from '../components/shared/Dialog'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { FormActions, FormError } from '../components/shared/FormActions'
import { FormField } from '../components/shared/FormField'
import { Select } from '../components/shared/FormControls'
import { Section } from '../components/shared/PageBody'
import { SettingsPanel } from '../components/shared/SettingsPanel'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { DataTable } from '../components/shared/DataTable'
import { SuperAdminGate } from '../components/shared/SuperAdminGate'
import { EMPTY_FORM_ERRORS, toFormErrors } from '../facades/forms/form-errors'

import { usePolicyRules, useCreatePolicyRule, useDeletePolicyRule, type PolicyRule } from '../facades/policy/hooks'

import { POLICY_RESOURCE_TYPES, POLICY_FORM_ACTIONS, policyActionsFor, isNativeFinanceRule } from '../facades/policy/form'

// A binding names a role; `*` is every role. The picker offers exactly the
// roles a member can hold, so a rule can no longer be bound to a typo that
// matches nobody.
const ROLES = ['*', 'owner', 'admin', 'member', 'viewer'] as const
const bindingPhrase = (rule: PolicyRule, rolePhrase: Record<string, string>, nobody: string): string => {
  const roles = rule.bindings.map((binding) =>
    binding.actorType === 'role'
      ? rolePhrase[binding.actorId] ?? binding.actorId
      : `${binding.actorType} ${binding.actorId}`)
  return roles.length === 0 ? nobody : roles.join(', ')
}

export const useAccessRules = () => {
  const { t } = useTranslation('operations')
  const isSuperAdmin = useIsSuperAdmin()
  const [createOpen, setCreateOpen] = useState(false)
  const [newResourceType, setNewResourceType] = useState<PolicyResourceType>('agent')
  const [newAction, setNewAction] = useState<PolicyAction>('view')
  const [newEffect, setNewEffect] = useState<'allow' | 'deny'>('allow')
  const [newRole, setNewRole] = useState<(typeof ROLES)[number]>('*')
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)

  const rows = usePolicyRules()
  const createRule = useCreatePolicyRule()
  const deleteRule = useDeletePolicyRule()

  const create = () => {
    if (!isSuperAdmin || createRule.isPending) return
    createRule.mutate({
      resourceType: newResourceType,
      action: newAction,
      effect: newEffect,
      bindings: [{ actorType: 'role', actorId: newRole }],
    }, { onSuccess: () => setCreateOpen(false) })
  }

  const createErrors = createRule.isError ? toFormErrors(createRule.error) : EMPTY_FORM_ERRORS
  const deleteErrors = deleteRule.isError ? toFormErrors(deleteRule.error) : EMPTY_FORM_ERRORS
  const pendingDeleteRule = rows.items.find((rule) => rule.id === pendingDeleteId) ?? null
  const resourceLabels: Record<string, string> = Object.fromEntries(
    POLICY_RESOURCE_TYPES.map((resource) => [resource, t(`policy.resource.${resource}`)]),
  )
  const availableActions = policyActionsFor(newResourceType)
  const actionLabels: Record<string, string> = Object.fromEntries(
    POLICY_FORM_ACTIONS.map((action) => [action, t(`policy.action.${action}`)]),
  )
  const roleLabels: Record<string, string> = Object.fromEntries(
    ROLES.map((role) => [role, t(`policy.role.${role === '*' ? 'all' : role}`)]),
  )
  const rolePhrases: Record<string, string> = Object.fromEntries(
    ROLES.map((role) => [role, t(`policy.rolePhrase.${role === '*' ? 'all' : role}`)]),
  )

  const changeResource = (resource: PolicyResourceType) => {
    setNewResourceType(resource)
    if (!policyActionsFor(resource).includes(newAction)) setNewAction('view')
  }
  const detail = (rule: PolicyRule) => t('policy.ruleApplies', {
    roles: bindingPhrase(rule, rolePhrases, t('policy.nobody')),
    scope: rule.scope === 'organization' ? t('policy.wholeOrganisation')
      : t('policy.scopeNamed', { scope: rule.scope, id: rule.scopeId.slice(0, 8) }),
    priority: rule.priority,
  })
  const rule = pendingDeleteRule
  const deletion = rule ? t('policy.ruleDeleteBody', {
    resource: resourceLabels[rule.resourceType] ?? rule.resourceType,
    action: actionLabels[rule.action] ?? rule.action,
    roles: bindingPhrase(rule, rolePhrases, t('policy.nobody')),
  }) + (rule.defaultRule === 'restored' ? ' ' + t('policy.protectedDeleteBody') : '') : undefined
  const remove = () => {
    if (!isSuperAdmin || !rule || rule.defaultRule === 'protected' || deleteRule.isPending) return
    deleteRule.mutate(rule.id, { onSuccess: () => setPendingDeleteId(null) })
  }
  const scopeHint = isNativeFinanceRule(newResourceType)
    ? t(newResourceType === 'finance_cash' ? 'policy.financeCashReceiptScope'
      : newResourceType === 'finance_cash_recovery' ? 'policy.financeCashRecoveryScope' : 'policy.financeNativeScope')
    : newResourceType === 'finance_draft' ? t('policy.financeDraftScope')
      : newResourceType === 'finance_books' ? t('policy.financeBooksScope') : undefined
  return { t, isSuperAdmin, rows, createOpen, setCreateOpen, createRule, create, createErrors,
    deleteRule, pendingDeleteRule, setPendingDeleteId, deleteErrors, remove, deletion, detail,
    resourceLabels, actionLabels, roleLabels, availableActions, newResourceType, changeResource,
    newAction, setNewAction, newEffect, setNewEffect, newRole, setNewRole, scopeHint, roles: ROLES }
}

export const PolicyPage = () => {
  const { t, isSuperAdmin, rows, createOpen, setCreateOpen, createRule, create, createErrors,
    deleteRule, pendingDeleteRule, setPendingDeleteId, deleteErrors, remove, deletion, detail,
    resourceLabels, actionLabels, roleLabels, availableActions, newResourceType, changeResource,
    newAction, setNewAction, newEffect, setNewEffect, newRole, setNewRole, scopeHint } = useAccessRules()
  return (
    <section className="flex h-full min-h-0 flex-col">
      {/* The header is always rendered: a refusal is a state of this screen,
          not a screen of its own, so Back never disappears with it. */}
      <SettingsPanel
        actions={isSuperAdmin ? [{ id: 'create-rule', label: t('policy.createTitle'), priority: 100, primary: true,
          onSelect: () => { createRule.reset(); setCreateOpen(true) } }] : []}
        eyebrow={t('rootPages.advanced')}
        footer={isSuperAdmin ? (
          <PaginationFooter
                    canNext={rows.canNext}
                    canPrevious={rows.canPrevious}
                    label={rows.label}
                    onPageChange={rows.onPageChange}
                    onPageSizeChange={rows.onPageSizeChange}
                    page={rows.page}
                    pageCount={rows.pageCount}
                    pageSize={rows.pageSize}
                  />
        ) : undefined}
        title={t('rootPages.accessRulesTitle')}
      >
      <SuperAdminGate>

          <Section
            description={t('policy.defaultRulesDescription')}
            title={t('policy.rules')}
          >
            <FormError>{deleteErrors.formError}</FormError>

            <QueryState
              emptyLabel={t('rootPages.noAccessRules')}
              errorLabel={t('rootPages.accessRulesLoadFailed')}
              isEmpty={rows.items.length === 0}
              loadingLabel={t('rootPages.accessRulesLoading')}
              query={rows.query}
            >
              {() => (
                <>
                  <DataTable
                    columns={[
                      { key: 'rule', header: t('policy.rules'), render: (rule) => <>
                        {isNativeFinanceRule(rule.resourceType)
                          ? <span>{resourceLabels[rule.resourceType]} · {actionLabels[rule.action]}</span>
                          : <code>{rule.resourceType}.{rule.action}</code>}
                        <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">
                          {detail(rule)}
                        </span>
                      </> },
                      { key: 'effect', header: t('policy.effect'), render: (rule) => <span className="flex flex-wrap gap-2">
                        <Pill radius="chip" size="sm" tone={rule.effect === 'allow' ? 'success' : 'danger'}>
                          {rule.effect === 'allow' ? t('policy.allow') : t('policy.deny')}
                        </Pill>
                        {rule.defaultRule ? <Pill radius="chip" size="sm" tone="muted" uppercase={false}>
                          {t('policy.default')}
                        </Pill> : null}
                      </span> },
                      { key: 'delete', header: t('policy.delete'), align: 'right', render: (rule) =>
                        rule.defaultRule === 'protected'
                          ? <span className="text-xs text-[color:var(--tx3)]">{t('policy.cannotDelete')}</span>
                          : <button className="admin-button admin-button-secondary admin-button-compact admin-button-danger"
                            onClick={() => setPendingDeleteId(rule.id)} type="button">{t('policy.delete')}</button> },
                    ]}
                    expandable={false} label={t('rootPages.accessRulesTitle')} rowKey={(rule) => rule.id} rows={rows.items}
                  />
                </>
              )}
            </QueryState>
          </Section>
        <Dialog dismissDisabled={createRule.isPending} onClose={() => setCreateOpen(false)} open={createOpen} title={t('policy.createTitle')}>
              <form className="grid gap-3" onSubmit={event => { event.preventDefault(); create() }}>
                {scopeHint ? <p className="text-sm text-[color:var(--tx2)]">{scopeHint}</p> : null}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField error={createErrors.fieldErrors.resourceType} label={t('policy.resourceType')} required>
                    <Select onChange={(e) => changeResource(e.target.value as PolicyResourceType)}
                      value={newResourceType}>
                      {POLICY_RESOURCE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {resourceLabels[t]}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField error={createErrors.fieldErrors.action} label={t('policy.actionLabel')} required>
                    <Select onChange={(e) => setNewAction(e.target.value as PolicyAction)} value={newAction}>
                      {availableActions.map((a) => (
                        <option key={a} value={a}>
                          {actionLabels[a]}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField error={createErrors.fieldErrors.effect} label={t('policy.effect')} required>
                    <Select onChange={(e) => setNewEffect(e.target.value as 'allow' | 'deny')} value={newEffect}>
                      <option value="allow">{t('policy.allow')}</option>
                      <option value="deny">{t('policy.deny')}</option>
                    </Select>
                  </FormField>
                  <FormField error={createErrors.fieldErrors.bindings} label={t('policy.roleLabel')} required>
                    <Select
                      onChange={(e) => setNewRole(e.target.value as (typeof ROLES)[number])}
                      value={newRole}
                    >
                      {ROLES.map((role) => (
                        <option key={role} value={role}>
                          {roleLabels[role]}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                </div>

                <FormError>{createErrors.formError}</FormError>

                <FormActions>
                  <button className="admin-button admin-button-primary" disabled={createRule.isPending} type="submit">
                    {t('policy.create')}
                  </button>
                </FormActions>
              </form>
        </Dialog>


        <ConfirmDialog
          body={deletion}
          confirmLabel={t('policy.deleteRule')}
          destructive
          onCancel={() => setPendingDeleteId(null)}
          onConfirm={remove}
          open={pendingDeleteRule !== null}
          pending={deleteRule.isPending}
          title={t('rootPages.deleteAccessRuleTitle')}
        />
      </SuperAdminGate>
      </SettingsPanel>
    </section>
  )
}
