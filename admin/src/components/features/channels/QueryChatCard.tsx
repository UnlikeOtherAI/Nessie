import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChatCardShell } from '../../shared/ChatCardShell'

type CardQueryState = {
  isError: boolean
  isPending?: boolean
  isLoading?: boolean
  refetch: () => unknown
}

/**
 * Shared loading / error-with-retry / empty / body wrapper for chat message
 * cards that render live API reads inside {@link ChatCardShell}.
 */
export const QueryChatCard = ({
  children,
  className,
  empty,
  emptyLabel,
  errorLabel,
  footer,
  header,
  loading,
  query,
  testId,
}: {
  children: ReactNode
  className?: string
  empty?: boolean
  emptyLabel?: string
  errorLabel: string
  footer?: ReactNode
  header?: ReactNode
  loading: ReactNode
  query: CardQueryState
  testId?: string
}) => {
  const { t } = useTranslation('common')
  const pending = query.isPending ?? query.isLoading ?? false

  return (
    <ChatCardShell className={className} testId={testId}>
      {header}
      {pending ? (
        loading
      ) : query.isError ? (
        <div className="text-xs" role="alert">
          {errorLabel}{' '}
          <button className="underline" onClick={() => void query.refetch()} type="button">
            {t('retry')}
          </button>
        </div>
      ) : empty && emptyLabel ? (
        <p className="text-xs">{emptyLabel}</p>
      ) : (
        children
      )}
      {footer}
    </ChatCardShell>
  )
}

/** Shared eyebrow / title / description shell for inline connection cards in chat. */
export const ConnectCardShell = ({
  children,
  description,
  eyebrow,
  title,
}: {
  children: ReactNode
  description: string
  eyebrow: string
  title: string
}) => (
  <div className="mt-2 max-w-2xl rounded-lg border border-[var(--sep)] bg-[var(--panel)] p-3">
    <span className="text-[11px] font-semibold uppercase text-[var(--tx3)]">{eyebrow}</span>
    <div className="mt-1 text-sm font-semibold text-[var(--tx)]">{title}</div>
    <p className="mt-1 text-sm leading-6 text-[var(--tx2)]">{description}</p>
    <div className="mt-3">{children}</div>
  </div>
)
