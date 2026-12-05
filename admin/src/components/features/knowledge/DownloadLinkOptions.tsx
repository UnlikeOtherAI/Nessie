import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentPublicLink, DownloadPolicy } from '@nessie/schemas'
import { useEmailDownloadLink } from '../../../facades/knowledge/public-links'
import { claimError } from '../../../lib/claimed-errors'

export const DownloadLinkOptions = ({ pending, create }: {
  pending: boolean; create: (policy: DownloadPolicy) => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  const [mode, setMode] = useState<DownloadPolicy['mode']>('count')
  const [limit, setLimit] = useState('3')
  const [email, setEmail] = useState('')
  const [until, setUntil] = useState('')
  const count = Number(limit)
  const validCount = Number.isInteger(count) && count >= 1 && count <= 100000
  const expiry = Date.parse(until)
  const valid = mode === 'everyone' || (mode === 'until' ? expiry > Date.now()
    : validCount && (mode !== 'email' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())))
  const submit = () => {
    if (!valid) return
    if (mode === 'email') create({ mode, email: email.trim(), limit: count })
    else if (mode === 'until') create({ mode, expiresAt: new Date(expiry).toISOString() })
    else if (mode === 'count') create({ mode, limit: count })
    else create({ mode })
  }
  return <fieldset className="grid gap-3" disabled={pending}>
    <label className="grid gap-1 text-sm">{t('downloads.access')}
      <select className="admin-input min-h-11" value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
        {(['count', 'until', 'email', 'everyone'] as const).map(option =>
          <option key={option} value={option}>{t(`downloads.${option}`)}</option>)}
      </select>
    </label>
    {mode === 'email' && <label className="grid gap-1 text-sm">{t('downloads.address')}
      <input className="admin-input min-h-11" type="email" value={email} maxLength={254} onChange={e => setEmail(e.target.value)} />
    </label>}
    {(mode === 'email' || mode === 'count') && <label className="grid gap-1 text-sm">{t('downloads.limit')}
      <input className="admin-input min-h-11" type="number" min="1" max="100000" value={limit} onChange={e => setLimit(e.target.value)} />
    </label>}
    {mode === 'until' && <label className="grid gap-1 text-sm">{t('downloads.deadline')}
      <input className="admin-input min-h-11" type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} />
    </label>}
    {mode === 'email' && <p className="text-sm text-[color:var(--tx2)]">{t('downloads.hour')}</p>}
    <button className="admin-button admin-button-primary min-h-11 justify-self-start" type="button" disabled={!valid} onClick={submit}>
      {t('downloads.create')}
    </button>
  </fieldset>
}

export const EmailDownloadLink = ({ link }: { link: DocumentPublicLink }) => {
  const { t } = useTranslation('knowledgeContent')
  const [email, setEmail] = useState(link.download?.email ?? '')
  const send = useEmailDownloadLink()
  return <div className="grid gap-2">
    <label className="grid gap-1 text-sm">{t('downloads.address')}
      <input className="admin-input min-h-11" type="email" maxLength={254} readOnly={link.download?.mode === 'email'}
        value={email} onChange={e => { setEmail(e.target.value); send.reset() }} />
    </label>
    <button className="admin-button admin-button-secondary min-h-11 justify-self-start" type="button"
      disabled={send.isPending || !email.trim()} onClick={() => send.mutate(
        { pageId: link.pageId, createdAt: link.createdAt, email: email.trim() },
        { onError: cause => claimError(cause) })}>{t('downloads.send')}</button>
    {send.isSuccess && <p role="status">{t('downloads.sent')}</p>}
    {send.isError && <p role="alert">{t('downloads.mailFailed')}</p>}
  </div>
}
