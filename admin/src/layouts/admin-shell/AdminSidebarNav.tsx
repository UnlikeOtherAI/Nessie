import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SidebarMenu, nothingFolds } from '../../components/shared/sidebar-menu';
import { useUoaBillingCapability } from '../../facades/billing/hooks';
import { useTeamArchiveAccess } from '../../facades/auth/team-archive';
import { useFailedWorkflowRuns } from '../../facades/workflows/hooks';
import { isReactNativeWebView, requestNativeFullRefresh } from '../../lib/native-shell';
import { buildAdminMenuModel } from './admin-menu/buildAdminMenuModel';
import {
  ADMIN_NAV,
  isAdminNavGroupVisible,
  isAdminNavItemActive,
  isAdminNavItemVisible,
} from './admin-nav-items';
import type { AdminNavGroup, AdminNavGroupId, AdminNavViewer } from './admin-nav-items';

// Re-exported so existing call sites (e.g. `admin/test/*-nav-*.test.ts`,
// which import the nav table straight from this file) keep working without
// a path change — the data itself lives in `admin-nav-items.tsx`.
export { ADMIN_NAV, isAdminNavGroupVisible, isAdminNavItemActive, isAdminNavItemVisible };
export type { AdminNavGroup, AdminNavGroupId, AdminNavViewer };

type AdminSidebarNavProps = AdminNavViewer & {
  pathname: string;
};

/**
 * The Admin menu: the nav table, read for the person in front of it and
 * handed to the one sidebar menu as a model.
 */
export const AdminSidebarNav = ({
  canManageOrganization,
  pathname,
  isAdmin,
  isOwner,
  isSuperAdmin,
  isUoaSession,
}: AdminSidebarNavProps) => {
  const { t } = useTranslation('shell');
  const billing = useUoaBillingCapability();
  const archiveAccess = useTeamArchiveAccess();
  const viewer = useMemo<AdminNavViewer>(
    () => ({
      billingAvailable: billing.isSuccess,
      canManageBilling: billing.data?.canManageBilling === true,
      canReadTeamUsage: billing.data?.canReadTeamUsage === true,
      canSeeTeamDanger: archiveAccess.isSuccess && archiveAccess.data?.visible === true,
      canManageOrganization, isAdmin, isOwner, isSuperAdmin, isUoaSession,
    }),
    [archiveAccess.isSuccess, archiveAccess.data?.visible, billing.isSuccess, billing.data?.canManageBilling,
      billing.data?.canReadTeamUsage,
      canManageOrganization, isAdmin, isOwner, isSuperAdmin, isUoaSession],
  );
  // W29: the count is the entitlement-scoped failed-runs feed the triage
  // column reads.
  const { data: failedWorkflowRuns = [] } = useFailedWorkflowRuns();

  const model = buildAdminMenuModel({
    failedWorkflowRuns: failedWorkflowRuns.length,
    // The native shell keeps the cache-busting full refresh, as the menu's
    // last row under a rule of its own.
    onFullRefresh: isReactNativeWebView() ? requestNativeFullRefresh : undefined,
    pathname,
    t,
    viewer,
  });

  return <SidebarMenu expansion={nothingFolds} model={model} />;
};
