import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../../components/primitives/Notice'
import { SectionLabel } from '../../../components/primitives/SectionLabel'
import { Select } from '../../../components/shared/FormControls'
import { useNavigationStyleSetting } from '../../../facades/auth/hooks'
import { isNavigationStyle } from '../../../lib/navigation-style'

/**
 * Where a person chooses whether an agent's conversations and their documents
 * are listed in the page (Classic) or in the menu on the left (Tree). It saves
 * the moment the choice changes and says so; a write that fails puts the
 * control back where it was and says that instead.
 *
 * The first card on the page, above the colours: how the app is laid out is
 * the choice everything else on this page is dressed over
 * (docs/plans/2026-09-29-navigation-style-preference.md).
 */
export const NavigationStylePanel = () => {
  const { t } = useTranslation('settings')
  const { saveFailed, saved, saving, setStyle, style } = useNavigationStyleSetting()
  const hintId = useId()

  return (
    <section className="admin-card p-4" data-testid="navigation-style-panel">
      <SectionLabel>{t('appearance.navigationStyle.title')}</SectionLabel>
      <div className="mt-2 text-sm text-[color:var(--tx2)]">
        {t('appearance.navigationStyle.description')}
      </div>

      <div className="mt-4 max-w-md">
        <Select
          aria-describedby={hintId}
          aria-label={t('appearance.navigationStyle.title')}
          data-testid="navigation-style-select"
          onChange={(event) => {
            if (isNavigationStyle(event.target.value)) setStyle(event.target.value)
          }}
          value={style}
        >
          <option value="classic">{t('appearance.navigationStyle.classic')}</option>
          <option value="tree">{t('appearance.navigationStyle.tree')}</option>
        </Select>
      </div>
      <p className="mt-2 text-sm text-[color:var(--tx2)]" id={hintId}>
        {style === 'tree'
          ? t('appearance.navigationStyle.treeHint')
          : t('appearance.navigationStyle.classicHint')}
      </p>

      {saveFailed ? (
        <Notice className="mt-3" role="alert" size="sm" tone="danger">
          {t('appearance.navigationStyle.saveFailed')}
        </Notice>
      ) : (
        // Always mounted, so a screen reader hears the words arrive.
        <p
          className="mt-3 min-h-5 text-sm text-[color:var(--success-text)]"
          data-testid="navigation-style-saved"
          role="status"
        >
          {saved && !saving ? t('appearance.navigationStyle.saved') : ''}
        </p>
      )}
    </section>
  )
}
