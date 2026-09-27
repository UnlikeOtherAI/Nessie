import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import type { AuditEntry } from '../../../facades/audit/hooks'
import { useProjects, useTeams } from '../../../facades/projects/hooks'
import { ActorName, useActorNames } from '../../shared/ActorName'
import { KeyValueList, type KeyValueItem } from '../../shared/KeyValueList'
import { Section } from '../../shared/PageBody'
import { auditLogPath } from './audit-filters'
import { auditActionLabel, auditOutcome } from './audit-words'

/** A metadata value as text: a string as itself, anything else as indented JSON. */
const metadataValue = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : <pre className="whitespace-pre-wrap break-all font-mono text-xs">{JSON.stringify(value, null, 2)}</pre>

/**
 * One audit entry, whole: what the row said in words, and the exact record
 * behind it — the action's code, the ids, the request it came from and the
 * details it was written with — because the trail's value is being able to
 * tie an entry to its subject precisely. Two doorways widen it again: the same
 * actor's entries, and every entry of the same action.
 */
export const AuditEntryDetails = ({ entry, enabled }: { enabled: boolean; entry: AuditEntry }) => {
  const { t, i18n } = useTranslation('operations')
  const locale = i18n.resolvedLanguage ?? 'en-GB'
  const resolveActor = useActorNames()
  const teams = useTeams()
  const projects = useProjects(enabled)
  const actor = resolveActor(entry.actorType, entry.actorId)
  const outcome = auditOutcome(entry.outcome)
  const teamName = teams.data?.find((team) => team.id === entry.teamId)?.name
  const projectName = projects.data?.find((project) => project.id === entry.projectId)?.name

  const facts: KeyValueItem[] = [
    { label: t('audit.when'), value: new Date(entry.createdAt).toLocaleString(locale) },
    { label: t('audit.who'), value: <ActorName actor={actor} /> },
    { label: t('audit.what'), value: auditActionLabel(entry.action) },
    { label: t('audit.outcomeLabel'), value: outcome.label },
    ...(entry.reason ? [{ label: t('audit.why'), value: entry.reason }] : []),
    { label: t('audit.record'), mono: true, value: [entry.resourceType, entry.resourceId].filter(Boolean).join(' ') },
    ...(entry.teamId ? [{ label: t('audit.team'), value: teamName ?? entry.teamId }] : []),
    ...(entry.projectId ? [{ label: t('audit.project'), value: projectName ?? entry.projectId }] : []),
    ...(entry.channelId ? [{ label: t('audit.conversation'), mono: true, value: entry.channelId }] : []),
  ]
  const technical: KeyValueItem[] = [
    { label: t('audit.actionCode'), mono: true, value: entry.action },
    { label: t('audit.actor'), mono: true, value: `${entry.actorType} ${entry.actorId}` },
    { label: t('audit.request'), mono: true, value: entry.requestId },
    ...(entry.ipAddress ? [{ label: t('audit.ipAddress'), mono: true, value: entry.ipAddress }] : []),
    ...(entry.userAgent ? [{ label: t('audit.browserOrApp'), value: entry.userAgent }] : []),
    { label: t('audit.entry'), mono: true, value: entry.id },
  ]
  const metadata = Object.entries(entry.metadata ?? {})

  return (
    <>
      <Section title={t('audit.whatHappened')}>
        <KeyValueList items={facts} />
      </Section>
      {metadata.length > 0 ? (
        <Section title={t('audit.details')}>
          <KeyValueList items={metadata.map(([key, value]) => ({ label: key, value: metadataValue(value) }))} />
        </Section>
      ) : null}
      <Section title={t('audit.theRecord')}>
        <KeyValueList items={technical} />
      </Section>
      <Section title={t('audit.related')}>
        <ul className="grid gap-2 text-sm">
          <li>
            <Link className="text-[color:var(--lnk)] hover:underline" to={auditLogPath({ actor: entry.actorId })}>
              {t('audit.everythingNameDid', { name: actor.name })}
            </Link>
          </li>
          <li>
            <Link className="text-[color:var(--lnk)] hover:underline" to={auditLogPath({ action: entry.action })}>
              {t('audit.everyActionEntry', { action: auditActionLabel(entry.action) })}
            </Link>
          </li>
        </ul>
      </Section>
    </>
  )
}
