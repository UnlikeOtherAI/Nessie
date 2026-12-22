import { hasSignatureContent, type SignatureField, type MailboxSignatureSettings, type UpdateMailboxSignatureSettingsBody } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import {
  useMailboxSignatureSettings, useSetMailboxSignatureSettings, useSignatureOverview, useSignatureValues,
  useUpdateSignatureValues,
} from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useSignaturePeople } from '../../../components/features/email-signatures/MailboxSignatureSection'
import { COMPANY_SIGNATURE_PATH } from '../../../components/features/email-signatures/signature-paths'
import { signaturePreviewHtml } from '../../../components/features/email-signatures/SignaturePreviewContent'
import { AdminContent, useAdminList } from './AdminContent'

type Frame = AdminPublisher & AdminScreen

export function useSignatureFields(userId: string | null, fields: SignatureField[], editable: boolean) {
  const { t } = useTranslation('emailSignatures')
  const { state } = useAdminList()
  const values = useSignatureValues(userId)
  const save = useUpdateSignatureValues(userId)
  const items: AdminItem[] = []
  const current = values.data?.values ?? {}
  if (userId && editable) {
    const pending = state(values, t('details.loadError'), 'values-')
    const form = 'signature-' + userId
    if (!fields.length) items.push({ id: 'empty', kind: 'empty', label: t('details.noFields') })
    else if (pending) items.push(...pending)
    else {
      for (const field of fields) items.push({ id: form + field.id, form, kind: 'field', label: field.label,
        value: current[field.key] ?? '', disabled: save.isPending })
      if (save.isError) items.push({ id: 'details-failed', kind: 'notice', tone: 'danger',
        label: formErrorMessage(save.error, t('details.saveError')) })
      if (save.isSuccess && save.data?.userId === userId) items.push({ id: 'saved', kind: 'notice',
        label: t('details.saved'), tone: 'success' })
      items.push({ id: 'save-values', kind: 'submit', form, primary: true, disabled: save.isPending,
        label: t(save.isPending ? 'details.saving' : 'details.save'), run: input => {
          const next: Record<string, string> = {}
          for (const field of fields) {
            const value = input[form + field.id]!.trim()
            if (value) next[field.key] = value
          }
          save.mutate(next)
        } })
    }
  }
  return { items, current }
}

export function AccountSignature({ accountId, address, ...frame }: Frame & { accountId: string; address: string }) {
  const query = useMailboxSignatureSettings(accountId)
  const overview = useSignatureOverview()
  const save = useSetMailboxSignatureSettings(accountId)
  return <Signature {...frame} address={address} query={query} overview={overview} save={save} />
}

type Props = Frame & {
  address: string
  agentName?: string | null
  query: {
    isPending: boolean
    isError: boolean
    refetch: () => unknown
    data: MailboxSignatureSettings | undefined
  }
  overview: ReturnType<typeof useSignatureOverview>
  save: { isPending: boolean; isError: boolean; error: unknown
    mutate: (patch: UpdateMailboxSignatureSettingsBody) => void }
}

export function Signature({ address, query, overview, save, agentName, ...frame }: Props) {
  const { t } = useTranslation('emailSignatures')
  const { me } = useAuthSession()
  const open = useOpenRoute()
  const { state } = useAdminList()
  const settings = query.data
  const template = overview.data?.template
  const configured = Boolean(template && hasSignatureContent(template))
  const active = configured && settings?.enabled === true
  const people = useSignaturePeople(active)
  const agent = settings?.agentIdentity === 'agent'
  const person = active && !agent ? people.find(row => row.id === settings?.contactUserId) : null
  const editable = settings?.canManage !== false
  const fields = useSignatureFields(person?.id ?? null, overview.data?.fields ?? [], editable)
  const pending = state(query, t('mailbox.loadError')) ?? state(overview, t('mailbox.loadError'))
  if (!settings || pending) return <AdminContent {...frame} items={pending ?? []} />
  const busy = save.isPending || !editable
  const change = (patch: UpdateMailboxSignatureSettingsBody) => { if (!busy) save.mutate(patch) }
  const source = t(settings.source === 'company' ? 'mailbox.followsCompany' : 'mailbox.addressChoice')
  const items: AdminItem[] = [{ id: 'description', kind: 'notice', label: t('mailbox.description') }]
  if (save.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger',
    label: formErrorMessage(save.error, t('mailbox.saveError')) })
  if (configured) items.push({ id: 'enabled', kind: 'switchRow', label: t('mailbox.use'), detail: source,
    checked: settings.enabled, run: busy ? undefined : () => change({ enabled: !settings.enabled }) })
  else items.push({ id: 'setup', kind: 'row', label: source, detail: t('mailbox.noTemplate') })
  if (overview.data?.canManage) items.push({ id: 'template', kind: 'button', label: t('mailbox.editTemplate'),
    run: () => void open(COMPANY_SIGNATURE_PATH) })
  if (editable && settings.source === 'address') items.push({ id: 'reset', kind: 'button',
    label: t('mailbox.resetToCompany'), disabled: busy, run: () => change({ enabled: null }) })
  if (active && template) {
    items.push({ id: 'identity-help', kind: 'notice', label: t('mailbox.identityDescription') })
    const identity = (id: 'person' | 'agent') => t(id === 'agent' ? 'mailbox.identityAgent' : 'mailbox.identityPerson')
    if (busy) items.push({ id: 'current', kind: 'row', label: t('mailbox.identityTitle'),
      detail: identity(settings.agentIdentity) })
    else items.push({ id: 'identity', kind: 'chips', label: t('mailbox.identityTitle'), selected: settings.agentIdentity,
      choices: (['person', 'agent'] as const).map(id => ({ id, label: identity(id),
        run: () => change({ agentIdentity: id }) })) })
    if (agent && editable) items.push({ id: 'subtitle', form: 'label', kind: 'field', label: t('mailbox.subtitleLabel'),
      value: settings.agentSubtitle ?? '', placeholder: t('mailbox.subtitleDefault'), disabled: busy },
    { id: 'save-label', kind: 'submit', form: 'label', label: t('mailbox.subtitleSave'), disabled: busy,
      run: values => change({ agentSubtitle: values.subtitle!.trim() || null }) })
    if (!agent) {
      if (!busy) items.push({ id: 'person', kind: 'select', label: t('mailbox.personLabel'), selected: person?.id ?? '',
        choices: [{ id: '', label: t('mailbox.personPlaceholder'), run: () => change({ contactUserId: null }) },
          ...people.map(row => ({ id: row.id, label: row.name, run: () => change({ contactUserId: row.id }) }))] })
      if (person) items.push({ id: 'hint', kind: 'notice', label: t('mailbox.personDetailsHint', { name: person.name }) },
        ...fields.items)
    }
    const { html } = signaturePreviewHtml({ bodyMarkdown: template.bodyMarkdown, design: template.design,
      images: overview.data?.images, identity: { email: address,
        fullName: person ? me?.auth.providerType === 'uoa' ? '' : person.name : agentName ?? t('mailbox.agentFallbackName'),
        values: person ? fields.current : { POSITION: settings.agentSubtitle || t('mailbox.subtitleDefault') },
      } })
    items.push({ id: 'preview', kind: 'row', label: t('mailbox.previewTitle'),
      detail: person ? t('mailbox.previewPerson', { name: person.name }) : t('mailbox.previewAgent') },
    { id: 'render', kind: 'mailBody', value: '', html, checked: true })
  }
  return <AdminContent {...frame} items={items} />
}
