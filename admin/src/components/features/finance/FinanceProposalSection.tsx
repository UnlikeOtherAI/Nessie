import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cashErrorKey } from '../../../facades/finance-cash/api'
import { formatNativeSummaryAmount } from '../../../facades/finance-native-summary/presentation'
import { Section } from '../../shared/PageBody'
import { FinanceReadState } from './FinanceReadState'

export type FinanceKeyValueItem = {
  bdi?: boolean
  fullWidth?: boolean
  key?: string
  label: ReactNode
  srOnlyLabel?: boolean
  value: ReactNode
}

export function FinanceKeyValueList({ items, className, variant = 'inline', ariaLabel }: {
  items: readonly (FinanceKeyValueItem | null | undefined | false)[]
  className?: string
  variant?: 'cards' | 'grid' | 'inline'
  ariaLabel?: string
}) {
  const visible = items.filter((item): item is FinanceKeyValueItem => Boolean(item))
  if (visible.length === 0) return null
  if (variant === 'inline') {
    return <dl aria-label={ariaLabel} className={className ?? 'grid grid-cols-[auto_1fr] gap-x-3 gap-y-1'}>
      {visible.map((item, index) => {
        const key = item.key ?? (typeof item.label === 'string' ? item.label : String(index))
        const content = item.bdi ? <bdi>{item.value}</bdi> : item.value
        return <div key={key} className={item.fullWidth ? 'col-span-2' : 'contents'}>
          <dt className={item.srOnlyLabel ? 'sr-only' : undefined}>{item.label}</dt>
          <dd className="break-words">{content}</dd>
        </div>
      })}
    </dl>
  }
  const gridClass = variant === 'cards'
    ? 'grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3'
    : 'grid min-w-0 gap-3 sm:grid-cols-2'
  return <dl aria-label={ariaLabel} className={className ?? gridClass}>
    {visible.map((item, index) => {
      const key = item.key ?? (typeof item.label === 'string' ? item.label : String(index))
      return <div key={key} className="min-w-0">
        <dt className="text-sm text-[color:var(--tx2)]">{item.label}</dt>
        <dd className={variant === 'cards' ? 'break-words tabular-nums' : 'whitespace-pre-wrap break-words'}>
          {item.bdi ? <bdi>{item.value}</bdi> : item.value}
        </dd>
      </div>
    })}
  </dl>
}

export const formatFinanceUtcDate = (isoDate: string, language: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(isoDate + 'T00:00:00Z'))

export const formatFinanceDateTime = (iso: string, language: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

export const formatFinanceMoney = (money: { amount: string; currency: string }, language: string) =>
  `${formatNativeSummaryAmount(money.amount, language)} ${money.currency}`

type ProposalSource<T> = {
  data?: readonly T[]
  error: unknown
  failure?: { error: unknown }
  isError: boolean
  isLoading: boolean
  refetch: () => void
  target?: string
}

export function FinanceProposalSection<T>({
  beforeRows,
  children,
  errorMessage,
  hideRetry = false,
  loadingMessage,
  minHeightRetry = false,
  proposals,
  retryLabel,
  rows,
  showOnError = false,
  title,
  tone = 'plain',
}: {
  beforeRows?: ReactNode
  children: (rows: readonly T[]) => ReactNode
  errorMessage?: (error: unknown) => string
  hideRetry?: boolean
  loadingMessage?: string
  minHeightRetry?: boolean
  proposals: ProposalSource<T>
  retryLabel?: string
  rows?: readonly T[]
  showOnError?: boolean
  title?: string
  tone?: 'notice' | 'plain'
}) {
  const { t } = useTranslation('finance')
  const list = rows ?? proposals.data
  const hasError = Boolean(proposals.failure || proposals.isError)
  if (!proposals.target && !list?.length && !(showOnError && hasError)) return null
  const error = proposals.failure?.error ?? proposals.error
  const body = <>
    {hasError ? <FinanceReadState
      error={error ?? true}
      errorMessage={errorMessage ?? (cause => t('cash.' + cashErrorKey(cause)))}
      minHeight={minHeightRetry}
      retry={hideRetry ? undefined : proposals.refetch}
      retryLabel={retryLabel}
      tone={tone}
    /> : null}
    {proposals.target && proposals.isLoading
      ? <p role="status">{loadingMessage ?? t('cash.loading')}</p> : null}
    {beforeRows}
    {list ? children(list) : null}
  </>
  return title ? <Section title={title}>{body}</Section> : body
}
