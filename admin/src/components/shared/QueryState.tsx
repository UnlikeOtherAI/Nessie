import type { ReactNode } from 'react'
import i18n from '../../i18n/i18n'
import { Skeleton, type SkeletonVariant } from '../primitives/Skeleton'

/**
 * The structural minimum a caller must hand over: whether the fetch is in
 * flight, whether it failed, and how to ask for it again. Every TanStack
 * `UseQueryResult` satisfies it; nothing else is read, so the component never
 * has to know the row type.
 *
 * A source with no `refetch` is deliberately *not* accepted. The one recovery
 * this component offers is a Retry wired to `refetch()`, and a Retry button
 * that cannot retry is worse than the sentence it replaces.
 */
type QueryStateSource = {
  isError: boolean
  isLoading: boolean
  refetch: () => unknown
}

type QueryStateProps = {
  /**
   * The body, deferred. It runs only in the success branch, so it may
   * dereference `query.data` without the `?? []` guard every inline triad
   * carried purely to survive the loading render.
   */
  children: () => ReactNode
  /**
   * Spacing shared by loading, error and empty states. Choose padding that
   * matches the content this state replaces.
   */
  className?: string
  /**
   * Shown when `isEmpty` is true. Omit it when the success body already
   * renders its own "nothing here" — several list components do, and a page
   * that spells the empty line twice would show neither at the right size.
   */
  emptyLabel?: string
  /** The sentence before the Retry. Ends in a full stop; Retry follows it. */
  errorLabel: string
  isEmpty?: boolean
  loadingLabel: string
  loadingVariant?: SkeletonVariant
  query: QueryStateSource
}

/** Shared skeleton loading, error/retry and empty states for asynchronous content. */
export const QueryState = ({
  children,
  className = 'py-8',
  emptyLabel,
  errorLabel,
  isEmpty = false,
  loadingLabel,
  loadingVariant = 'list',
  query,
}: QueryStateProps) => {
  const line = (tone: string) => [className, 'text-center text-sm', tone].join(' ')

  if (query.isLoading) {
    return (
      <Skeleton className={`${className} w-full`} label={loadingLabel} variant={loadingVariant} />
    )
  }

  if (query.isError) {
    return (
      <div className={line('text-[color:var(--danger-text)]')}>
        {errorLabel}{' '}
        <button className="underline" onClick={() => void query.refetch()} type="button">
          {i18n.t('retry', { ns: 'common' })}
        </button>
      </div>
    )
  }

  if (isEmpty && emptyLabel) {
    return <div className={line('text-[color:var(--tx3)]')}>{emptyLabel}</div>
  }

  return <>{children()}</>
}
