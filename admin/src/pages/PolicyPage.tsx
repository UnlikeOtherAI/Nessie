import { useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../providers/useContentMutation'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Pill } from '../components/primitives/Pill'
import { Card } from '../components/shared/Card'
import { ConfirmDialog } from '../components/shared/ConfirmDialog'
import { FormActions, FormError } from '../components/shared/FormActions'
import { FormField } from '../components/shared/FormField'
import { Select } from '../components/shared/FormControls'
import { PageBody, Section } from '../components/shared/PageBody'
import { PaginationFooter } from '../components/shared/PaginationFooter'
import { QueryState } from '../components/shared/QueryState'
import { Row, RowList } from '../components/shared/RowList'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { OrganizationAdminGate } from '../components/shared/OrganizationAdminGate'
import { useIsOrganizationAdmin } from '../facades/auth/hooks'
import { EMPTY_FORM_ERRORS, toFormErrors } from '../facades/forms/form-errors'
import { policyKeys } from '../lib/query-keys'
import { useApiClient } from '../providers/ApiClientProvider'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { usePagedList } from '../facades/pagination/usePagedList'

type PolicyRule = {
  id: string
  scope: string
  scopeId: string
  resourceType: string
  action: string
  effect: string
  priority: number
  conditions: Record<string, unknown> | null
  bindings: Array<{ id: string; actorType: string; actorId: string }>
  /**
   * A rule every organisation starts with: `restored` comes back with the next
   * update if deleted; `protected` cannot be deleted (the API refuses).
   */
  defaultRule: 'protected' | 'restored' | null
  createdAt: string
}

const RESOURCE_TYPES = ['agent', 'channel', 'project', 'tool', 'session', 'task', 'admin']
const ACTIONS = ['view', 'invoke', 'create', 'edit', 'bind', 'admin', 'approve']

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

export const PolicyPage = () => {
  const { t } = useTranslation('operations')
  const { me } = useAuthSession()
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  // Still the page's own flag: the rules query below must stay disabled for a
  // non-owner, exactly as before OrganizationAdminGate wrapped the render.
  const isOrganizationAdmin = useIsOrganizationAdmin()

  const [newResourceType, setNewResourceType] = useState('agent')
  const [newAction, setNewAction] = useState('view')
  const [newEffect, setNewEffect] = useState('allow')
  const [newRole, setNewRole] = useState<(typeof ROLES)[number]>('*')
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)

  // Not a raw key: `policyKeys.rules` is the factory; 'page' only distinguishes
  // this hook's own cache entry. See AuditLogPage's identical note.
  const cacheKey = [...policyKeys.rules, 'page']

  const rows = usePagedList<PolicyRule>({
    enabled: isOrganizationAdmin,
    path: '/api/policy/rules',
    queryKey: cacheKey,
  })

  const createRule = useMutation({
    mutationFn: (input: {
      resourceType: string
      action: string
      effect: string
      bindings: Array<{ actorType: string; actorId: string }>
    }) =>
      apiClient.post('/api/policy/rules', {
        scope: 'organization',
        scopeId: me?.context.organizationId,
        ...input,
        priority: 100,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: policyKeys.rules })
    },
  })

  const deleteRule = useMutation({
    mutationFn: (ruleId: string) => apiClient.delete(`/api/policy/rules/${ruleId}`),
    onSuccess: () => {
      setPendingDeleteId(null)
      void queryClient.invalidateQueries({ queryKey: policyKeys.rules })
    },
  })

  const handleCreate = (e: FormEvent) => {
    e.preventDefault()
    createRule.mutate({
      resourceType: newResourceType,
      action: newAction,
      effect: newEffect,
      bindings: [{ actorType: 'role', actorId: newRole }],
    })
  }

  const createErrors = createRule.isError ? toFormErrors(createRule.error) : EMPTY_FORM_ERRORS
  const deleteErrors = deleteRule.isError ? toFormErrors(deleteRule.error) : EMPTY_FORM_ERRORS
  const pendingDeleteRule = rows.items.find((rule) => rule.id === pendingDeleteId) ?? null
  const resourceLabels: Record<string, string> = Object.fromEntries(
    RESOURCE_TYPES.map((resource) => [resource, t(`policy.resource.${resource}`)]),
  )
  const actionLabels: Record<string, string> = Object.fromEntries(
    ACTIONS.map((action) => [action, t(`policy.action.${action}`)]),
  )
  const roleLabels: Record<string, string> = Object.fromEntries(
    ROLES.map((role) => [role, t(`policy.role.${role === '*' ? 'all' : role}`)]),
  )
  const rolePhrases: Record<string, string> = Object.fromEntries(
    ROLES.map((role) => [role, t(`policy.rolePhrase.${role === '*' ? 'all' : role}`)]),
  )

  return (
    <section className="flex h-full min-h-0 flex-col">
      {/* The header is always rendered: a refusal is a state of this screen,
          not a screen of its own, so Back never disappears with it. */}
      <ScreenHeader eyebrow={t('rootPages.advanced')} title={t('rootPages.accessRulesTitle')} />
      <OrganizationAdminGate>
        <PageBody>
          <Section title={t('policy.createTitle')}>
            <Card variant="section">
              <form className="grid gap-3" onSubmit={handleCreate}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <FormField error={createErrors.fieldErrors.resourceType} label={t('policy.resourceType')} required>
                    <Select onChange={(e) => setNewResourceType(e.target.value)} value={newResourceType}>
                      {RESOURCE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {resourceLabels[t] ?? t}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField error={createErrors.fieldErrors.action} label={t('policy.actionLabel')} required>
                    <Select onChange={(e) => setNewAction(e.target.value)} value={newAction}>
                      {ACTIONS.map((a) => (
                        <option key={a} value={a}>
                          {actionLabels[a] ?? a}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                  <FormField error={createErrors.fieldErrors.effect} label={t('policy.effect')} required>
                    <Select onChange={(e) => setNewEffect(e.target.value)} value={newEffect}>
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
            </Card>
          </Section>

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
                  <RowList label={t('rootPages.accessRulesTitle')}>
                    {rows.items.map((rule) => (
                      <Row
                        key={rule.id}
                        title={
                          <span className="flex flex-wrap items-center gap-2">
                            <Pill radius="chip" size="sm" tone={rule.effect === 'allow' ? 'success' : 'danger'}>
                              {rule.effect === 'allow' ? t('policy.allow') : t('policy.deny')}
                            </Pill>
                            <span className="font-mono text-[color:var(--tx)]">
                              {rule.resourceType}.{rule.action}
                            </span>
                            {rule.defaultRule ? (
                                <Pill radius="chip" size="sm" tone="muted" uppercase={false}>{t('policy.default')}</Pill>
                            ) : null}
                          </span>
                        }
                        trailing={
                          rule.defaultRule === 'protected' ? (
                            <span className="text-xs text-[color:var(--tx3)]">{t('policy.cannotDelete')}</span>
                          ) : (
                            <button
                              className="admin-button admin-button-secondary admin-button-compact admin-button-danger"
                              onClick={() => setPendingDeleteId(rule.id)}
                              type="button"
                            >
                              {t('policy.delete')}
                            </button>
                          )
                        }
                      >
                        {/* A sentence, so it wraps on a phone rather than being cut off. */}
                        <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">
                          {t('policy.ruleApplies', {
                            roles: bindingPhrase(rule, rolePhrases, t('policy.nobody')),
                            scope: rule.scope === 'organization'
                              ? t('policy.wholeOrganisation')
                              : t('policy.scopeNamed', { scope: rule.scope, id: rule.scopeId.slice(0, 8) }),
                            priority: rule.priority,
                          })}
                        </span>
                      </Row>
                    ))}
                  </RowList>
                  <PaginationFooter
                    canNext={rows.canNext}
                    canPrevious={rows.canPrevious}
                    hideWhenSinglePage
                    label={rows.label}
                    onPageChange={rows.onPageChange}
                    onPageSizeChange={rows.onPageSizeChange}
                    page={rows.page}
                    pageCount={rows.pageCount}
                    pageSize={rows.pageSize}
                  />
                </>
              )}
            </QueryState>
          </Section>
        </PageBody>

        <ConfirmDialog
          body={
            pendingDeleteRule
              ? t('policy.ruleDeleteBody', {
                resource: resourceLabels[pendingDeleteRule.resourceType] ?? pendingDeleteRule.resourceType,
                action: actionLabels[pendingDeleteRule.action] ?? pendingDeleteRule.action,
                roles: bindingPhrase(pendingDeleteRule, rolePhrases, t('policy.nobody')),
              })
                + (pendingDeleteRule.defaultRule === 'restored'
                  ? ` ${t('policy.protectedDeleteBody')}`
                  : '')
              : undefined
          }
          confirmLabel={t('policy.deleteRule')}
          destructive
          onCancel={() => setPendingDeleteId(null)}
          onConfirm={() => {
            if (pendingDeleteId) deleteRule.mutate(pendingDeleteId)
          }}
          open={pendingDeleteId !== null}
          pending={deleteRule.isPending}
          title={t('rootPages.deleteAccessRuleTitle')}
        />
      </OrganizationAdminGate>
    </section>
  )
}
