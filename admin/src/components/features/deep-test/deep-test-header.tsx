import type { ReactNode } from 'react'

import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { ProjectAvatar } from '../../shared/ProjectAvatar'

/**
 * What a DeepTest page puts before its title, or nothing on a phone. A phone's
 * header starts with Back and the team, and the shared header gives that lane
 * about half the row: a mark placed after them is drawn on top of the team's
 * own. No other project or Dev page puts one there.
 */
export const useHeaderMark = (mark: ReactNode): ReactNode => (useNavigationLayout() === 'single' ? undefined : mark)

/**
 * The warning triangle and the project's name as the page's first line, on a
 * phone only: the header has no room for the triangle there and often not for
 * the whole name, and a security project is never shown without its triangle.
 */
export const SecurityProjectLine = ({ name }: { name: string }) => {
  if (useNavigationLayout() !== 'single') return null
  return (
    <div className="flex min-w-0 items-center gap-2" data-testid="deep-test-project-line">
      <ProjectAvatar security size={24} token={null} />
      <span className="min-w-0 text-sm font-semibold text-[color:var(--tx)]">{name}</span>
    </div>
  )
}
