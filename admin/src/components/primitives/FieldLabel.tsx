import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * The label above a form control.
 *
 * Form controls use one readable, title-case label treatment across pages and
 * dialogs. Section headings use {@link SectionLabel}; labels stay smaller and
 * quieter so the hierarchy is clear without relying on all-caps text.
 *
 * It always renders a real `<label htmlFor>`. An `aria-label` on the control
 * is not a substitute: it leaves nothing to click and nothing to read beside
 * the field.
 */

type FieldLabelProps = {
  children: ReactNode
  className?: string
  htmlFor: string
  /**
   * Marks the field required, visibly and in the accessibility tree. The admin
   * had no required marker anywhere, so a person met the requirement only as a
   * button that would not respond.
   */
  required?: boolean
}

export const FieldLabel = ({ children, className, htmlFor, required = false }: FieldLabelProps) => {
  const { t } = useTranslation('common')
  return (
    <label
      className={[
        'form-field-label',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      htmlFor={htmlFor}
    >
      {children}
      {required ? (
        <span className="ml-1 text-[color:var(--danger-text)]" title={t('required')}>
          *
        </span>
      ) : null}
    </label>
  )
}
