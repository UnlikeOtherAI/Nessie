import { useTranslation } from 'react-i18next'
import type { ManagedRunSource } from '../../../facades/triggers/managed-run-sources'
import { useOpenRoute } from '../../../navigation/useOpenRoute'

export const RunSourceLink = ({ href, label, onOpen }: {
  href: string
  label: string
  onOpen?: (() => void) | undefined
}) => {
  const openRoute = useOpenRoute()
  return <button className="underline" type="button" onClick={() => {
    onOpen?.()
    void openRoute(href)
  }}>{label}</button>
}

export const ManagedRunSourceLink = ({ source, onOpen }: {
  source: ManagedRunSource
  onOpen?: (() => void) | undefined
}) => {
  const { t } = useTranslation(['triggers', 'commsCrm', 'sms', 'agents'])
  const labels = {
    crmWatch: t('commsCrm:watch.open'),
    ownerSms: t('sms:numberMyPersonal'),
    guestBooking: t('triggers:managedSource.guestBooking'),
    agentEmail: t('agents:email.instructions'),
  }
  return <RunSourceLink href={source.href} label={labels[source.kind]} onOpen={onOpen} />
}
