import type { NessieSupportReporter } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

/*
 * Who wrote to Nessie Support, beside their conversation in our Inbox
 * (docs/standards/nessie-support.md): a Nessie customer, so an internal
 * contact, with the team and company they wrote from and what came with the
 * report. It is what the reply is written for; the reporter's chat is never
 * here.
 */
export function NessieSupportReporterFacts({ reporter }: { reporter: NessieSupportReporter }) {
  const { t } = useTranslation('commsCrm')
  const sentWith = [
    reporter.provenance?.agentName ? t('nessieSupport.agent', { agent: reporter.provenance.agentName }) : null,
    reporter.provenance?.appVersion ? t('nessieSupport.build', { build: reporter.provenance.appVersion }) : null,
  ].filter((part): part is string => Boolean(part))
  const rows: Array<[string, string | null | undefined]> = [
    [t('nessieSupport.email'), reporter.email],
    [t('nessieSupport.team'), reporter.teamName],
    [t('nessieSupport.company'), reporter.organizationName],
    [t('nessieSupport.sentWith'), sentWith.length ? sentWith.join(' · ') : null],
    [t('nessieSupport.device'), reporter.provenance?.device],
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
        {rows.filter(([, value]) => value).map(([label, value]) => (
          <div className="contents" key={label}>
            <dt className="text-[color:var(--tx3)]">{label}</dt>
            <dd className="truncate text-[color:var(--tx)]" title={value ?? undefined}>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
