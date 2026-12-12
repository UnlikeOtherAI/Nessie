import { useTranslation } from 'react-i18next'
import type { CatalogContentReviewRecord } from '@nessie/schemas'
import { catalogContentCheckText } from '../../i18n/catalog-content-check'

type Props = {
  review: CatalogContentReviewRecord | null | undefined
  documentPaths?: readonly string[]
  onDocument?: (path: string) => void
  /** What a path is called on the screen that shows it; the path itself when this names none. */
  pathLabel?: (path: string) => string | undefined
}

/** One repair list for catalogue checks; only exact known document paths may open a reader. */
export const CatalogContentCheckDetails = ({ review, documentPaths = [], onDocument, pathLabel }: Props) => {
  const { t } = useTranslation('common')
  const units = review?.state === 'clean' ? [] : review?.units.filter((unit) => unit.state !== 'clean') ?? []
  if (!units.length) return null
  return <details className="text-sm" data-testid="catalogue-check-details">
    <summary className="cursor-pointer py-2 text-[color:var(--tx2)]">{t('catalogueCheck.title')}</summary>
    <ul className="grid gap-3 py-2">
      {units.map((unit, index) => <li className="grid gap-1" key={`${unit.path}:${unit.criterion}:${index}`}>
        {onDocument && documentPaths.includes(unit.path) ? <button type="button"
          className="min-h-11 break-all text-left text-[color:var(--lnk)]" onClick={() => onDocument(unit.path)}>
          {pathLabel?.(unit.path) ?? unit.path}
        </button> : <code className="break-all text-xs text-[color:var(--tx3)]">
          {pathLabel?.(unit.path) ?? (unit.path === 'bundle' ? t('catalogueCheck.bundle') : unit.path)}
        </code>}
        <p className="leading-5 text-[color:var(--tx2)]">{catalogContentCheckText(unit.criterion)}</p>
      </li>)}
    </ul>
  </details>
}
