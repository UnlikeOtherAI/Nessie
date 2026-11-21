import type { ComponentType } from 'react'
import type { EmailLinkPreview, EmailLinkPreviewRequest, EmailMediaCheck } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import type { MarkdownImageUpload } from '../markdown-editor/markdown-editor-upload'

export type EmailComposerInsertKind = 'picture' | 'video' | 'document'

export type EmailComposerDocumentPickerProps = {
  disabled: boolean
  kind: EmailComposerInsertKind
  onSelect: (page: KnowledgePageRecord | undefined) => void
  selectedId?: string
}

export type EmailComposerMedia = {
  check: (body: string, signal: AbortSignal) => Promise<EmailMediaCheck>
  uploadPicture: MarkdownImageUpload
  previewLink: (request: EmailLinkPreviewRequest) => Promise<EmailLinkPreview>
  DocumentPicker: ComponentType<EmailComposerDocumentPickerProps>
}
