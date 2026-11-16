import type { NavSectionId } from '../../navigation/nav-items';
import { FocusModeButton } from '../../components/shared/FocusModeButton';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useViewport } from '../../hooks/useViewport';
import { CreateMenuTrigger } from './CreateMenuTrigger';
import { useMainNavigation } from './useMainNavigation';
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext';
import { RailTooltip } from './RailTooltip';
import { sidebarAriaCurrent } from '../../components/shared/row-a11y';
import { UserMenuTrigger } from './UserMenuTrigger';
import { TeamSwitcher } from './TeamSwitcher';
import { useFocusMode } from '../../providers/FocusModeProvider';
import { useTranslation } from 'react-i18next';
import { useNavLabel } from '../../navigation/useNavLabel';
import { NavigationItemIcon } from '../../components/shared/NavigationItemIcon';
import {
  attentionBadgeText,
  navigationItemWaiting,
  useSectionAttention,
} from '../../facades/alerts/section-attention';

type SidebarRailProps = {
  onCreateAgent: () => void;
  onCreateChannel: () => void;
  onCreateMessage: () => void;
  onCreateProject: () => void;
  /** Absent when the person has no project to put a ticket in. */
  onCreateTicket?: () => void;
  onLogout: () => void;
  pathname: string;
  /** Native tablet chrome owns team, Focus and account controls. */
  showIdentityControls?: boolean;
  /** Another persistent control already gives direct access to search. */
  searchVisible?: boolean;
};

export const SidebarRail = ({
  onCreateAgent,
  onCreateChannel,
  onCreateMessage,
  onCreateProject,
  onCreateTicket,
  onLogout,
  pathname,
  showIdentityControls = true,
  searchVisible = false,
}: SidebarRailProps) => {
  const SIDEBAR_RAIL_ITEMS = useMainNavigation().filter((item) => !searchVisible || item.id !== 'search');
  const navigation = usePhoneNavigation();
  const attention = useSectionAttention();
  const badgeIdPrefix = useId();
  const { focusModeEnabled, toggleFocusMode, updating } = useFocusMode();
  const { t } = useTranslation('shell');
  const navLabel = useNavLabel();
  const { capabilities } = useViewport();
  const focusButtonRef = useRef<HTMLButtonElement>(null);
  const [focusTooltipOpen, setFocusTooltipOpen] = useState(false);
  const dismissFocusTooltip = useCallback((): void => setFocusTooltipOpen(false), []);

  useEffect(() => {
    if (
      !focusTooltipOpen
      || capabilities.hover
      || !capabilities.coarsePointer
    ) {
      return undefined;
    }

    // Touch browsers can retain focus after a tap, leaving this otherwise
    // hover-only affordance visible. Give it a short, predictable lifetime.
    const timeoutId = window.setTimeout(dismissFocusTooltip, 5_000);
    return () => window.clearTimeout(timeoutId);
  }, [capabilities.coarsePointer, capabilities.hover, dismissFocusTooltip, focusTooltipOpen]);

  const showFocusTooltip = (): void => {
    setFocusTooltipOpen(true);
  };
  const focusTooltipTitle = focusModeEnabled
    ? t('focus.turnOff') : t('focus.turnOn');
  const focusTooltipDescription = focusModeEnabled
    ? t('focus.resumeDescription')
    : t('focus.pauseDescription');
  return (
    <aside
      className={[
        'admin-sidebar-rail flex h-full w-[65px] flex-col items-center overflow-x-hidden overflow-y-auto',
        'bg-[color:var(--rail)] px-2 pt-2',
        showIdentityControls ? '' : 'admin-sidebar-rail--native-toolbar',
      ].join(' ')}
    >
      {showIdentityControls ? <TeamSwitcher /> : null}

      <nav aria-label={t('navigation.main')} className="w-full shrink-0">
        {SIDEBAR_RAIL_ITEMS.map((item) => {
          const fullLabel = navLabel(item.id, item.label);
          // Return to where the reader last stood in this section rather than its
          // root, so switching tabs and coming back restores the exact page and
          // its URL state. The active section's own button resolves to the
          // current location, which is a harmless no-op navigation.
          const isActive = item.isActive(pathname);
          // What is waiting in the section, said on its button: from anywhere
          // else in the app this is the only place it can be seen.
          const waiting = navigationItemWaiting(attention, item);
          const badgeId = `${badgeIdPrefix}${item.id}`;
          return (
            <Link
              aria-label={fullLabel}
              aria-describedby={waiting > 0 ? badgeId : undefined}
              aria-current={sidebarAriaCurrent(isActive)}
              className={`admin-rail-btn ${isActive ? 'active' : ''}`}
              key={item.id}
              title={fullLabel}
              to={item.section ? item.to : navigation?.sectionTarget(item.id as NavSectionId, item.to) ?? item.to}
            >
              <span className="admin-rail-btn-icon">
                <NavigationItemIcon item={item} />
                {waiting > 0 ? (
                  <span className="nav-attention-badge" data-nav-part="unread" id={badgeId}>
                    {attentionBadgeText(waiting)}
                  </span>
                ) : null}
              </span>
              <span className="admin-rail-btn-label">
                {item.id === 'knowledge' ? t('navigation.knowledgeRail')
                  : item.id === 'projects' ? t('navigation.projectsRail') : fullLabel}
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="flex-1" />

      <div className="flex w-full shrink-0 flex-col items-center">
        <div className="my-2 h-px w-8 bg-[color:var(--overlay)]" />

        {showIdentityControls ? <>
        <FocusModeButton
          aria-describedby={focusTooltipOpen ? 'focus-mode-tooltip' : undefined}
          label={focusTooltipTitle}
          caption={t('focus.label')}
          checked={focusModeEnabled}
          rail
          disabled={updating}
          onClick={toggleFocusMode}
          onBlur={dismissFocusTooltip}
          onFocus={showFocusTooltip}
          onMouseEnter={showFocusTooltip}
          onMouseLeave={dismissFocusTooltip}
          ref={focusButtonRef}
        />

        <RailTooltip
          anchorRef={focusButtonRef}
          description={focusTooltipDescription}
          id="focus-mode-tooltip"
          open={focusTooltipOpen}
          title={focusTooltipTitle}
        />

        </> : null}

        <CreateMenuTrigger
          onCreateAgent={onCreateAgent}
          onCreateChannel={onCreateChannel}
          onCreateMessage={onCreateMessage}
          onCreateProject={onCreateProject}
          onCreateTicket={onCreateTicket}
        />

        {showIdentityControls ? <UserMenuTrigger onLogout={onLogout} /> : null}
      </div>
    </aside>
  );
};
