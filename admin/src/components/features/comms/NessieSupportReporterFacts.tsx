import type { NessieSupportReporter } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { describeSessionDevice } from '../../../lib/session-device'

/*
 * Who wrote to Nessie Support, beside their conversation in our Inbox
 * (docs/standards/nessie-support.md): a Nessie customer, so an internal
 * contact, with the team and company they wrote from and what came with the
 * report. It is what the reply is written for; the reporter's chat is never
 * here. Their email is the address listed under it, so it is not repeated.
 */
export function NessieSupportReporterFacts({ reporter }: { reporter: NessieSupportReporter }) {
  const { t } = useTranslation('commsCrm')
  const sentWith = [
    reporter.provenance?.agentName ? t('nessieSupport.agent', { agent: reporter.provenance.agentName }) : null,
    reporter.provenance?.appVersion ? t('nessieSupport.build', { build: reporter.provenance.appVersion }) : null,
  ].filter((part): part is string => Boolean(part))
  const userAgent = reporter.provenance?.device ?? null
  // "Chrome on Windows PC"; the browser's own words stay on hover for a bug hunt.
  const device = userAgent ? describeSessionDevice({ clientType: null, userAgent }).name : null
  const rows: Array<[string, string | null | undefined, string | null]> = [
    [t('nessieSupport.team'), reporter.teamName, null],
    [t('nessieSupport.company'), reporter.organizationName, null],
    [t('nessieSupport.sentWith'), sentWith.length ? sentWith.join(' · ') : null, null],
    [t('nessieSupport.device'), device, userAgent],
  ]
  return (
    <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3 text-sm" data-testid="nessie-support-reporter">
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold uppercase text-[color:var(--tx3)]">{t('nessieSupport.title')}</span>
        <span className="rounded-full border border-[color:var(--sep)] px-2 text-xs text-[color:var(--tx2)]">
          {t('nessieSupport.internal')}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {rows.filter(([, value]) => value).map(([label, value, detail]) => (
          <div className="contents" key={label}>
            <dt className="text-[color:var(--tx3)]">{label}</dt>
            <dd className="truncate text-[color:var(--tx)]" title={detail ?? value ?? undefined}>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
