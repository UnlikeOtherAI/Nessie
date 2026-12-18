import { useMemo } from 'react';
import { useTranslation } from 'react-i18next'
import { SidebarMenu, nothingFolds } from '../../components/shared/sidebar-menu';
import { useUoaBillingCapability } from '../../facades/billing/hooks';
import { useAuthSession } from '../../providers/AuthSessionProvider';
import { buildSettingsMenuModel } from './admin-menu/buildSettingsMenuModel';
import type { SettingsNavViewer } from './settings-nav-items';

/**
 * The Your settings list: the sidebar column on every `/settings` page, and on
 * a phone the `/settings` page itself.
 */
export const SettingsSidebarNav = ({ pathname }: { pathname: string }) => {
  const { t } = useTranslation('shell')
  // The capability read either answers for this person or refuses (no
  // billing service, no billing subject); only an answer offers Usage.
  const billing = useUoaBillingCapability();
  const { me } = useAuthSession();
  const viewer = useMemo<SettingsNavViewer>(
    () => ({
      billingAvailable: billing.isSuccess,
      guest: me?.context.standing === 'guest',
      isSuperAdmin: me?.user.superAdmin === true,
    }),
    [billing.isSuccess, me?.context.standing, me?.user.superAdmin],
  );

  return <SidebarMenu expansion={nothingFolds} model={buildSettingsMenuModel({ pathname, t, viewer })} />;
};
