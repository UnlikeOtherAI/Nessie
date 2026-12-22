import { useMySignature } from '../../../components/features/email-signatures/MySignatureDetails'
import { COMPANY_SIGNATURE_PATH } from '../../../components/features/email-signatures/signature-paths'
import { signaturePreviewHtml } from '../../../components/features/email-signatures/SignaturePreviewContent'
import { useChooseSignature } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { useSignatureFields } from './AccountSignature'
import { AdminContent, useAdminList } from './AdminContent'

export function ProfileSignature(frame: AccountFrame) {
  const { me, t, navigate, overview, catalog, fields, named, template, configured, manage, choose } = useMySignature()
  const select = useChooseSignature()
  const { state } = useAdminList()
  const answers = useSignatureFields(configured ? me?.user.id ?? null : null, fields, !!configured && !!fields.length)
  const pending = state(overview, t('details.loadError'), 'signature-')
    ?? state(catalog, t('details.loadError'), 'catalog-')
  if (pending) return <AdminContent {...frame} items={[...frame.items, ...pending]} />
  if (!me || (!configured && !choose && !manage)) return <AdminContent {...frame} />
  const items: AdminItem[] = [...frame.items, { id: 'signature', kind: 'row', label: t('mine.title'),
    detail: configured && fields.length ? t('mine.description') : undefined }]
  if (choose && catalog.data) {
    if (select.isPending) items.push({ id: 'choosing', kind: 'loading' })
    else items.push({ id: 'choose', kind: 'select', label: t('library.myChoice'),
      selected: catalog.data.signatureId ?? 'default', choices: [
        { id: 'default', label: t('library.default'), run: () => select.mutate(null) },
        ...catalog.data.templates.map(({ id, name, scope }) => ({
          id, label: t(`library.${scope}`) + ' · ' + name, run: () => select.mutate(id),
        })),
      ] })
    if (select.isError) items.push({ id: 'choice-error', kind: 'notice', tone: 'danger',
      label: formErrorMessage(select.error, t('library.choiceError')) })
  }
  if (configured && template) {
    const { html } = signaturePreviewHtml({ bodyMarkdown: template.bodyMarkdown, design: template.design,
      images: named ? catalog.data?.images : overview.data?.images,
      identity: { fullName: me.auth.providerType === 'uoa' ? '' : me.user.displayName ?? '',
        email: me.user.email ?? '', values: answers.current } })
    items.push(...answers.items, { id: 'signature-title', kind: 'row', label: t('mine.previewTitle') },
      { id: 'signature-render', kind: 'mailBody', value: '', html, checked: true })
  }
  if (manage) items.push({ id: 'manage', kind: 'button', label: t('library.manage'),
    run: () => void navigate(COMPANY_SIGNATURE_PATH) })
  return <AdminContent {...frame} items={items} />
}
