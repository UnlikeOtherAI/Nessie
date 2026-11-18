import { useTranslation } from 'react-i18next'

import { caseDate, caseTitle, safeguardingCasePath } from '../../components/features/safeguarding/safeguarding-view'
import { SafeguardingRefusal } from '../../components/features/safeguarding/SafeguardingRefusal'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { TabBar } from '../../components/primitives/TabBar'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { Row, RowList } from '../../components/shared/RowList'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsSafeguardingReviewer, useSafeguardingCases } from '../../facades/safeguarding/hooks'
import { useTabParam } from '../../navigation/useTabParam'

const STATUSES = ['open', 'decided'] as const

/**
 * `/admin/advanced/safeguarding` — the cases waiting for a safeguarding
 * reviewer, the longest-waiting first, and the decided ones
 * (docs/standards/safeguarding-review.md → "The reviewers' page"). Only a super
 * user who holds the safeguarding flag reaches the list; the server refuses
 * everybody else, and the screen says who can rather than showing an empty list.
 */
export const SafeguardingPage = () => {
  const { t, i18n } = useTranslation('safeguarding')
  const reviewer = useIsSafeguardingReviewer()
  const [status, selectStatus] = useTabParam('status', STATUSES, 'open')
  // The strip's count is the open list's own, read once for both tabs.
  const open = useSafeguardingCases('open', reviewer)
  const decided = useSafeguardingCases('decided', reviewer && status === 'decided')
  const list = status === 'open' ? open : decided
  const items = list.data?.items ?? []
  const unchecked = open.data?.uncheckedRuns ?? 0

  return (
    <div className="flex h-full flex-col" data-testid="safeguarding-page">
      <ScreenHeader
        tabs={reviewer ? (
          <TabBar
            ariaLabel={t('statusLabel')}
            items={[
              { ...(open.data && open.data.items.length > 0 ? { count: open.data.items.length } : {}),
                label: t('open'), value: 'open' },
              { label: t('decided'), value: 'decided' },
            ]}
            onChange={selectStatus}
            value={status}
          />
        ) : undefined}
        title={t('title')}
      />
      <PageBody>
        {!reviewer ? <SafeguardingRefusal /> : (
          <div className="mx-auto grid w-full max-w-3xl gap-4 py-2">
            <p className="text-sm text-[color:var(--tx2)]">{t('intro')}</p>
            {unchecked > 0 ? (
              <Notice data-testid="safeguarding-unchecked" tone="warning">{t('unchecked', { count: unchecked })}</Notice>
            ) : null}
            <QueryState
              emptyLabel={status === 'open' ? t('emptyOpen') : t('emptyDecided')}
              errorLabel={t('loadFailed')}
              isEmpty={list.isSuccess && items.length === 0}
              loadingLabel={t('loading')}
              query={list}
            >
              {() => (
                <RowList label={t('title')}>
                  {items.map((item) => (
                    <Row
                      data={{ 'data-testid': 'safeguarding-case-row' }}
                      href={safeguardingCasePath(item.id)}
                      key={item.id}
                      // The pill stays one short word so a phone keeps the title; a
                      // decided case says what was decided in its second line.
                      subtitle={[
                        ...(item.decision ? [t(`decision.${item.decision}`)] : []),
                        t('row.opened', { when: caseDate(item.openedAt, i18n.language) }),
                        item.reason,
                      ].join(' · ')}
                      title={caseTitle(item, t)}
                      trailing={item.status === 'open'
                        ? <Pill size="sm" tone="warning">{t('row.waiting')}</Pill>
                        : <Pill size="sm" tone="muted">{t('decided')}</Pill>}
                    />
                  ))}
                </RowList>
              )}
            </QueryState>
          </div>
        )}
      </PageBody>
    </div>
  )
}
