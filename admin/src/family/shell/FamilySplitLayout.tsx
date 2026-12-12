import type { CSSProperties, ReactNode } from 'react'
import { QueryState, type QueryStateProps } from '../../components/shared/QueryState'
import { FamilyButton } from './FamilyButton'
import { FamilyEmptyState } from './FamilyEmptyState'
import './family-split.css'

export type FamilySplitLayoutProps = {
  centerMissing?: boolean
  className?: string
  detail: ReactNode | null
  detailClassName?: string
  detailSurface?: 'card' | 'paper'
  errorLabel: string
  hasSelection: boolean
  list: ReactNode
  listClassName?: string
  listWidth?: string
  loadingLabel: string
  missingActionLabel?: string
  missingBody?: string
  onMissingBack?: () => void
  overlay?: ReactNode
  phoneLayout: boolean
  pickBody?: string
  query: QueryStateProps['query']
  suppressMissing?: boolean
}

export const FamilySplitLayout = ({
  centerMissing = false,
  className,
  detail,
  detailClassName,
  detailSurface,
  errorLabel,
  hasSelection,
  list,
  listClassName,
  listWidth,
  loadingLabel,
  missingActionLabel,
  missingBody,
  onMissingBack,
  overlay,
  phoneLayout,
  pickBody,
  query,
  suppressMissing = false,
}: FamilySplitLayoutProps) => {
  const pane = detail ?? (
    <div className="family-split-missing" data-center={centerMissing || undefined}>
      {suppressMissing ? null : (
        <FamilyEmptyState
          action={hasSelection && onMissingBack && missingActionLabel
            ? <FamilyButton onClick={onMissingBack} tone="quiet">{missingActionLabel}</FamilyButton>
            : undefined}
          body={hasSelection ? (missingBody ?? '') : (pickBody ?? '')}
        />
      )}
    </div>
  )
  const style = listWidth ? ({ '--family-split-list-width': listWidth } as CSSProperties) : undefined

  return (
    <QueryState errorLabel={errorLabel} loadingLabel={loadingLabel} loadingVariant="list" query={query}>
      {() => phoneLayout ? (
        <div className={['family-split', className].filter(Boolean).join(' ')} data-layout="single">
          {hasSelection ? pane : list}
        </div>
      ) : (
        <div className={['family-split', className].filter(Boolean).join(' ')} data-layout="split" style={style}>
          <div className={['family-split-list', listClassName].filter(Boolean).join(' ')}>{list}</div>
          {detailSurface || detailClassName ? (
            <div
              className={['family-split-detail', detailClassName].filter(Boolean).join(' ')}
              data-surface={detailSurface}
            >
              {pane}
            </div>
          ) : pane}
          {overlay}
        </div>
      )}
    </QueryState>
  )
}
