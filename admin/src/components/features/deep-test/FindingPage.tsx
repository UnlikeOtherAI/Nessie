import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { Button } from '../../primitives/Button'
import { Icon, type IconName } from '../../primitives/icons'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { HelpRailLayout, useHelpRail } from '../../shared/HelpRail'
import { KeyValueList } from '../../shared/KeyValueList'
import { PageBody, PageFooter, Section } from '../../shared/PageBody'
import type { PageHeaderAction } from '../../shared/page-header-action-types'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { CodeExcerptView } from './CodeExcerptView'
import { useHeaderMark } from './deep-test-header'
import { DeepTestHelpRail } from './DeepTestHelpRail'
import type { FindingDetail } from '../../../lib/deep-test-model'
import { SeverityPill, useDeepTestWords } from './deep-test-words'
import { FindingTicket } from './FindingsTable'

export type FindingPageProps = {
  /** Said first on the page: that it runs on example data, while it does. */
  banner?: ReactNode
  /** A decision about it is being saved. */
  busy?: boolean
  /** The commit the review read, which the evidence was compared with. */
  commit: string
  /** Made-up data: it says so and its ticket cannot be opened. */
  example?: boolean
  finding: FindingDetail
  initialHelpOpen?: boolean
  onBack: () => void
  /** Puts the finding aside, or takes that back. Absent for a reader who may only look. */
  onIgnore?: (ignored: boolean) => void
  /** Opens the finding's ticket on the board, made now if it has none; absent when the reader may not make one. */
  onOpenTicket?: () => void
  projectName: string
  /** A vulnerability with a date to fix it by, or a weakness in how the code is built. */
  security: boolean
}

/**
 * DeepTest's own words, with the names it quotes from the code set as code. Nothing else in them is
 * formatting: the text can repeat what the reviewed repository says, links and pictures included.
 */
const DeepTestText = ({ text }: { text: string }) => text.split('`').map((part, index) => (
  index % 2 ? <code className="rounded bg-[color:var(--hover)] px-1 font-mono text-[0.92em]" key={index}>{part}</code> : part
))

const Prose = ({ paragraphs }: { paragraphs: readonly string[] }) => (
  <div className="grid max-w-3xl gap-3">
    {paragraphs.map((paragraph) => (
      <p className="text-sm leading-6 text-[color:var(--tx2)] [overflow-wrap:anywhere]" key={paragraph}><DeepTestText text={paragraph} /></p>
    ))}
  </div>
)

const CHECK_MARK: Record<'failed' | 'open' | 'passed', { className: string; icon: IconName }> = {
  failed: { className: 'text-[color:var(--danger-text)]', icon: 'circleX' },
  open: { className: 'text-[color:var(--tx3)]', icon: 'clock' },
  passed: { className: 'text-[color:var(--success-text)]', icon: 'circleCheck' },
}

/**
 * One finding, in the order somebody fixing it needs: what is wrong, the code
 * that proves it, how it would be used, what it would cost, how to fix it and
 * how to know the fix worked. The second opinion comes last, because it is
 * about how far to trust the rest. What can be done here is decide: make its
 * ticket or put it aside. The work itself is tracked on the project's board.
 */
