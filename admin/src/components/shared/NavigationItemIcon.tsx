import type { NavigationItem } from '../../navigation/nav-items'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { PROJECT_SHORTCUT_ARROW_PATH, PROJECT_SHORTCUT_ARROW_SIZE } from '../../lib/project-icon'
import { ProjectAvatar } from './ProjectAvatar'

/** Project shortcuts keep their saved picture, with a small corner link marker. */
export const NavigationItemIcon = ({ item, size = 20 }: { item: NavigationItem; size?: number }) => {
  const { token } = useAuthSession()
  const Icon = item.icon
  return <span aria-hidden="true" className="relative inline-flex shrink-0" style={{ height: size, width: size }}>
    {item.project ? <>
      <ProjectAvatar {...item.project} navigation size={size} token={token} />
      <span className="absolute -bottom-px -right-px grid h-2 w-2 place-items-center rounded-[2px]
        bg-[color:var(--panel)] text-[color:var(--tx2)] ring-1 ring-[color:var(--sep)]" data-project-shortcut-arrow>
        <svg fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={3.5}
          style={{ height: PROJECT_SHORTCUT_ARROW_SIZE, width: PROJECT_SHORTCUT_ARROW_SIZE }} viewBox="0 0 24 24">
          <path d={PROJECT_SHORTCUT_ARROW_PATH} />
        </svg>
      </span>
    </> : <Icon className="h-full w-full" />}
  </span>
}
