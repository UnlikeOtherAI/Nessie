import { useMemo } from 'react';
import { useTranslation } from 'react-i18next'
import { SidebarMenu, type SidebarMenuExpansionController } from '../../components/shared/sidebar-menu';
import { useUoaBillingCapability } from '../../facades/billing/hooks';
import { buildSettingsMenuModel } from './admin-menu/buildSettingsMenuModel';
import type { SettingsNavViewer } from './settings-nav-items';

// Nothing in this menu opens or closes: its one title does not fold.
const NOTHING_FOLDS: SidebarMenuExpansionController = {
  isExpanded: (_id, fallback) => fallback,
  toggle: () => undefined,
}

/**
 * The Your settings list: the sidebar column on every `/settings` page, and on
 * a phone the `/settings` page itself.
 */
export const SettingsSidebarNav = ({ pathname }: { pathname: string }) => {
  const { t } = useTranslation('shell')
  // The capability read either answers for this person or refuses (no
  // billing service, no billing subject); only an answer offers Usage.
  const billing = useUoaBillingCapability();
  const viewer = useMemo<SettingsNavViewer>(
    () => ({ billingAvailable: billing.isSuccess }),
    [billing.isSuccess],
  );

  return <SidebarMenu expansion={NOTHING_FOLDS} model={buildSettingsMenuModel({ pathname, t, viewer })} />;
};
