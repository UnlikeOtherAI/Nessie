import type { LucideIcon } from 'lucide-react'
import type { ComponentProps } from 'react'
import type { FileFamily } from '../../shared/file-icons'
import { familyForFilename } from '../../shared/file-icons'
import { ICONS, type IconName } from '../../primitives/icons'

/**
 * Knowledge's marks are the admin's: the one icon library
 * (`components/primitives/icons`), under the names Knowledge has always
 * called them by. Components render these outline glyphs at 16px / 1.8 by
 * default; larger artwork is explicit at the call site. Identity imagery and
 * user-authored emoji remain their own marks.
 */
export const KNOWLEDGE_ICONS = ICONS

export type KnowledgeIconName = IconName

const FAMILY_ICONS: Record<FileFamily, LucideIcon> = {
  folder: KNOWLEDGE_ICONS.folder,
  document: KNOWLEDGE_ICONS.fileText,
  wireframe: KNOWLEDGE_ICONS.shapes,
  spreadsheet: KNOWLEDGE_ICONS.spreadsheet,
  pdf: KNOWLEDGE_ICONS.fileText,
  word: KNOWLEDGE_ICONS.fileText,
  excel: KNOWLEDGE_ICONS.fileSpreadsheet,
  powerpoint: KNOWLEDGE_ICONS.fileSpreadsheet,
  image: KNOWLEDGE_ICONS.fileImage,
  audio: KNOWLEDGE_ICONS.fileAudio,
  video: KNOWLEDGE_ICONS.fileVideo,
  archive: KNOWLEDGE_ICONS.fileArchive,
  code: KNOWLEDGE_ICONS.fileCode,
  text: KNOWLEDGE_ICONS.fileText,
  mail: KNOWLEDGE_ICONS.mail,
  book: KNOWLEDGE_ICONS.book,
  unknown: KNOWLEDGE_ICONS.file,
}

export const knowledgeIconForFamily = (family: FileFamily): LucideIcon => FAMILY_ICONS[family]

export const knowledgeIconForFilename = (filename: string): LucideIcon =>
  knowledgeIconForFamily(familyForFilename(filename))

export const knowledgeIconForMime = (mime: string): LucideIcon => {
  if (mime.startsWith('image/')) return KNOWLEDGE_ICONS.fileImage
  if (mime.startsWith('audio/')) return KNOWLEDGE_ICONS.fileAudio
  if (mime.startsWith('video/')) return KNOWLEDGE_ICONS.fileVideo
  if (mime.includes('spreadsheet') || mime.includes('excel')) return KNOWLEDGE_ICONS.fileSpreadsheet
  if (mime.includes('zip') || mime.includes('compressed')) return KNOWLEDGE_ICONS.fileArchive
  if (mime.startsWith('text/')) return KNOWLEDGE_ICONS.fileText
  return KNOWLEDGE_ICONS.file
}

type KnowledgeIconProps = {
  className?: string
  name: KnowledgeIconName
  size?: number
  strokeWidth?: number
  title?: string
}

export const KnowledgeIcon = ({
  className,
  name,
  size = 16,
  strokeWidth = 1.8,
  title,
}: KnowledgeIconProps) => {
  const Icon = KNOWLEDGE_ICONS[name]
  return (
    <Icon aria-hidden={title ? undefined : true} className={className} size={size} strokeWidth={strokeWidth}>
      {title ? <title>{title}</title> : null}
    </Icon>
  )
}

type KnowledgeGlyphProps = Omit<ComponentProps<LucideIcon>, 'title'> & {
  fixedWidth?: boolean
  icon: LucideIcon
  title?: string
}

export const KnowledgeGlyph = ({
  fixedWidth: _fixedWidth,
  icon: Icon,
  size = 16,
  strokeWidth = 1.8,
  title,
  ...props
}: KnowledgeGlyphProps) => (
  <Icon
    aria-hidden={props['aria-hidden'] ?? (props['aria-label'] ? undefined : true)}
    size={size}
    strokeWidth={strokeWidth}
    {...props}
  >
    {title ? <title>{title}</title> : null}
  </Icon>
)
