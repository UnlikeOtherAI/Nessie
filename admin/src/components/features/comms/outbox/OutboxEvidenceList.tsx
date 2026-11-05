import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Icon, type IconName } from '../../../primitives/icons'
import type { OutboxEvidence, OutboxEvidenceKind } from './outbox-model'

const KIND_ICONS: Record<OutboxEvidenceKind, IconName> = {
  conversation: 'conversations',
  dashboard: 'dashboard',
  document: 'fileText',
  file: 'file',
  link: 'link',
  record: 'contacts',
  research: 'search',
}

const rowClass = [
  'flex min-h-11 items-center gap-3 rounded-[var(--surface-radius)] px-2 py-1.5',
  'text-[color:var(--tx)]',
].join(' ')

/** The same reference link serves its fact citation and its full evidence row. */
export const OutboxEvidenceLink = ({ evidence, children, className }: {
  evidence: OutboxEvidence; children: ReactNode; className?: string
}) => {
  const { t } = useTranslation('commsOutbox')
  if (evidence.available === false) return <span className={className}>{children}</span>
  return evidence.external ? (
    <a aria-label={t('evidence.openExternal', { title: evidence.title })} className={className}
      href={evidence.href} rel="noreferrer" target="_blank">{children}</a>
  ) : <Link className={className} to={evidence.href}>{children}</Link>
}

const Row = ({ evidence }: { evidence: OutboxEvidence }) => {
  const { t } = useTranslation('commsOutbox')
  const body = (
    <>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[color:var(--overlay)] text-[color:var(--tx2)]">
        <Icon name={KIND_ICONS[evidence.kind]} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{evidence.title}</span>
        {evidence.available !== false || evidence.detail ? <span className="block truncate text-xs text-[color:var(--tx3)]">
          {evidence.available === false ? evidence.detail
            : [t(`evidence.kinds.${evidence.kind}`), evidence.detail].filter(Boolean).join(' · ')}
        </span> : null}
        {evidence.available === false ? <span className="block text-xs text-[color:var(--tx3)]">{t('evidence.unavailable')}</span> : null}
      </span>
      {evidence.available !== false ? <span className="shrink-0 text-[color:var(--tx3)]">
        <Icon name={evidence.external ? 'arrowUpRight' : 'chevronRight'} size="sm" />
      </span> : null}
    </>
  )
  // What lives in Nessie opens in place; a web page opens in a tab of its own,
  // so the review stays where the person left it.
  const className = evidence.available === false ? rowClass : `${rowClass} hover:bg-[color:var(--overlay-weak)]`
  return <OutboxEvidenceLink className={className} evidence={evidence}>{body}</OutboxEvidenceLink>
}

/**
 * What the agent looked at, each a reference to where it lives — a document,
 * a dashboard it built, a web page, a person's record, a research report —
 * so a reviewer can check a claim before the message carries it. Nothing is
 * copied into the Outbox.
 */
export const OutboxEvidenceList = ({ evidence }: { evidence: readonly OutboxEvidence[] }) => (
  <ul className="-mx-2 flex flex-col">
    {evidence.map((entry) => <li key={entry.id}><Row evidence={entry} /></li>)}
  </ul>
)
