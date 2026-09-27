import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { channelHashClassName, projectSelectionClassName, renderUnreadCount } from './SidebarRow';
import { ChannelGlyph } from '../../components/shared/RoomVisibilityGlyph';
import { sidebarAriaCurrent } from '../../components/shared/row-a11y';
import { ProjectAvatar } from '../../components/primitives/ProjectAvatar';
import { getCookie, setCookie } from '../../lib/storage';
import { prewarmRowHandlers, usePrewarm } from '../../navigation/prewarm';
import { useAuthSession } from '../../providers/AuthSessionProvider';
import { GroupDmSidebarLabel } from './GroupDmSidebarLabel';
import { SidebarEmptyNote } from './SidebarEmptyNote';
import { SidebarMenuSection } from './SidebarMenuSection';
import { SidebarPlusIcon } from './SidebarPlusIcon';
import { SidebarTreeChevron, SidebarTreeChildren, SidebarTreeNode } from '../../components/primitives/SidebarTree';
import { useSidebarRowMenu } from './useSidebarRowMenu';
import type {
  CreateChannelTarget,
  RevealedChannel,
  SidebarMenu,
  SidebarProject,
} from './types';

const COLLAPSED_PROJECT_IDS_COOKIE = 'collapsedProjectIds';

const AddChannelIcon = () => (
  <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
    <path d="M12 5v14M5 12h14" strokeLinecap="round" />
  </svg>
);

const ProjectSettingsIcon = () => (
  <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const MoreIcon = () => (
  <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24">
    <circle cx="5" cy="12" r="1.8" />
    <circle cx="12" cy="12" r="1.8" />
    <circle cx="19" cy="12" r="1.8" />
  </svg>
);

export const parseCollapsedProjectIds = (value: string | null): Set<string> => {
  if (!value) return new Set();

  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string'));
  } catch {
    return new Set();
  }
};

export const retainCollapsedProjectIds = (
  collapsedProjectIds: ReadonlySet<string>,
  projects: readonly SidebarProject[],
): Set<string> => {
  const projectIds = new Set<string>(projects.map((project) => project.id));
  return new Set([...collapsedProjectIds].filter((projectId) => projectIds.has(projectId)));
};

export const serializeCollapsedProjectIds = (collapsedProjectIds: ReadonlySet<string>): string =>
  JSON.stringify([...collapsedProjectIds]);

/**
 * The collapsed set with one project opened. Returns the set it was given when
 * that project is already open, so the caller can skip the state write and the
 * cookie: a new Set every render is a re-render every render.
 */
export const expandCollapsedProject = (
  collapsedProjectIds: ReadonlySet<string>,
  projectId: string,
): ReadonlySet<string> => {
  if (!collapsedProjectIds.has(projectId)) return collapsedProjectIds;
  const next = new Set(collapsedProjectIds);
  next.delete(projectId);
  return next;
};

type SidebarProjectsSectionProps = {
  attentionCountByProjectId: Map<string, number>;
  currentChannelId?: string;
  currentProjectId?: string;
  onNavigateChannel: (channelId: string) => void;
  onNavigateProject: (projectId: string) => void;
  onOpenCreateChannel: (target?: CreateChannelTarget) => void;
  onOpenCreateProject: () => void;
  /** The project's Settings — its name, picture, visibility and people. */
  onOpenProjectSettings: (projectId: string) => void;
  onToggleStar: (type: 'channel' | 'project' | 'user', id: string) => void;
  projectsCollapsed: boolean;
  revealedChannel: RevealedChannel | null;
  setSidebarMenu: (updater: (current: SidebarMenu) => SidebarMenu) => void;
  sidebarMenu: SidebarMenu;
  sidebarProjects: SidebarProject[];
  sidebarProjectsLoaded: boolean;
  starredChannelIds: Set<string>;
  starredProjectIds: Set<string>;
  teamIdByProjectId: Map<string, string>;
  toggleProjectsCollapsed: () => void;
  visibleSidebarProjects: SidebarProject[];
};

