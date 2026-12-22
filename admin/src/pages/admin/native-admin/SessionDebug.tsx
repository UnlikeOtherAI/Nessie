import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useSessionDebugCode } from '../../../components/shared/SessionDebugCode'
import { AdminContent } from './AdminContent'

export default function SessionDebug({ publish }: AdminPublisher) {
  const { me } = useAuthSession()
  return <DebugDialog publish={publish}
    key={[me?.session.sessionId, me?.user.id, me?.context.organizationId, me?.context.teamId].join('/')} />
}

function DebugDialog({ publish }: AdminPublisher) {
  const { t: operations } = useTranslation('operations')
  const [open, show] = useState(true)
  const { t, canIssue, pending, issue, error, value } = useSessionDebugCode()
  const title = operations('adminPages.sessionDebug')
  const close = () => { if (!pending) show(false) }
  const items: AdminItem[] = [
    { id: 'description', kind: 'row', label: t('sessionDebug.title'), detail: operations('adminPages.sessionDebugDescription') },
    { id: 'create', kind: 'button', primary: true, label: t('sessionDebug.create'), run: () => show(true) },
  ]
  if (!open) return <AdminContent publish={publish} title={title} items={items} />
  const body: AdminItem[] = [{ id: 'instructions', kind: 'notice',
    label: t(canIssue ? 'sessionDebug.description' : 'sessionDebug.uoaRequired') }]
  if (canIssue && value) body.push({ id: 'value', kind: 'code', label: t('sessionDebug.jsonLabel'),
    value, sensitive: true, copy: t('sessionDebug.copy'), copied: t('sessionDebug.copied') })
  if (error) body.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  body.push({ id: 'issue', kind: 'button', label: t(value ? 'sessionDebug.renew' : 'sessionDebug.create'),
    primary: true, disabled: !canIssue || pending, run: () => void issue() },
  { id: 'close', kind: 'button', label: t('close'), disabled: pending, run: close })
  return <AdminContent publish={publish} title={title} items={items}
    sheet={{ title: t('sessionDebug.title'), items: body, close }} />
}
