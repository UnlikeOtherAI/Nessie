import type { ReactNode } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { FinderView } from './finder-view'

export type FinderScope =
  | { kind: 'org' }
  | { kind: 'project'; projectId: string }
  | { kind: 'agent'; spaceId: string; agentId: string }

export type DocumentsFinderProps = {
  canManageSpace: boolean
  /**
   * The view the address falls back to when it names none. The workspace
   * decides it once and hands it to the Finder and to the document beside it,
   * so the two cannot read the view differently (`useFinderDefaultView`).
   */
  defaultView: FinderView
  spaceDisplayName?: string
  onCreateRootFolder?: () => void
  onOpenSettings: (folder?: KnowledgePageRecord) => void
  documentPane?: ReactNode
  scope: FinderScope
}