export const FindingPage = ({
  banner, busy = false, commit, example = false, finding, initialHelpOpen, onBack, onIgnore, onOpenTicket, projectName,
  security,
}: FindingPageProps) => {
  const { t } = useTranslation('deepTest')
  const mark = useHeaderMark(<Icon name={security ? 'shieldAlert' : 'ruler'} />)
  const words = useDeepTestWords()
  const help = useHelpRail('deep-test-finding', initialHelpOpen)
  const phone = useNavigationLayout() === 'single'
  const decisions = example ? [] : [
    ...(onOpenTicket && !finding.ignored ? [{
      icon: 'squareCheck' as const, id: 'open-ticket', onSelect: onOpenTicket, priority: 100,
      label: finding.ticket ? t('finding.openTicket', { key: finding.ticket.key }) : t('finding.createTicket'),
    }] : []),
    ...(onIgnore && !finding.ticket ? [{
      icon: finding.ignored ? 'inbox' as const : 'archive' as const, id: 'ignore-finding', priority: 80,
      label: t(finding.ignored ? 'triage.restore' : 'triage.ignore'), onSelect: () => onIgnore(!finding.ignored),
    }] : []),
  ]
  // A finding's title is long. On a phone it heads the page, and what can be done moves under it.
  const actions: PageHeaderAction[] = phone ? [] : decisions.map((action) => ({ ...action, disabled: busy }))
  const score = (value: number): string => t('finding.outOfFive', { value })
  const opinion = finding.secondOpinion
  const serious = finding.severity === 'critical' || finding.severity === 'high'
  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<DeepTestHelpRail onClose={() => help.setOpen(false)} topic={example ? 'finding' : security ? 'project' : 'architecture'} />}
      wide={help.wide}>
      <ScreenHeader actions={actions} backLabel={projectName} leading={mark} onBack={onBack}
        title={phone ? t('findings.finding') : finding.title} wrapTitle />
      <PageBody>
        <div className="grid gap-4" data-testid="deep-test-finding">
          {banner}
          {example ? <Notice tone="info">{t('example.notice')}</Notice> : null}
          {phone ? <h2 className="text-lg font-semibold leading-snug text-[color:var(--tx)] [overflow-wrap:anywhere]">{finding.title}</h2> : null}
          <div className="flex flex-wrap items-center gap-2">
            <SeverityPill severity={finding.severity} />
            <Pill height="control" tone="outline" uppercase={false}>{words.confidence(finding.confidence)}</Pill>
          </div>
          {/* The title is the statement cut short; said in full above, it is not said twice. */}
          {finding.statement.replace(/\.$/, '') === finding.title.replace(/\.$/, '') ? null : (
            <p className="max-w-3xl text-base text-[color:var(--tx)]">{finding.statement}</p>
          )}
          {finding.confidence === 'unchecked' ? (
            // The one confidence that asks something of the reader says what, and where the answer goes.
            <Notice data-testid="deep-test-finding-needs-you" tone="warning">
              {finding.ticket && !example ? t('finding.needsYouTicket', { key: finding.ticket.key }) : t('finding.needsYou')}
            </Notice>
          ) : null}
          <KeyValueList className="max-w-3xl" items={[
            ...(finding.where ? [{ label: t('finding.facts.where'), mono: true, value: finding.where }] : []),
            // Only a vulnerability has a time to be fixed in; how code is built is improved when the team plans it.
            ...(security ? [{ label: t('finding.facts.fixBy'),
              value: t('finding.facts.fixByValue', { date: words.date(finding.fixBy), target: t(`finding.target.${finding.severity}`) }) }] : []),
            { label: t('finding.facts.found'), value: words.date(finding.foundAt) },
            { label: t(finding.ignored ? 'findings.decision' : 'finding.facts.ticket'), value: <FindingTicket finding={finding} /> },
            ...(finding.rule ? [{ label: t('finding.facts.rule'), value: finding.rule.title }] : []),
            // DeepTest does not score a finding yet: a real one's numbers only restate its severity.
            ...(example ? [{ label: t('finding.facts.scores'), value: t('finding.facts.scoresValue', {
              exploitability: score(finding.scoring.exploitability), exposure: score(finding.scoring.exposure),
              impact: score(finding.scoring.impact),
            }) }] : []),
          ]} layout="grid" />
        </div>

        {finding.found.length ? (
          <Section title={t('finding.found')}><Prose paragraphs={finding.found} /></Section>
        ) : null}

        {finding.evidence.length ? (
          <Section description={t('finding.evidenceText')} title={t('finding.evidence')}>
            <div className="grid max-w-4xl gap-4">
              {finding.evidence.map((excerpt) => (
                <CodeExcerptView commit={commit} excerpt={excerpt} key={`${excerpt.path}:${excerpt.startLine}`} />
              ))}
            </div>
          </Section>
        ) : null}

        {finding.path.length ? (
          <Section title={t('finding.path')}>
            <ol className="grid max-w-3xl gap-2 text-sm leading-6 text-[color:var(--tx2)]">
              {finding.path.map((step, index) => (
                <li className="flex gap-3" key={step}>
                  <span className="w-5 shrink-0 text-right font-semibold tabular-nums text-[color:var(--tx)]">{index + 1}.</span>
                  <span className="min-w-0 flex-1">{step}</span>
                </li>
              ))}
            </ol>
          </Section>
        ) : null}

        {finding.impact.length ? (
          <Section title={t('finding.impact')}><Prose paragraphs={finding.impact} /></Section>
        ) : null}

        {finding.fix.length || finding.fixExample ? (
          <Section title={t('finding.fix')}>
            <Prose paragraphs={finding.fix} />
            {finding.fixExample ? <div className="max-w-4xl"><CodeExcerptView excerpt={finding.fixExample} /></div> : null}
          </Section>
        ) : null}

        {finding.checklist.length ? (
          <Section description={t('finding.checklistText')} title={t('finding.checklist')}>
            <ul className="grid max-w-3xl gap-2 text-sm text-[color:var(--tx2)]">
              {finding.checklist.map((item) => {
                const state = item.passed === null ? 'open' : item.passed ? 'passed' : 'failed'
                const mark = CHECK_MARK[state]
                return (
                  <li className="flex items-start gap-2.5" key={item.text}>
                    <Icon className={`mt-0.5 ${mark.className}`} name={mark.icon} size="sm" title={t(`finding.check.${state}`)} />
                    <span className="min-w-0 flex-1">{item.text}</span>
                  </li>
                )
              })}
            </ul>
          </Section>
        ) : null}

        {opinion.state !== 'none' || !serious ? (
          <Section title={t('finding.secondOpinion.title')}>
            <p className="max-w-3xl text-sm leading-6 text-[color:var(--tx2)]">
              {opinion.state === 'none' ? t('finding.secondOpinion.none')
                : opinion.state === 'agreed' ? `${t('finding.secondOpinion.agreed')} ${opinion.text}`
                  : `${t('finding.secondOpinion.lowered', { from: words.severity(opinion.from).label,
                    to: words.severity(finding.severity).label })} ${opinion.text}`}
            </p>
          </Section>
        ) : null}
      </PageBody>
      {phone && decisions.length ? (
        <PageFooter>
          <div className="flex flex-wrap justify-end gap-2 border-t border-[color:var(--sep)] py-3"
            data-testid="deep-test-finding-decisions">
            {[...decisions].reverse().map((action) => (
              <Button disabled={busy} key={action.id} onClick={action.onSelect}
                variant={action.id === 'open-ticket' ? 'primary' : undefined}>{action.label}</Button>
            ))}
          </div>
        </PageFooter>
      ) : null}
    </HelpRailLayout>
  )
}
