import { useState } from 'react'
import { useTranslation } from 'react-i18next'

/** Readable structure without an unsafe raw JSON editor or invented display conversion. */
export const CrmReadOnlyValue = ({ value, depth = 0 }: { value: unknown; depth?: number }) => {
  const { t } = useTranslation('commsCrm')
  const [limit, setLimit] = useState(50)
  if (value === null || value === undefined) return <span>{t('fields.emptyValue')}</span>
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return <span className="whitespace-pre-wrap break-words">{typeof value === 'boolean'
      ? t(value ? 'fields.yes' : 'fields.no') : String(value)}</span>
  }
  if (depth >= 6) return <details><summary>{t('profiles.nestedValue')}</summary>
    <CrmReadOnlyValue value={value} />
  </details>
  const entries = Array.isArray(value) ? value.map((item, index) => [String(index + 1), item] as const)
    : Object.entries(value as Record<string, unknown>)
  return <dl className="grid gap-2">
    {entries.slice(0, limit).map(([key, item]) => <div className="grid gap-1" key={key}>
      <dt className="text-xs text-[color:var(--tx3)]">{t(`profiles.members.${key}`, { defaultValue: key })}</dt>
      <dd className="pl-2"><CrmReadOnlyValue depth={depth + 1} value={item} /></dd>
    </div>)}
    {entries.length > limit ? <button className="admin-button admin-button-secondary justify-self-start"
      onClick={() => setLimit((current) => current + 50)} type="button">{t('profiles.showMore')}</button> : null}
  </dl>
}
