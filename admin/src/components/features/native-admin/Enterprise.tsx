import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useDomainSettings } from '../settings/useDomainSettings'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher, AdminSheet } from '../../../lib/native-admin-presentation'

export default function Enterprise({ publish }: AdminPublisher) {
  const { t } = useTranslation('settings')
  const organization = useCurrentOrganization()
  const { state } = useAdminList()
  const pending = state(organization, t('organization.accessLoadFailed'))
  const status = organization.data?.administration.status
  if (!pending && status === 'allowed') return <DomainSettings publish={publish} />
  return <AdminContent title={t('enterprise.title')} publish={publish} items={pending ?? [{
    kind: 'empty', id: 'access', label: t(status === 'unavailable'
      ? 'organization.accessCheckFailed' : 'organization.adminOnlyPage'),
  }]} />
}

function DomainSettings({ publish }: AdminPublisher) {
  const { t, settings, save, test, remove, unavailable, saved, busy, error, feedback, checked } = useDomainSettings()
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const [editing, setEditing] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const title = t('enterprise.title')
  const pending = state(settings, t('enterprise.retry'))
  if (unavailable || pending) return <AdminContent title={title} publish={publish} items={unavailable
    ? [{ kind: 'empty', id: 'unavailable', label: t('enterprise.unavailable') }] : pending ?? []} />

  const items: AdminItem[] = [
    { kind: 'row', id: 'domain', label: t('enterprise.domain'), detail: saved?.hostname,
      run: busy ? undefined : () => { save.reset(); setInvalid(false); setEditing(true) } },
  ]
  if (saved) {
    const copy = { copy: common('copy'), copied: common('copied') }
    items.push({ kind: 'row', id: 'records', label: t('enterprise.records') },
      { kind: 'code', id: 'cname', label: 'CNAME · ' + saved.hostname, value: settings.data?.target ?? '', ...copy },
      { kind: 'code', id: 'txt', label: 'TXT · _nessie.' + saved.hostname, value: saved.challenge, ...copy },
      { kind: 'row', id: 'propagation', label: t('enterprise.propagation') },
      { kind: 'button', id: 'test', label: t(test.isPending ? 'enterprise.testing' : 'enterprise.test'),
        primary: true, disabled: busy, run: () => { save.reset(); remove.reset(); test.mutate() } },
      { kind: 'button', id: 'remove', label: t('enterprise.remove'), disabled: busy, danger: true,
        run: () => { save.reset(); test.reset(); remove.mutate() } },
    )
    if (checked) {
      if (checked.routing && checked.ownership) items.push({
        kind: 'notice', id: 'ok', tone: 'success', label: t('enterprise.ok'),
      })
      if (!checked.routing) items.push({ kind: 'notice', id: 'route', tone: 'warning', label: t('enterprise.fixRoute') })
      if (!checked.ownership) items.push({ kind: 'notice', id: 'proof', tone: 'warning', label: t('enterprise.fixProof') })
    }
    if (saved.activeHostname) items.push({ kind: 'notice', id: 'connected', tone: 'success',
      label: t('enterprise.connected', { hostname: saved.activeHostname }) })
  }
  items.push({ kind: 'row', id: 'original', label: t('enterprise.original', { url: settings.data?.canonical }) })
  const close = () => { if (!busy) { setEditing(false); save.reset() } }
  const sheet: AdminSheet | undefined = editing ? {
    title: t('enterprise.domain'), close,
    items: [
      { kind: 'field', id: 'hostname', form: 'domain', label: t('enterprise.domain'), required: true,
        limit: 254, value: saved?.hostname ?? '', disabled: busy, error: invalid ? t('enterprise.invalid') : undefined },
      { kind: 'submit', id: 'save', form: 'domain', label: t('enterprise.save'), primary: true, disabled: busy,
        run: values => {
          const hostname = values.hostname?.trim().toLowerCase()
          setInvalid(!hostname)
          if (!hostname) return
          if (hostname === saved?.hostname) return close()
          test.reset()
          remove.reset()
          save.mutate(hostname, { onSuccess: () => setEditing(false) })
        } },
      { kind: 'button', id: 'cancel', label: common('cancel'), run: close, disabled: busy },
    ],
  } : undefined
  if (error) (save.error && sheet ? sheet.items : items).push({
    kind: 'notice', id: 'error', tone: 'danger', label: feedback,
  })
  return <AdminContent title={title} publish={publish} items={items} sheet={sheet} />
}
