import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionLabel } from '../../../primitives/SectionLabel'
import { Icon } from '../../../primitives/icons'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { AgentAvatar } from '../../../shared/AgentAvatar'
import { Disclosure } from '../../../shared/Disclosure'
import { OutboxEvidenceList } from './OutboxEvidenceList'
import { useOutboxFolds, type OutboxFold } from './outbox-folds'
import type { OutboxItem } from '../../../../facades/comms/outbox-model'

/**
 * Under the message, what a reviewer needs to agree with it: the agent's
 * reason in its own words, the facts it relied on — each pointing at the
 * evidence it came from — and the evidence itself. Each part folds on its
 * own and stays folded on this device, so a reviewer who has read the
 * reasoning for a hundred pubs keeps only the part they still check.
 */
export const OutboxReasoning = ({ item }: { item: OutboxItem }) => {
  const { t } = useTranslation('commsOutbox')
  const token = useOptionalAuthSession()?.token ?? null
  const folds = useOutboxFolds()
  if (!item.agent) return null
  const evidenceTitle = new Map(item.evidence.map((entry) => [entry.id, entry.title]))
  const fold = (name: OutboxFold, label: ReactNode, children: ReactNode) => (
    <Disclosure
      data-testid={`outbox-fold-${name}`}
      label={label}
      onOpenChange={(open) => folds.setOpen(name, open)}
      open={folds.isOpen(name)}
    >
      {children}
    </Disclosure>
  )
  if (!item.agent) return null
  return (
    <section
      aria-labelledby={`outbox-reasoning-${item.id}`}
      className="border-t border-[color:var(--sep)] px-[var(--page-gutter)] py-3"
    >
      <div className="flex min-h-8 items-center">
        <SectionLabel as="h2" id={`outbox-reasoning-${item.id}`} size="xs">{t('brief.title')}</SectionLabel>
      </div>
      <div className="mt-1 flex flex-col gap-1">
        {fold('reason', t('brief.reasonBy', { agent: item.agent.name }), (
          <div className="flex gap-3">
            <span className="mt-0.5 shrink-0"><AgentAvatar agent={item.agent} size={24} token={token} /></span>
            <p className="min-w-0 flex-1 whitespace-pre-line text-sm leading-6 text-[color:var(--tx)]">{item.reason}</p>
          </div>
        ))}
        {item.findings.length > 0 ? fold('findings', t('brief.findings'), (
          <ul className="flex flex-col gap-1">
            {item.findings.map((finding) => (
              <li className="flex gap-2 text-sm leading-6 text-[color:var(--tx)]" key={finding.text}>
                <span className="mt-[5px] shrink-0 text-[color:var(--success-text)]"><Icon name="check" size="sm" /></span>
                <span className="min-w-0">
                  {finding.text}
                  {finding.evidenceId && evidenceTitle.has(finding.evidenceId) ? (
                    <span className="text-xs text-[color:var(--tx3)]">
                      {' '}{t('brief.source', { title: evidenceTitle.get(finding.evidenceId) })}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )) : null}
        {item.evidence.length > 0 ? fold('evidence', t('brief.evidence', { count: item.evidence.length }), (
          <OutboxEvidenceList evidence={item.evidence} />
        )) : null}
      </div>
    </section>
  )
}
