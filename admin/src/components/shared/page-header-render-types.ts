import type { ScreenBarItem } from '@nessie/screen-bar'
import type { PageHeaderCustomAction } from './page-header-action-types'

export type HeaderPresentation = { compact?: boolean; trailing?: boolean; fixedWidth?: string; menuStyle?: 'sidebar'; order?: number }
export type HeaderRenderItem = (ScreenBarItem | PageHeaderCustomAction) & HeaderPresentation
