import type { ReactNode, RefObject } from 'react'
import type { ScreenBarItem } from '@nessie/screen-bar'
import type { PageHeaderCustomAction } from './page-header-action-types'

export type HeaderPresentation = {
  /** Local web presentation only; the screen-bar descriptor stays serializable. */
  iconContent?: ReactNode
  buttonRef?: RefObject<HTMLButtonElement | null>
  compact?: boolean
  trailing?: boolean
  fixedWidth?: string
  menuStyle?: 'sidebar'
  order?: number
}
export type HeaderRenderItem = (ScreenBarItem | PageHeaderCustomAction) & HeaderPresentation
