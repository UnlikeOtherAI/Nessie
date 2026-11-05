import { useTranslation } from 'react-i18next'

import { SectionLabel } from '../../../primitives/SectionLabel'
import { Icon } from '../../../primitives/icons'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { OutboxEvidenceList, OutboxEvidenceLink } from './OutboxEvidenceList'
import type { OutboxItem } from './outbox-model'

/**
 * Above the message, what a reviewer needs to agree with it: who it is to and
 * where they are reached, the agent's reason in its own words, the facts it
 * relied on — each pointing at the evidence it came from — and the evidence
 * itself. It folds to one line, so a reviewer who has read the reasoning for
 * a hundred pubs can go straight to the words.
 */
export const OutboxBrief = ({ item, onToggle, open }: {
  item: OutboxItem
  onToggle: () => void
  open: boolean
}) => {
  const { t } = useTranslation('commsOutbox')
  const token = useOptionalAuthSession()?.token ?? null
  const evidenceById = new Map(item.evidence.map((entry) => [entry.id, entry]))
  const who = [item.recipient.name, item.recipient.role].filter(Boolean).join(', ')
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-[var(--page-gutter)] pt-3 text-sm">
        <dt className="text-[color:var(--tx3)]">{t('brief.from')}</dt>
        <dd className="min-w-0 break-words text-[color:var(--tx)]">{item.from}</dd>
        <dt className="text-[color:var(--tx3)]">{t('brief.to')}</dt>
        <dd className="min-w-0 text-[color:var(--tx)]">
          {who}{item.recipient.business ? ` · ${item.recipient.business}` : ''}
          <span className="block break-all text-xs text-[color:var(--tx3)]">{item.recipient.address}</span>
        </dd>
      </dl>
      <section aria-labelledby={`outbox-brief-${item.id}`} className="border-b border-[color:var(--sep)] px-[var(--page-gutter)] py-3">
      <div className="flex min-h-8 items-center gap-2">
        <SectionLabel as="h2" id={`outbox-brief-${item.id}`} size="xs">{t('brief.title')}</SectionLabel>
        {!open ? (
          <span className="min-w-0 flex-1 truncate text-xs text-[color:var(--tx3)]">
            {t('brief.folded')}
          </span>
        ) : <span className="flex-1" />}
        <button
          aria-expanded={open}
          className="comms-compact-button"
          onClick={onToggle}
          type="button"
        >
          {open ? t('brief.hide') : t('brief.show')}
        </button>
      </div>
      {open ? (
        <div className="mt-2 flex flex-col gap-4">
          <div className="flex gap-3">
            <span className="mt-0.5 shrink-0"><AgentAvatar agent={item.agent} size={24} token={token} /></span>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-[color:var(--tx2)]">{t('brief.reasonBy', { agent: item.agent.name })}</div>
              <p className="mt-0.5 whitespace-pre-line text-sm leading-6 text-[color:var(--tx)]">{item.reason}</p>
            </div>
          </div>
          {item.findings.length > 0 ? (
            <div>
              <div className="text-xs font-semibold text-[color:var(--tx2)]">{t('brief.findings')}</div>
              <ul className="mt-1 flex flex-col gap-1">
                {item.findings.map((finding) => (
                  <li className="flex gap-2 text-sm leading-6 text-[color:var(--tx)]" key={finding.text}>
                    <span className="mt-[5px] shrink-0 text-[color:var(--success-text)]"><Icon name="check" size="sm" /></span>
                    <span className="min-w-0">
                      {finding.text}
                      {finding.evidenceId && evidenceById.has(finding.evidenceId) ? (
                        <OutboxEvidenceLink className={evidenceById.get(finding.evidenceId)!.available === false
                          ? 'ml-1 text-xs text-[color:var(--tx3)]' : 'ml-1 text-xs text-[color:var(--lnk)] underline'}
                          evidence={evidenceById.get(finding.evidenceId)!}>
                          {t('brief.source', { title: evidenceById.get(finding.evidenceId)!.title })}
                        </OutboxEvidenceLink>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {item.evidence.length > 0 ? (
            <div>
              <div className="text-xs font-semibold text-[color:var(--tx2)]">
                {t('brief.evidence', { count: item.evidence.length })}
              </div>
              <div className="mt-1"><OutboxEvidenceList evidence={item.evidence} /></div>
            </div>
          ) : null}
        </div>
      ) : null}
      </section>
    </>
  )
}
