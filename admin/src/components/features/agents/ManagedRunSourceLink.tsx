import { useTranslation } from 'react-i18next'
import type { ManagedRunSource } from '../../../facades/triggers/managed-run-sources'
import { SectionLabel } from '../../primitives/SectionLabel'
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
  const { t: triggerText } = useTranslation('triggers')
  const { t: crmText } = useTranslation('commsCrm')
  const { t: smsText } = useTranslation('sms')
  const { t: agentText } = useTranslation('agents')
  const labels = {
    crmWatch: crmText('watch.open'),
    ownerSms: smsText('numberMyPersonal'),
    guestBooking: triggerText('managedSource.guestBooking'),
    agentEmail: agentText('email.openMailbox'),
  }
  return <RunSourceLink href={source.href} label={labels[source.kind]} onOpen={onOpen} />
}

export const ManagedRunSourceSection = ({ sources }: { sources: readonly ManagedRunSource[] }) => {
  const { t } = useTranslation('triggers')
  if (!sources.length) return null
  return (
    <section aria-label={t('managedSource.title')} className="grid gap-2">
      <SectionLabel>{t('managedSource.title')}</SectionLabel>
      <ul className="grid gap-2 text-sm">
        {sources.map(source => <li key={`${source.kind}:${source.href}`}>
          <ManagedRunSourceLink source={source} />
        </li>)}
      </ul>
    </section>
  )
}
