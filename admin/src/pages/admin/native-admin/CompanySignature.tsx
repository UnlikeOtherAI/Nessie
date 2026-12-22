import type { SignatureCatalog, SignatureOverview } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDeleteNamedSignature, useSignatureCatalog, useSignatureOverview } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { EMAIL_ADDRESSES_PATH } from '../../../components/features/email-addresses/email-address-paths'
import { useSignatureForm, type EditorTarget } from '../../../components/features/email-signatures/CompanySignaturePanel'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { useSignatureAppearance } from './SignatureAppearance'
import { SignatureFields } from './SignatureFields'
import { useSignaturePreview } from './SignaturePreview'

export function CompanySignature(frame: AccountFrame) {
  const { t } = useTranslation('emailSignatures')
  const { state } = useAdminList()
  const overview = useSignatureOverview()
  const catalog = useSignatureCatalog()
  const pending = state(overview, t('panel.loadError')) ?? state(catalog, t('panel.loadError'))
  if (pending || !overview.data || !catalog.data) {
    return <AdminContent {...frame} items={[...frame.items, ...pending ?? []]} />
  }
  return <Library {...frame} catalog={catalog.data} overview={overview.data} />
}

function Library({ overview, catalog, ...frame }: AccountFrame & {
  overview: SignatureOverview; catalog: SignatureCatalog
}) {
  const { t } = useTranslation('emailSignatures')
  const [active, select] = useState('')
  const [removing, ask] = useState(false)
  const remove = useDeleteNamedSignature()
  const template = catalog.templates.find(entry => entry.id === active)
  const target: EditorTarget | undefined = active === 'organization' || active === 'team' ? { scope: active } : template
  const canManage = target?.scope === 'team' ? catalog.canManageTeam : catalog.canManageOrganization
  const choices = [{ id: '', label: t('library.default'), run: () => select('') }]
  for (const scope of ['organization', 'team'] as const) {
    const prefix = t(`library.${scope}`) + ' · '
    for (const entry of catalog.templates.filter(row => row.scope === scope)) {
      choices.push({ id: entry.id, label: prefix + entry.name, run: () => select(entry.id) })
    }
    if (scope === 'team' ? catalog.canManageTeam : catalog.canManageOrganization) {
      choices.push({ id: scope, label: prefix + t('library.add'), run: () => select(scope) })
    }
  }
  const items: AdminItem[] = [...frame.items, { id: 'library', kind: 'select', choices,
    selected: target ? active : '', label: t('library.title') }]
  if (template && canManage) items.push({ id: 'delete', kind: 'button', label: t('library.delete'), danger: true,
    run: () => { remove.reset(); ask(true) } })
  const close = () => { if (!remove.isPending) ask(false) }
  const publish = (screen: Parameters<AccountFrame['publish']>[0]) => {
    if (!template || !canManage || !removing) return frame.publish(screen)
    const body: AdminItem[] = [{ id: 'warning', kind: 'notice', tone: 'warning', label: t('library.deleteBody') }]
    if (remove.isError) body.push({ id: 'error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(remove.error, t('library.deleteError')) })
    body.push({ id: 'delete', kind: 'button', danger: true, disabled: remove.isPending, label: t('library.delete'),
      run: () => remove.mutate(template.id, { onSuccess: () => { ask(false); select('') } }) },
    { id: 'cancel', kind: 'button', label: t('fields.removeCancel'), disabled: remove.isPending, run: close })
    frame.publish({ ...screen, sheet: { title: t('library.deleteTitle', { name: template.name }), items: body, close } })
  }
  return <Editor key={target ? active : ''} {...frame} items={items} publish={publish} target={target} onSaved={select}
    overview={{ ...overview, canManage, images: target ? catalog.images : overview.images }} />
}

function Editor({ overview, target, onSaved, ...frame }: AccountFrame & {
  overview: SignatureOverview; target?: EditorTarget; onSaved: (id: string) => void
}) {
  const open = useOpenRoute()
  const [visual, display] = useState(true)
  const [revision, reset] = useState(0)
  const refresh = () => reset(i => i + 1)
  const model = useSignatureForm({ overview, target, onSaved: id => { refresh(); onSaved(id) } })
  const { t, name, bodyMarkdown, design, applyToAll, dirty, disabled, saving, saveError, canSave, setDraft } = model
  const appearance = useSignatureAppearance(model, revision, refresh)
  const preview = useSignaturePreview(bodyMarkdown, design, overview)
  const items = [...frame.items]
  const key = (target && 'id' in target ? target.id : target?.scope ?? 'default') + '-' + revision
  const body = 'body-' + key
  const title = 'name-' + key
  if (target && overview.canManage) items.push({ id: title, kind: 'field', form: title, value: name, disabled,
    label: t('library.name'), limit: 120, run: input => model.setDraftName(input[title]!) })
  if (overview.canManage) items.push({ id: 'editor', kind: 'chips', label: t('editor.modeLabel'),
    selected: visual ? 'visual' : 'raw', choices: [
      { id: 'visual', label: t('editor.visual'), run: () => display(true) },
      { id: 'raw', label: t('editor.raw'), run: () => display(false) },
    ] })
  items.push({ id: body, form: body, kind: 'area', label: t('editor.ariaLabel'), value: bodyMarkdown, disabled,
    placeholder: t('editor.placeholder'), richText: visual && !disabled, limit: 20_000,
    run: input => setDraft(current => ({ ...current, bodyMarkdown: input[body]! })) })
  if (overview.canManage) items.push({ id: 'fields-hint', kind: 'row', label: t('editor.hint') })
  if (overview.canManage && !saving) {
    const tokens = [{ key: 'FULL_NAME', label: t('fields.builtin.fullName') },
      { key: 'EMAIL', label: t('fields.builtin.email') }, ...overview.fields]
    items.push({ id: 'insert', kind: 'select', label: t('editor.insertField'), selected: '',
      choices: tokens.map(field => ({ id: field.key, label: field.label, run: () => {
        const line = bodyMarkdown && !bodyMarkdown.endsWith('\n') ? '\n' : ''
        const value = bodyMarkdown + line + '{' + field.key + '}'
        if (value.length <= 20_000) {
          setDraft(current => ({ ...current, bodyMarkdown: value }))
          refresh()
        }
      } })) })
  }
  if (overview.canManage) items.push(...appearance.items)
  if (!target) {
    items.push({ id: 'all', kind: 'switchRow', label: t('design.useOnEveryAddress'), checked: applyToAll,
      run: disabled ? undefined : () => setDraft(current => ({ ...current, applyToAll: !applyToAll })) })
    if (overview.coverage) items.push({ id: 'coverage', kind: 'row', label: t('design.coverage', overview.coverage),
      run: () => void open(EMAIL_ADDRESSES_PATH) })
    else if (overview.canManage) items.push({ id: 'coverage', kind: 'notice', label: t('design.coverageUnavailable') })
  }
  items.push(...preview)
  if (saveError) items.push({ id: 'save-error', kind: 'notice', tone: 'danger', label: saveError })
  if (overview.canManage) {
    items.push({ id: 'save', kind: 'button', primary: true, disabled: !canSave, run: model.commit,
      label: t(saving ? 'panel.saving' : 'panel.save') })
    if (dirty) items.push({ id: 'discard', kind: 'button', disabled, label: t('panel.discard'),
      run: () => { model.discard(); refresh() } })
  }
  if (appearance.sheet) return <AdminContent {...frame} items={items} sheet={appearance.sheet} />
  if (!target && overview.canManage) return <SignatureFields {...frame} items={items} fields={overview.fields} />
  return <AdminContent {...frame} items={items} />
}
