import { SECRET_FIELD_LIMITS } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { scopeCanLock, useCreateKey } from '../../../components/features/settings/CreateSecretDialog'
import { useEditKey } from '../../../components/features/settings/EditSecretDialog'
import { secretScopeLabel, type SecretRow } from '../../../components/features/settings/SecretMetadataTable'
import { settingsRevealCopy } from '../../../components/features/settings/secret-reveal-settings-copy'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, FormValues } from '../../../lib/native-admin-presentation'
import { useSecretsPanel } from '../../settings/SecretsPanel'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type Panel = ReturnType<typeof useSecretsPanel>
type Props = { frame: AccountFrame; model: Panel }

export function SecurityKeys({ frame }: { frame: AccountFrame }) {
  const model = useSecretsPanel()
  const { t, query, tab, setTab, tabRows, pageRows, page, pageCount, pageSize, start, end, feedback } = model
  const { state, footer } = useAdminList()
  const [selected, select] = useState<string>()
  const items = [...frame.items]
  const active = tab === 'active'
  items.push({ id: 'intro', kind: 'row', label: t('secrets.intro'),
    detail: [t('secrets.metadataNotice'), t('secrets.cascade')].join('\n') },
  { id: 'new-key', kind: 'button', primary: true, label: t('secrets.addKey'),
    run: () => { model.setFeedback(null); model.setCreateOpen(true) } },
  { id: 'revoked', kind: 'switchRow', checked: !active, label: t('secrets.showRevoked'),
    run: () => setTab(active ? 'revoked' : 'active') })
  if (feedback) items.push({ id: 'feedback', kind: 'notice', label: feedback.message,
    tone: feedback.kind === 'success' ? 'success' : 'danger' })
  const pending = state(query)
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  if (!pageRows.length) items.push({ id: 'empty', kind: 'empty', label: t('secrets.empty.' + tab) })
  for (const row of pageRows) {
    const scope = secretScopeLabel(row.scopeType, t)
    const inherited = row.lockedBy ?? row.overriddenBy
    const status = !active ? t('secrets.statuses.' + row.status)
      : inherited ? t(row.lockedBy ? 'secrets.lockedBy' : 'secrets.overriddenBy', {
        scope: secretScopeLabel(inherited.scopeType, t).toLowerCase(),
      }) : [row.isEffective && t('secrets.effective'), row.locked && t('secrets.locked')].filter(Boolean).join(' · ')
    items.push({ id: 'key-' + row.reference, kind: 'row', label: row.name,
      detail: [row.userName, row.webAddress].filter(Boolean).join(' · '), meta: [scope, row.projectName, status].filter(Boolean).join(' · '),
      run: () => select(row.reference) })
  }
  items.push(...footer({ page, pageCount, pageSize, canNext: page < pageCount - 1, canPrevious: page > 0,
    label: !tabRows.length ? t('secrets.noSecrets') : t('secrets.pageRange', { start: start + 1, end, count: tabRows.length }),
    onPageChange: next => model.setPageByTab(previous => ({ ...previous, [tab]: next })),
    onPageSizeChange: next => { model.setPageSize(next); model.setPageByTab({ active: 0, revoked: 0 }) },
  }, true))
  const content = { ...frame, items }
  if (model.createOpen) return <Create frame={content} model={model} />
  const current = pageRows.find(row => row.reference === selected)
  if (!current) return <AdminContent {...content} />
  return <KeyDetails key={current.reference} model={model} frame={content} row={current}
    close={() => select(undefined)} />
}

function KeyDetails({ frame, model, row, close }: Props & { row: SecretRow; close: () => void }) {
  const { t: common } = useTranslation('common')
  const { t, revokeSecret: revoke, setPendingRevoke, pendingRevoke, editing, setEditing, setFeedback } = model
  const { name, reference } = row
  const canManage = row.viewerMayManage && row.status === 'active'
  if (canManage && editing?.reference === reference) return <Edit frame={frame} secret={row}
    close={() => setEditing(null)}
    saved={() => { setEditing(null); setFeedback({ kind: 'success', message: t('secrets.updated') }); close() }} />
  const items: AdminItem[] = []
  if (canManage && pendingRevoke?.reference === reference) {
    const cancel = () => { if (!revoke.isPending) { revoke.reset(); setPendingRevoke(null) } }
    items.push({ id: 'warning', kind: 'notice', tone: 'warning', label: t('secrets.revokeConfirmation', { name }) })
    if (revoke.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(revoke.error, t('secrets.revokeFailed')) })
    items.push({ id: 'confirm', kind: 'button', label: t(revoke.isPending ? 'secrets.revoking' : 'secrets.revokeSecret'),
      danger: true, disabled: revoke.isPending, run: () => revoke.mutate(reference, { onSuccess: () => {
        setFeedback({ kind: 'success', message: t('secrets.revoked') }); setPendingRevoke(null); close()
      } }) },
    { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: revoke.isPending, run: cancel })
    return <AdminContent {...frame} sheet={{ title: t('secrets.revokeKeyTitle'), close: cancel, items }} />
  }
  const copy = { copy: t('secrets.copy'), copied: t('secrets.copied') }
  items.push({ id: 'name', kind: 'code', label: t('secrets.secretKey'), value: name, ...copy },
    { id: 'reference', kind: 'code', label: t('secrets.reference'), value: reference, ...copy })
  if (canManage) {
    const words = settingsRevealCopy(t, name)
    const { verify, ...labels } = words
    const { code, failed: verificationFailed, ...proof } = verify
    items.push({ id: reference, kind: 'keyReveal', label: t('secrets.value'), words: { ...labels, verificationFailed, ...proof, ...code } },
      { id: 'edit', kind: 'button', label: t('secrets.edit'), run: () => { setFeedback(null); setEditing(row) } },
      { id: 'revoke', kind: 'button', danger: true, label: t('secrets.revoke'), run: () => setPendingRevoke(row) })
  }
  items.push({ id: 'close', kind: 'button', label: common('close'), run: close })
  return <AdminContent {...frame} sheet={{ title: name, close, items }} />
}

