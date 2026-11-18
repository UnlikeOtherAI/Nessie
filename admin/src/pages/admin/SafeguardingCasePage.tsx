import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import type { SafeguardingCaseDetail } from '@nessie/schemas'

import { SafeguardingConversation } from '../../components/features/safeguarding/SafeguardingConversation'
import { SafeguardingDecisionForm } from '../../components/features/safeguarding/SafeguardingDecisionForm'
import { SafeguardingRefusal } from '../../components/features/safeguarding/SafeguardingRefusal'
import { caseDate, caseTitle } from '../../components/features/safeguarding/safeguarding-view'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { SectionLabel } from '../../components/primitives/SectionLabel'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsSafeguardingReviewer, useSafeguardingCase } from '../../facades/safeguarding/hooks'

const Facts = ({ detail }: { detail: SafeguardingCaseDetail }) => {
  const { t, i18n } = useTranslation('safeguarding')
  const rows: Array<[string, string]> = [
    [t('case.team'), detail.teamName ?? t('case.teamUnknown')],
    [t('case.ageBand'), detail.ageBand ? t(`ageBand.${detail.ageBand}`) : t('ageBand.unknown')],
    [t('case.opened'), caseDate(detail.openedAt, i18n.language)],
    [t('case.conversationState'), detail.withheld ? t('case.withheld') : t('case.released')],
  ]
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[max-content_1fr]" data-testid="safeguarding-facts">
      {rows.map(([label, value]) => (
        <div className="contents" key={label}>
          <dt className="text-[color:var(--tx3)]">{label}</dt>
          <dd className="text-[color:var(--tx)]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const History = ({ detail }: { detail: SafeguardingCaseDetail }) => {
  const { t, i18n } = useTranslation('safeguarding')
  return (
    <ol className="grid gap-2 text-sm" data-testid="safeguarding-history">
      {detail.events.map((event) => {
        const who = event.actorUserId === null ? t('history.platform')
          : event.actorIsYou ? t('history.you') : t('history.anotherReviewer')
        return (
          <li className="grid gap-0.5" key={event.id}>
            <span className="text-[color:var(--tx)]">{t(`history.${event.action}`, { who })}</span>
            <span className="text-xs text-[color:var(--tx3)]">{caseDate(event.createdAt, i18n.language)}</span>
            {event.note ? <span className="whitespace-pre-wrap text-xs text-[color:var(--tx2)]">{event.note}</span> : null}
          </li>
        )
      })}
    </ol>
  )
}

/**
 * `/admin/advanced/safeguarding/:caseId` — one case: what the judgement said,
 * the conversation in the member's own words, the reviewer's decision, and who
 * did what to it and when (docs/standards/safeguarding-review.md). Opening the
 * page and reading the conversation are each recorded on the case.
 */
export const SafeguardingCasePage = () => {
  const { t, i18n } = useTranslation('safeguarding')
  const reviewer = useIsSafeguardingReviewer()
  const { caseId } = useParams<{ caseId?: string }>()
  const query = useSafeguardingCase(caseId, reviewer)
  const detail = query.data

  return (
    <div className="flex h-full flex-col" data-testid="safeguarding-case-page">
      <ScreenHeader title={detail ? caseTitle(detail, t) : t('case.title')} />
      <PageBody>
        {!reviewer || !caseId ? <SafeguardingRefusal /> : (
          <QueryState
            errorLabel={t('case.loadFailed')}
            loadingLabel={t('loading')}
            loadingVariant="detail"
            query={query}
          >
            {() => detail ? (
              <div className="mx-auto grid w-full max-w-3xl gap-6 py-2">
                <section className="grid gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {detail.status === 'open'
                      ? <Pill tone="warning">{t('row.waiting')}</Pill>
                      : <Pill tone="muted">{t(`decision.${detail.decision ?? 'closed_no_action'}`)}</Pill>}
                    {detail.laterJudgements > 0
                      ? <Pill tone="outline">{t('case.laterJudgements', { count: detail.laterJudgements })}</Pill>
                      : null}
                  </div>
                  <Notice tone="info">
                    <p className="font-medium">{t('case.reasonLabel')}</p>
                    <p className="mt-1 whitespace-pre-wrap" data-testid="safeguarding-reason">{detail.reason}</p>
                  </Notice>
                  <Facts detail={detail} />
                </section>
                <section className="grid gap-3">
                  <SectionLabel as="h2" size="sm">{t('conversation.title')}</SectionLabel>
                  <SafeguardingConversation caseId={detail.id} />
                </section>
                <section className="grid gap-3">
                  <SectionLabel as="h2" size="sm">{t('decide.title')}</SectionLabel>
                  {detail.status === 'open' ? (
                    <>
                      <p className="text-sm text-[color:var(--tx2)]">{t('decide.intro')}</p>
                      <SafeguardingDecisionForm caseId={detail.id} />
                    </>
                  ) : (
                    <div className="grid gap-1 text-sm" data-testid="safeguarding-decided">
                      <p className="text-[color:var(--tx)]">{t(`decision.${detail.decision ?? 'closed_no_action'}`)}</p>
                      {detail.decidedAt ? (
                        <p className="text-xs text-[color:var(--tx3)]">{caseDate(detail.decidedAt, i18n.language)}</p>
                      ) : null}
                      {detail.decisionNote ? (
                        <p className="whitespace-pre-wrap text-[color:var(--tx2)]">{detail.decisionNote}</p>
                      ) : null}
                    </div>
                  )}
                </section>
                <section className="grid gap-3">
                  <SectionLabel as="h2" size="sm">{t('history.title')}</SectionLabel>
                  <History detail={detail} />
                </section>
              </div>
            ) : null}
          </QueryState>
        )}
      </PageBody>
    </div>
  )
}
