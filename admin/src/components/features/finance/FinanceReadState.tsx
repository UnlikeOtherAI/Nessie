import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cashErrorKey } from '../../../facades/finance-cash/api'
import { Notice } from '../../primitives/Notice'

export type FinanceReadStateProps = {
  className?: string
  error?: unknown
  errorMessage?: (error: unknown) => string
  extra?: ReactNode
  loadingMessage?: string
  message?: string
  minHeight?: boolean
  retry?: () => unknown
  retryLabel?: string
  role?: 'alert' | 'status'
  tone?: 'notice' | 'plain'
}

export function FinanceReadState({
  className,
  error,
  errorMessage,
  extra,
  loadingMessage,
  message,
  minHeight = false,
  retry,
  retryLabel,
  role,
  tone = 'plain',
}: FinanceReadStateProps) {
  const { t } = useTranslation('finance')
  const isError = error !== undefined && error !== null && error !== false
  const text = message ?? (isError
    ? (errorMessage ? errorMessage(error) : t('cash.' + cashErrorKey(error)))
    : (loadingMessage ?? t('cash.loading')))
  const resolvedRole = role ?? (isError ? 'alert' : 'status')
  const retryBtn = retry ? (
    <button
      type="button"
      className={minHeight
        ? 'admin-button admin-button-secondary admin-button-wrap justify-self-start min-h-11'
        : 'admin-button admin-button-secondary'}
      onClick={() => { void retry() }}
    >
      {retryLabel ?? t('cash.retry')}
    </button>
  ) : null

  if (!isError && !message && !extra && !retryBtn) {
    return tone === 'notice'
      ? <Notice role={resolvedRole} tone="neutral">{text}</Notice>
      : <p role={resolvedRole}>{text}</p>
  }

  if (tone === 'notice') {
    return <div className={className ?? 'grid justify-items-start gap-2'}>
      <Notice role={resolvedRole} tone={isError ? 'danger' : 'neutral'}>{text}</Notice>
      {extra}
      {retryBtn}
    </div>
  }

  return <div className={className ?? 'grid min-w-0 justify-items-start gap-2 [overflow-wrap:anywhere]'} role={message ? resolvedRole : undefined}>
    <p role={message ? undefined : resolvedRole}>{text}</p>
    {extra}
    {retryBtn}
  </div>
}