type InputErrors = { name?: string; webAddress?: string; value?: string; project?: string }
function inputs(t: Panel['t'], errors: InputErrors, row?: SecretRow): AdminItem[] {
  const form = 'key'
  const items: AdminItem[] = [
    { id: 'help', kind: 'notice', label: t(row ? 'secrets.editDescription' : 'secrets.createDescription') },
    { id: 'name', kind: 'field', form, label: t('secrets.secretKey'), required: true, value: row?.name ?? '',
      detail: t('secrets.keyHelp'), placeholder: t('secrets.keyPlaceholder'), error: errors.name },
  ]
  if (row) items.push({ id: 'description', kind: 'field', form, label: t('secrets.description'),
    value: row.description ?? '', limit: 1000 })
  items.push({ id: 'value', kind: 'secret', form, required: !row, label: t(row ? 'secrets.newValue' : 'secrets.value'),
    detail: row ? t('secrets.newValueHelp') : undefined, error: errors.value },
  { id: 'userName', kind: 'field', form, label: t('secrets.userName'), value: row?.userName ?? '',
    limit: SECRET_FIELD_LIMITS.userName },
  { id: 'webAddress', kind: 'field', form, label: t('secrets.webAddress'), value: row?.webAddress ?? '',
    limit: SECRET_FIELD_LIMITS.webAddress, error: errors.webAddress },
  { id: 'note', kind: 'area', form, label: t('secrets.note'), value: row?.note ?? '', limit: SECRET_FIELD_LIMITS.note })
  return items
}

function read(values: FormValues) {
  return { name: values.name ?? '', description: values.description ?? '', userName: values.userName ?? '',
    webAddress: values.webAddress ?? '', note: values.note ?? '', value: values.value ?? '' }
}

function Create({ frame, model }: Props) {
  const { t, createSecret, setCreateOpen, projects, viewerIsOrganizationAdmin } = model
  const create = useCreateKey({ scopeIds: { team: model.teamId, organization: model.me?.context.organizationId ?? '' },
    viewerIsOrganizationAdmin, onCreate: input => createSecret.mutateAsync(input), onClose: () => setCreateOpen(false),
    onSaved: () => { setCreateOpen(false); model.setFeedback({ kind: 'success', message: t('secrets.saved') }) } })
  const { scopes, withheld, scopeType, locked, projectId, fieldErrors, formError } = create
  const busy = createSecret.isPending
  const close = () => { if (!busy) create.handleClose() }
  const items = inputs(t, fieldErrors)
  if (scopes.length > 1) items.push({ id: 'audience', kind: 'select', label: t('secrets.availableTo'), selected: scopeType,
    choices: scopes.map(id => ({ id, label: t('secrets.audience.' + id), run: () => create.setScopeType(id) })) })
  else if (withheld.length) items.push({ id: 'access', kind: 'notice', label: t('secrets.withheldScope', {
    scopes: withheld.map(scope => secretScopeLabel(scope, t)).join(', '),
  }) })
  if (scopeType === 'project') {
    items.push({ id: 'project', kind: 'select', label: t('secrets.project'), selected: projectId, choices: [
      { id: '', label: t('secrets.chooseProject'), run: () => create.setProjectId('') },
      ...projects.map(row => ({ id: row.id, label: row.name, run: () => create.setProjectId(row.id) })),
    ] })
    if (fieldErrors.project) items.push({ id: 'missing', kind: 'notice', label: fieldErrors.project, tone: 'danger' })
  }
  if (scopeCanLock(scopeType)) items.push({ id: 'locked', kind: 'switchRow', label: t('secrets.lockLabel'),
    detail: t('secrets.lockCopy'), checked: locked, run: () => create.setLocked(!locked) })
  if (formError) items.push({ id: 'error', kind: 'notice', label: formError, tone: 'danger' })
  const allowed = scopes.includes(scopeType) && (scopeType !== 'project' || projects.some(row => row.id === projectId))
  items.push({ id: 'save', kind: 'submit', form: 'key', label: t(busy ? 'common.saving' : 'secrets.saveSecurely'),
    primary: true, disabled: busy || !allowed, run: values => void create.handleSubmit(read(values)) },
  { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: busy, run: close })
  return <AdminContent {...frame} sheet={{ title: t('secrets.addKey'), close, items }} />
}

function Edit({ frame, secret, close, saved }: {
  frame: AccountFrame; secret: SecretRow; close: () => void; saved: () => void
}) {
  const edit = useEditKey({ secret, onClose: close, onSaved: saved })
  const { t, pending } = edit
  const cancel = () => { if (!pending) edit.close() }
  const items = inputs(t, edit.errors, secret)
  if (edit.formError) items.push({ id: 'error', kind: 'notice', label: edit.formError, tone: 'danger' })
  items.push({ id: 'save', kind: 'submit', form: 'key', label: t(pending ? 'common.saving' : 'secrets.saveChanges'),
    primary: true, disabled: pending, run: values => void edit.submit(read(values)) },
  { id: 'cancel', kind: 'button', label: t('common.cancel'), disabled: pending, run: cancel })
  return <AdminContent {...frame} sheet={{ title: t('secrets.editTitle', { name: secret.name }), close: cancel, items }} />
}
