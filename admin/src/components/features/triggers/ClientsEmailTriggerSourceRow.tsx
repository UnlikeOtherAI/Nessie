import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { ClientsEmailTriggerSource } from '@nessie/schemas'
import { Pill } from '../../primitives/Pill'

/** A current Clients role is named as its own source, never cast into a synthetic AgentTrigger. */
export const ClientsEmailTriggerSourceRow = ({ source }: { source: ClientsEmailTriggerSource }) => {
  const { t } = useTranslation('triggers')
  return <li className="grid gap-2 py-4" data-testid="clients-email-trigger-source">
    <div className="flex flex-wrap items-center gap-2">
      <Link className="font-semibold text-[var(--tx)] hover:underline" to={source.settingsUrl}>{source.label}</Link>
      <Pill tone={source.receivesInbox ? 'success' : 'muted'} uppercase={false}>{t(source.receivesInbox
        ? 'emailReceived.sourceActive' : 'emailReceived.sourceInactive')}</Pill>
    </div>
    <p className="text-sm text-[color:var(--tx2)]">{t(source.mode === 'draft'
      ? 'emailReceived.sourceDraft' : 'emailReceived.sourceAutomatic')}</p>
    {!source.receivesInbox ? <p className="text-xs text-[color:var(--tx3)]">{t(source.status === 'read_only'
      ? 'emailReceived.readOnly' : 'emailReceived.sourceBlocked')}</p> : null}
    <Link className="w-fit text-xs underline" to={source.settingsUrl}>{t('emailReceived.managedInClients')}</Link>
  </li>
}
