import type { RefObject } from 'react'
import type { ScreenBarItem } from '@nessie/screen-bar'
import type { PageHeaderCustomAction } from './page-header-action-types'

export type HeaderPresentation = {
  buttonRef?: RefObject<HTMLButtonElement | null>
  compact?: boolean
  trailing?: boolean
  fixedWidth?: string
  menuStyle?: 'sidebar'
  order?: number
}
export type HeaderRenderItem = (ScreenBarItem | PageHeaderCustomAction) & HeaderPresentation
