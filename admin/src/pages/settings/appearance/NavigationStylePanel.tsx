import { useTranslation } from 'react-i18next'
import { Notice } from '../../../components/primitives/Notice'
import { Select } from '../../../components/shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'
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

  return (
    <div data-testid="navigation-style-panel">
      <SettingsGroup title={t('appearance.navigationStyle.group')}>
        <SettingsRow
          description={style === 'tree'
            ? t('appearance.navigationStyle.treeHint')
            : t('appearance.navigationStyle.classicHint')}
          title={t('appearance.navigationStyle.title')}
        >
        <Select
          aria-label={t('appearance.navigationStyle.title')}
          className="min-w-48"
          data-testid="navigation-style-select"
          onChange={(event) => {
            if (isNavigationStyle(event.target.value)) setStyle(event.target.value)
          }}
          value={style}
          size="compact"
        >
          <option value="classic">{t('appearance.navigationStyle.classic')}</option>
          <option value="tree">{t('appearance.navigationStyle.tree')}</option>
        </Select>
        </SettingsRow>
      </SettingsGroup>
      {saveFailed ? (
        <Notice className="mt-3" role="alert" size="sm" tone="danger">
          {t('appearance.navigationStyle.saveFailed')}
        </Notice>
      ) : (
        // Always mounted, so a screen reader hears the words arrive.
        <p
          className="mt-3 text-sm text-[color:var(--success-text)] empty:mt-0"
          data-testid="navigation-style-saved"
          role="status"
        >
          {saved && !saving ? t('appearance.navigationStyle.saved') : ''}
        </p>
      )}
    </div>
  )
}