export const SidebarProjectsSection = ({
  attentionCountByProjectId,
  currentChannelId,
  currentProjectId,
  onNavigateChannel,
  onNavigateProject,
  onOpenCreateChannel,
  onOpenCreateProject,
  onOpenProjectSettings,
  onToggleStar,
  projectsCollapsed,
  revealedChannel,
  setSidebarMenu,
  sidebarMenu,
  sidebarProjects,
  sidebarProjectsLoaded,
  starredChannelIds,
  starredProjectIds,
  teamIdByProjectId,
  toggleProjectsCollapsed,
  visibleSidebarProjects,
}: SidebarProjectsSectionProps) => {
  const { t } = useTranslation('shell');
  const { token } = useAuthSession();
  const prewarm = usePrewarm();
  const [collapsedProjectIds, setCollapsedProjectIds] = useState(() =>
    parseCollapsedProjectIds(getCookie(COLLAPSED_PROJECT_IDS_COOKIE)),
  );

  const persistCollapsedProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(COLLAPSED_PROJECT_IDS_COOKIE, serializeCollapsedProjectIds(projectIds));
  }, []);

  useEffect(() => {
    if (!sidebarProjectsLoaded) return;

    setCollapsedProjectIds((current) => {
      const next = retainCollapsedProjectIds(current, sidebarProjects);
      if (next.size === current.size) return current;
      persistCollapsedProjectIds(next);
      return next;
    });
  }, [persistCollapsedProjectIds, sidebarProjects, sidebarProjectsLoaded]);

  const toggleProjectCollapsed = useCallback((projectId: string) => {
    setCollapsedProjectIds((current) => {
      const next = new Set(current);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      persistCollapsedProjectIds(next);
      return next;
    });
  }, [persistCollapsedProjectIds]);

  // A channel nobody can see is not a channel that was created: a channel added
  // to a project whose list is closed opens that list. Keyed by the new
  // channel's id, so collapsing the project and adding another one opens it
  // again — and so this never fights a collapse the person performs afterwards.
  useEffect(() => {
    const projectId = revealedChannel?.projectId;
    if (!projectId) return;

    setCollapsedProjectIds((current) => {
      const next = expandCollapsedProject(current, projectId);
      if (next === current) return current;
      persistCollapsedProjectIds(next);
      return next as Set<string>;
    });
  }, [persistCollapsedProjectIds, revealedChannel]);

  const closeProjectMenu = useCallback(() => {
    setSidebarMenu(() => null);
  }, [setSidebarMenu]);

  // Only one project menu is ever open at a time — `sidebarMenu` (lifted so it
  // can coordinate with the channel menu's own open/closed state) says which,
  // and the shared hook owns the position plus the Escape/scroll/resize close.
  const { openAt, position: menuPosition } = useSidebarRowMenu(
    sidebarMenu?.type === 'project',
    closeProjectMenu,
  );

  return (
    <SidebarMenuSection
      action={
        <button
          aria-label={t('projects.create')}
          className="admin-sidebar-plus"
          onClick={onOpenCreateProject}
          type="button"
        >
          <SidebarPlusIcon />
        </button>
      }
      id="sidebar-nav-projects"
      isCollapsed={projectsCollapsed}
      onToggle={toggleProjectsCollapsed}
      className="sidebar-projects-section"
      title={t('navigation.projects')}
    >
      {visibleSidebarProjects.length === 0 ? (
        <SidebarEmptyNote>{t('projects.empty')}</SidebarEmptyNote>
      ) : visibleSidebarProjects.map((project) => {
        const isStarredProject = starredProjectIds.has(project.id);
        const isProjectCollapsed = collapsedProjectIds.has(project.id);
        const isProjectMenuOpen =
          sidebarMenu?.type === 'project' && sidebarMenu.projectId === project.id;
        const projectChannelsId = `sidebar-project-${project.id}-channels`;
        const projectUnreadCount = project.channels.reduce(
          (total, channel) => total + (channel.unreadCount ?? 0),
          0,
        ) + (attentionCountByProjectId.get(project.id) ?? 0);

        return (
          <SidebarTreeNode key={project.id} className="sidebar-project-group">
            <div
              className={[
                'admin-sb-item sidebar-project-tile group',
                isProjectCollapsed && projectUnreadCount > 0 ? 'unread' : '',
                projectSelectionClassName(project.id, currentProjectId, currentChannelId),
              ].join(' ')}
            >
              <button
                aria-controls={projectChannelsId}
                aria-expanded={!isProjectCollapsed}
                aria-label={isProjectCollapsed
                  ? t('projects.expandChannels', { name: project.name })
                  : t('projects.collapseChannels', { name: project.name })}
                className="admin-sidebar-more sidebar-project-disclosure flex-shrink-0"
                onClick={(event) => {
                  event.stopPropagation();
                  toggleProjectCollapsed(project.id);
                }}
                type="button"
              >
                <SidebarTreeChevron expanded={!isProjectCollapsed} />
              </button>
              <button
                aria-current={sidebarAriaCurrent(
                  projectSelectionClassName(project.id, currentProjectId, currentChannelId) === 'active',
                )}
                className="sidebar-project-link"
                onClick={() => onNavigateProject(project.id)}
                type="button"
                {...prewarmRowHandlers(prewarm, `/projects/${project.id}`)}
              >
                <ProjectAvatar
                  avatarAttachmentId={project.avatarAttachmentId}
                  avatarEmoji={project.avatarEmoji}
                  size={15}
                  token={token}
                />
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                {isProjectCollapsed ? renderUnreadCount(projectUnreadCount) : null}
              </button>
              <span
                className={[
                  'sidebar-row-star flex-shrink-0 cursor-pointer px-0.5 text-sm leading-none transition-opacity',
                  isStarredProject
                    ? 'ml-1 text-[color:var(--warning-text)] opacity-100'
                    : 'ml-auto text-[color:var(--tx3)] opacity-0 group-hover:opacity-100',
                ].join(' ')}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleStar('project', project.id);
                }}
              >
                {isStarredProject ? '★' : '☆'}
              </span>
              <span className="relative ml-1 flex-shrink-0">
                <span
                  aria-label={t('projects.actionsFor', { name: project.name })}
                  aria-expanded={isProjectMenuOpen}
                  aria-haspopup="menu"
                  className={[
                    'admin-sidebar-more',
                    isProjectMenuOpen ? 'is-open' : '',
                  ].join(' ')}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isProjectMenuOpen) {
                      closeProjectMenu();
                      return;
                    }

                    openAt(e.currentTarget.getBoundingClientRect());
                    setSidebarMenu(() => ({ projectId: project.id, type: 'project' }));
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <MoreIcon />
                </span>
                {isProjectMenuOpen && menuPosition
                  ? createPortal(
                      <>
                        <button
                          aria-hidden="true"
                          className="fixed inset-0 z-[var(--layer-popover)] cursor-default"
                          onClick={(e) => {
                            e.stopPropagation();
                            closeProjectMenu();
                          }}
                          tabIndex={-1}
                          type="button"
                        />
                        <span
                          className="admin-sidebar-menu admin-sidebar-menu-project fixed z-[var(--layer-popover)] admin-sidebar-menu-channel-project"
                          onClick={(e) => e.stopPropagation()}
                          role="menu"
                          style={menuPosition}
                        >
                          <span
                            aria-label={t('projects.addChannelLabel')}
                            onClick={(e) => {
                              e.stopPropagation();
                              closeProjectMenu();
                              onOpenCreateChannel({
                                projectId: project.id,
                                projectName: project.name,
                                teamId: teamIdByProjectId.get(project.id),
                              });
                            }}
                            role="button"
                            tabIndex={0}
                          >
                            <AddChannelIcon />
                            <span>{t('projects.addChannel')}</span>
                          </span>
                          <span
                            onClick={(e) => {
                              e.stopPropagation();
                              closeProjectMenu();
                              onOpenProjectSettings(project.id);
                            }}
                            role="button"
                            tabIndex={0}
                          >
                            <ProjectSettingsIcon />
                            <span>{t('overhaul.projectSettings', { ns: 'shell' })}</span>
                          </span>
                        </span>
                      </>,
                      document.body,
                    )
                  : null}
              </span>
            </div>

            {!isProjectCollapsed ? (
              <SidebarTreeChildren className="sidebar-project-children" id={projectChannelsId}>
                {project.channels.length === 0 ? (
                  <SidebarEmptyNote indent="child">{t('projects.noChannels')}</SidebarEmptyNote>
                ) : null}
                {project.channels.map((channel) => {
                  const isStarredChannel = starredChannelIds.has(channel.id);
                  return (
                    <button
                      aria-current={sidebarAriaCurrent(channel.id === currentChannelId)}
                      key={channel.id}
                      className={[
                        'admin-sb-item sidebar-child group',
                        (channel.unreadCount ?? 0) > 0 ? 'unread' : '',
                        channel.id === currentChannelId ? 'active' : '',
                      ].join(' ')}
                      onClick={() => onNavigateChannel(channel.id)}
                      type="button"
                      {...prewarmRowHandlers(prewarm, `/channels/${channel.id}`)}
                    >
                      <ChannelGlyph className={channelHashClassName} visibility={channel.visibility} />
                      <GroupDmSidebarLabel label={channel.label} />
                      {renderUnreadCount(channel.unreadCount)}
                      <span
                        className={[
                          'sidebar-row-star flex-shrink-0 cursor-pointer px-0.5 text-sm leading-none transition-opacity',
                          isStarredChannel
                            ? 'ml-1 text-[color:var(--warning-text)] opacity-100'
                            : 'ml-auto text-[color:var(--tx3)] opacity-0 group-hover:opacity-100',
                        ].join(' ')}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleStar('channel', channel.id);
                        }}
                      >
                        {isStarredChannel ? '★' : '☆'}
                      </span>
                    </button>
                  );
                })}
              </SidebarTreeChildren>
            ) : null}
          </SidebarTreeNode>
        );
      })}
    </SidebarMenuSection>
  );
};
