import type { IconName } from '../primitives/icons'

export const fileExtension = (filename: string): string | undefined =>
  filename.includes('.') ? filename.split('.').pop()?.toLowerCase() : undefined

const MARKDOWN_EXT = new Set(['md', 'markdown', 'mdown', 'mkd', 'mdx'])

export const isMarkdownFilename = (filename: string): boolean => {
  const ext = fileExtension(filename)
  return ext ? MARKDOWN_EXT.has(ext) : false
}

export const isArchiveFilename = (filename: string): boolean =>
  /\.(zip|rar|tar|gz|tgz|tbz2?|txz|7z|tar\.(?:bz2|xz))$/i.test(filename)

export { spreadsheetSourceFor, isSpreadsheetSourceFilename } from '../../lib/spreadsheet-source'
export type { SpreadsheetSourceVerdict } from '../../lib/spreadsheet-source'

export type PreviewKind = 'image' | 'pdf' | 'text' | 'video' | 'audio' | null

const IMAGE_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico', 'apng', 'jfif', 'pjpeg',
])
const VIDEO_EXT = new Set(['mp4', 'webm', 'ogv', 'm4v', 'mov'])
const AUDIO_EXT = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba'])
const TEXT_EXT = new Set([
  'txt', 'text', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonc', 'json5', 'xml', 'yml', 'yaml',
  'toml', 'ini', 'cfg', 'conf', 'config', 'env', 'properties', 'log', 'diff', 'patch', 'srt', 'vtt',
  'ts', 'js', 'mjs', 'cjs', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'sh', 'bash', 'zsh', 'fish',
  'ps1', 'bat', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'java', 'kt', 'kts', 'swift', 'scala', 'php',
  'pl', 'lua', 'r', 'sql', 'graphql', 'gql', 'proto', 'gradle', 'groovy', 'dart', 'ex', 'exs',
  'erl', 'clj', 'hs', 'elm', 'vue', 'svelte', 'astro', 'html', 'htm', 'css', 'scss', 'sass', 'less',
])
const TEXT_FILENAMES = new Set([
  'dockerfile', 'makefile', 'readme', 'license', 'licence', 'changelog', 'authors', 'notice',
  'gitignore', 'gitattributes', 'editorconfig', 'npmrc', 'nvmrc', 'prettierrc', 'eslintrc',
])

export const previewKindForFilename = (filename: string): PreviewKind => {
  const base = filename.toLowerCase().replace(/^\./, '')
  if (TEXT_FILENAMES.has(base)) return 'text'
  const ext = fileExtension(filename)
  if (!ext) return null
  if (IMAGE_EXT.has(ext)) return 'image'
  if (ext === 'pdf') return 'pdf'
  if (VIDEO_EXT.has(ext)) return 'video'
  if (AUDIO_EXT.has(ext)) return 'audio'
  if (TEXT_EXT.has(ext)) return 'text'
  return null
}

export type FileFamily =
  | 'folder'
  | 'document'
  | 'wireframe'
  | 'spreadsheet'
  | 'pdf'
  | 'word'
  | 'excel'
  | 'powerpoint'
  | 'image'
  | 'audio'
  | 'video'
  | 'archive'
  | 'code'
  | 'text'
  | 'mail'
  | 'book'
  | 'unknown'

const EXTENSION_FAMILIES: Record<string, FileFamily> = {
  pdf: 'pdf',
  doc: 'word', docx: 'word', rtf: 'text', pages: 'word', odt: 'word',
  xls: 'excel', xlsx: 'excel', ods: 'excel', csv: 'excel', tsv: 'excel', numbers: 'excel',
  ppt: 'powerpoint', pptx: 'powerpoint', key: 'powerpoint', keynote: 'powerpoint', odp: 'powerpoint',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image',
  heic: 'image', avif: 'image', bmp: 'image', tiff: 'image', tif: 'image', ico: 'image',
  mp3: 'audio', wav: 'audio', m4a: 'audio', flac: 'audio', ogg: 'audio', aac: 'audio', opus: 'audio',
  mp4: 'video', mov: 'video', webm: 'video', mkv: 'video', avi: 'video', m4v: 'video',
  zip: 'archive', gz: 'archive', tar: 'archive', rar: 'archive', '7z': 'archive',
  json: 'code', xml: 'code', yml: 'code', yaml: 'code', ts: 'code', js: 'code', tsx: 'code',
  jsx: 'code', py: 'code', go: 'code', rs: 'code', sh: 'code', html: 'code', css: 'code',
  sql: 'code', toml: 'code', ini: 'code', env: 'code', ipynb: 'code',
  txt: 'text', log: 'text',
  eml: 'mail', msg: 'mail',
  epub: 'book',
}

export const familyForFilename = (filename: string): FileFamily => {
  if (isMarkdownFilename(filename)) return 'document'
  const ext = fileExtension(filename)
  if (!ext) {
    return TEXT_FILENAMES.has(filename.toLowerCase().replace(/^\./, '')) ? 'text' : 'unknown'
  }
  return EXTENSION_FAMILIES[ext] ?? 'unknown'
}

export const familyLabel: Record<FileFamily, string> = {
  folder: 'Folder',
  document: 'Document',
  wireframe: 'Wireframe',
  spreadsheet: 'Spreadsheet',
  pdf: 'PDF document',
  word: 'Word document',
  excel: 'Spreadsheet file',
  powerpoint: 'Presentation',
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
  archive: 'Archive',
  code: 'Code',
  text: 'Text',
  mail: 'Email',
  book: 'Book',
  unknown: 'File',
}

export const familyTone: Record<FileFamily, string> = {
  folder: '--accent',
  document: '--accent',
  wireframe: '--accent',
  spreadsheet: '--success',
  pdf: '--danger',
  word: '--info',
  excel: '--success',
  powerpoint: '--warning',
  image: '--thinking',
  audio: '--executing',
  video: '--executing',
  archive: '--tx3',
  code: '--tx2',
  text: '--tx2',
  mail: '--info',
  book: '--warning',
  unknown: '--tx3',
}

const FAMILY_ICONS: Record<FileFamily, IconName> = {
  folder: 'folder',
  document: 'fileText',
  wireframe: 'fileCode',
  spreadsheet: 'spreadsheet',
  pdf: 'fileText',
  word: 'fileText',
  excel: 'fileSpreadsheet',
  powerpoint: 'fileText',
  image: 'fileImage',
  audio: 'fileAudio',
  video: 'fileVideo',
  archive: 'fileArchive',
  code: 'fileCode',
  text: 'fileText',
  mail: 'mail',
  book: 'book',
  unknown: 'file',
}

export const iconForFamily = (family: FileFamily): IconName => FAMILY_ICONS[family]

export const iconForFilename = (filename: string): IconName => FAMILY_ICONS[familyForFilename(filename)]

export const iconForMime = (mime: string): IconName => {
  if (mime.startsWith('image/')) return 'fileImage'
  if (mime.startsWith('audio/')) return 'fileAudio'
  if (mime.startsWith('video/')) return 'fileVideo'
  if (mime === 'application/pdf') return 'fileText'
  if (mime === 'text/csv' || mime.includes('spreadsheet') || mime.includes('excel')) return 'fileSpreadsheet'
  if (mime.includes('word') || mime.includes('document') || mime.includes('presentation') || mime.includes('powerpoint')) {
    return 'fileText'
  }
  if (mime.includes('zip') || mime.includes('compressed')) return 'fileArchive'
  if (mime.startsWith('text/')) return 'fileText'
  return 'file'
}
