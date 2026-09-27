import {
  Archive,
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ArrowLeftRight,
  ArrowRightLeft,
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  Bot,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Clock3,
  ClockArrowUp,
  CalendarDays,
  CloudUpload,
  Columns3,
  Code2,
  Copy,
  Database,
  Download,
  Ellipsis,
  Expand,
  Eye,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileInput,
  FileSpreadsheet,
  FileVideo,
  FileText,
  Filter,
  Folder,
  FolderOpen,
  FolderPlus,
  Grip,
  House,
  Info,
  Layers3,
  Link,
  List,
  ListTree,
  LoaderCircle,
  LockKeyhole,
  Mail,
  MessageSquare,
  Minus,
  NotebookPen,
  Paperclip,
  Pencil,
  PencilLine,
  Plus,
  Ruler,
  Shapes,
  RotateCcw,
  RotateCw,
  Search,
  Share2,
  Reply,
  Smile,
  SlidersHorizontal,
  Table2,
  Trash2,
  Upload,
  UserMinus,
  UsersRound,
  ThumbsUp,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { ComponentProps } from 'react'
import type { FileFamily } from '../../shared/file-icons'
import { familyForFilename } from '../../shared/file-icons'

/**
 * One icon vocabulary for every Knowledge surface. Components render these
 * outline glyphs at 16px / 1.8 by default; larger artwork is explicit at the
 * call site. Identity imagery and user-authored emoji remain their own marks.
 */
export const KNOWLEDGE_ICONS = {
  archive: Archive,
  arrowDownAZ: ArrowDownAZ,
  arrowDownWideNarrow: ArrowDownWideNarrow,
  arrowLeftRight: ArrowLeftRight,
  arrowRightLeft: ArrowRightLeft,
  arrowUp: ArrowUp,
  arrowDown: ArrowDown,
  arrowUpRight: ArrowUpRight,
  bot: Bot,
  book: BookOpen,
  check: Check,
  chevronDown: ChevronDown,
  chevronRight: ChevronRight,
  chevronUp: ChevronUp,
  circleAlert: CircleAlert,
  circleInfo: Info,
  clock: Clock3,
  calendar: CalendarDays,
  history: ClockArrowUp,
  cloudUpload: CloudUpload,
  columns: Columns3,
  code: Code2,
  copy: Copy,
  database: Database,
  download: Download,
  ellipsis: Ellipsis,
  expand: Expand,
  eye: Eye,
  file: File,
  fileArchive: FileArchive,
  fileAudio: FileAudio,
  fileCode: FileCode2,
  fileImage: FileImage,
  fileImport: FileInput,
  fileSpreadsheet: FileSpreadsheet,
  fileText: FileText,
  fileVideo: FileVideo,
  filter: Filter,
  folder: Folder,
  folderOpen: FolderOpen,
  folderPlus: FolderPlus,
  grip: Grip,
  home: House,
  layers: Layers3,
  link: Link,
  list: List,
  listTree: ListTree,
  loader: LoaderCircle,
  lock: LockKeyhole,
  mail: Mail,
  message: MessageSquare,
  minus: Minus,
  note: NotebookPen,
  paperclip: Paperclip,
  pencil: Pencil,
  pencilLine: PencilLine,
  plus: Plus,
  refresh: RotateCw,
  redo: RotateCcw,
  reply: Reply,
  smile: Smile,
  search: Search,
  share: Share2,
  ruler: Ruler,
  shapes: Shapes,
  sliders: SlidersHorizontal,
  spreadsheet: Table2,
  trash: Trash2,
  thumbsUp: ThumbsUp,
  upload: Upload,
  userMinus: UserMinus,
  users: UsersRound,
  x: X,
} satisfies Record<string, LucideIcon>

export type KnowledgeIconName = keyof typeof KNOWLEDGE_ICONS

const FAMILY_ICONS: Record<FileFamily, LucideIcon> = {
  folder: KNOWLEDGE_ICONS.folder,
  document: KNOWLEDGE_ICONS.fileText,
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
