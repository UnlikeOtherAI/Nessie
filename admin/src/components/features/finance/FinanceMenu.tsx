import { useTranslation } from 'react-i18next'
import { nothingFolds, SidebarMenu, type SidebarMenuModel } from '../../shared/sidebar-menu'
import { financeMenuModel } from './finance-menu'

/** The sidebar and authored menu pages draw the same scoped, flat menu. */
export const FinanceMenu = ({ screen, menuScreen, frame = 'aside' }: {
  screen: string; menuScreen: string; frame?: SidebarMenuModel['frame']
}) => {
  const { t } = useTranslation('finance')
  const { t: shell } = useTranslation('shell')
  return <SidebarMenu expansion={nothingFolds} model={financeMenuModel(screen, menuScreen,
    key => t(key === 'title' ? key : `menu.${key}`), shell('navigation.comms'), frame)} />
}
