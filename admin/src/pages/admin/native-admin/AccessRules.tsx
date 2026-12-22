import { useTranslation } from 'react-i18next'
import { POLICY_RESOURCE_TYPES } from '../../../facades/policy/form'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'
import { useAccessRules } from '../../PolicyPage'
import { AdminContent, useAdminList } from './AdminContent'

type Model = ReturnType<typeof useAccessRules>

function creator(model: Model, cancel: string): AdminSheet {
  const { t, newResourceType, changeResource, availableActions, newAction, setNewAction, newEffect, setNewEffect,
    newRole, setNewRole, roles, resourceLabels, actionLabels, roleLabels, scopeHint, createErrors, createRule } = model
  const disabled = createRule.isPending
  const close = () => { if (!disabled) model.setCreateOpen(false) }
  const items: AdminItem[] = []
  if (disabled) items.push({ id: 'saving', kind: 'loading', label: t('policy.createTitle') })
  else {
    items.push({ id: 'resource', kind: 'select', label: t('policy.resourceType'), selected: newResourceType,
      choices: POLICY_RESOURCE_TYPES.map(id => ({ id, label: resourceLabels[id]!, run: () => changeResource(id) })) })
    if (scopeHint) items.push({ id: 'scope', kind: 'notice', label: scopeHint })
    items.push({ id: 'action', kind: 'select', label: t('policy.actionLabel'), selected: newAction,
      choices: availableActions.map(id => ({ id, label: actionLabels[id]!, run: () => setNewAction(id) })) },
    { id: 'effect', kind: 'chips', label: t('policy.effect'), selected: newEffect,
      choices: (['allow', 'deny'] as const).map(id => ({ id, label: t(`policy.${id}`), run: () => setNewEffect(id) })) },
    { id: 'role', kind: 'select', label: t('policy.roleLabel'), selected: newRole,
      choices: roles.map(id => ({ id, label: roleLabels[id]!, run: () => setNewRole(id) })) })
    const errors = [createErrors.formError, ...Object.values(createErrors.fieldErrors)].filter(Boolean)
    if (errors.length) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: errors.join('\n') })
  }
  items.push({ id: 'save', kind: 'button', label: t('policy.create'), disabled, primary: true, run: model.create },
    { id: 'cancel', kind: 'button', label: cancel, disabled, run: close })
  return { title: t('policy.createTitle'), close, items }
}

function deletion(model: Model, cancel: string): AdminSheet | undefined {
  const { pendingDeleteRule, deletion, t, deleteErrors, deleteRule, remove, setPendingDeleteId } = model
  if (!pendingDeleteRule || pendingDeleteRule.defaultRule === 'protected' || !deletion) return
  const disabled = deleteRule.isPending
  const close = () => { if (!disabled) setPendingDeleteId(null) }
  const items: AdminItem[] = [{ id: 'consequence', kind: 'notice', tone: 'warning', label: deletion }]
  if (deleteErrors.formError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: deleteErrors.formError })
  items.push({ id: 'confirm', kind: 'button', label: t('policy.deleteRule'), danger: true,
    disabled, primary: true, run: remove },
  { id: 'cancel', kind: 'button', label: cancel, disabled, run: close })
  return { title: t('rootPages.deleteAccessRuleTitle'), close, items }
}

export default function AccessRules({ publish }: AdminPublisher) {
  const model = useAccessRules()
  const { t: common } = useTranslation('common')
  const { state, footer } = useAdminList()
  const { t, rows, createOpen, setCreateOpen, createRule, resourceLabels, actionLabels, detail,
    setPendingDeleteId, deleteRule } = model
  const pending = state(rows.query, t('rootPages.accessRulesLoadFailed'))
  const items: AdminItem[] = [
    { id: 'info', kind: 'row', label: t('policy.rules'), detail: t('policy.defaultRulesDescription') },
    { id: 'new', kind: 'button', label: t('policy.createTitle'), primary: true,
      run: () => { createRule.reset(); setCreateOpen(true) } },
  ]
  if (pending) items.push(...pending)
  else {
    if (!rows.items.length) items.push({ id: 'empty', kind: 'empty', label: t('rootPages.noAccessRules') })
    for (const rule of rows.items) {
      const label = [resourceLabels[rule.resourceType] ?? rule.resourceType,
        actionLabels[rule.action] ?? rule.action].join(' · ')
      const locked = rule.defaultRule === 'protected'
      items.push({ id: rule.id, kind: 'row', label, detail: [detail(rule), locked && t('policy.cannotDelete')]
        .filter(Boolean).join('\n'), meta: [t(rule.effect === 'allow' ? 'policy.allow' : 'policy.deny'),
          rule.defaultRule && t('policy.default')].filter(Boolean).join(' · '),
        choices: locked ? undefined : [{ id: 'delete', danger: true, label: t('policy.delete'),
          run: () => { deleteRule.reset(); setPendingDeleteId(rule.id) } }] })
    }
    items.push(...footer(rows))
  }
  return <AdminContent publish={publish} title={t('rootPages.accessRulesTitle')} items={items}
    sheet={createOpen ? creator(model, common('cancel')) : !pending ? deletion(model, common('cancel')) : undefined} />
}
