import { useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import type { NativeActionKind } from '../../../../facades/finance-native-actions/contracts'
import { preparationInventoryPath, type PreparationOrigin } from '../../../../facades/finance-native-preparations/api'

export function PreparationDoorway({ kind, origin, canUse }: {
  kind: NativeActionKind; origin: PreparationOrigin; canUse: () => boolean;
}) {
  const { t } = useTranslation('financeNativeActions')
  const open = useOpenRoute()
  return <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11"
    disabled={!canUse()} onClick={() => {
      if (canUse()) void open(preparationInventoryPath(kind) + '?' + new URLSearchParams(origin))
    }}>{t('preparation.inventory')}</button>
}
