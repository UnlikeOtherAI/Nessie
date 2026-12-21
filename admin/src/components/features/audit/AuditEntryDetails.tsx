import { Link } from 'react-router-dom'
import { useAuditDetails } from './useAuditDetails'

import type { AuditEntry } from '../../../facades/audit/hooks'
import { ActorName } from '../../shared/ActorName'
import { KeyValueList } from '../../shared/KeyValueList'
import { Section } from '../../shared/PageBody'
import { auditLogPath } from './audit-filters'
import { auditActionLabel } from './audit-words'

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
  const { t, actor, facts, technical, metadata } = useAuditDetails(entry, enabled)
  const rows = facts.map(fact => ({
    ...fact, value: typeof fact.value === 'string' ? fact.value : <ActorName actor={fact.value} />,
  }))

  return (
    <>
      <Section title={t('audit.whatHappened')}>
        <KeyValueList items={rows} />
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
