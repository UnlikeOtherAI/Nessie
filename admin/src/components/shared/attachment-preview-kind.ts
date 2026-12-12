import type { AttachmentRecord } from '../../lib/uploads'

type FileType = Pick<AttachmentRecord, 'filename' | 'mime'>
export type AttachmentPreviewKind = 'image' | 'pdf' | 'text' | 'audio' | 'video' | 'unsupported'

const TEXT_APPLICATION_TYPES = new Set([
  'application/json', 'application/ld+json', 'application/xml', 'application/javascript',
  'application/ecmascript', 'application/x-javascript', 'application/x-sh',
  'application/x-shellscript', 'application/sql', 'application/yaml', 'application/x-yaml',
  'application/toml', 'application/x-httpd-php',
])
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'log', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'xml',
  'html', 'htm', 'css', 'scss', 'sass', 'less', 'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx',
  'py', 'rb', 'sh', 'bash', 'zsh', 'ps1', 'sql', 'go', 'rs', 'java', 'kt', 'swift',
  'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'vue', 'svelte', 'ini', 'conf', 'r', 'ipynb',
])

/** Classification only: text is always drawn as escaped text, never executable HTML. */
export const attachmentPreviewKind = ({ filename, mime }: FileType): AttachmentPreviewKind => {
  const type = mime.split(';')[0]!.trim().toLowerCase()
  if (type === 'application/pdf') return 'pdf'
  if (type.startsWith('image/') && type !== 'image/svg+xml') return 'image'
  if (type.startsWith('audio/')) return 'audio'
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('text/') || TEXT_APPLICATION_TYPES.has(type) || type.endsWith('+json')
    || type.endsWith('+xml') || type === 'image/svg+xml') return 'text'
  // Generic upload types commonly carry code. A specific binary MIME wins over its name.
  if ((!type || type === 'application/octet-stream')
    && TEXT_EXTENSIONS.has(filename.split('.').at(-1)?.toLowerCase() ?? '')) return 'text'
  return 'unsupported'
}
