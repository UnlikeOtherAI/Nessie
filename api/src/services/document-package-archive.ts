import AdmZip from 'adm-zip'
import { z } from 'zod'
import { DOCUMENT_PACKAGE_LIMITS, DocumentPackageSchema, PackagePathSchema,
  type DocumentPackage } from '@nessie/schemas'
import { readZipEntry } from '../lib/bounded-zip-entry.js'

// The logical limit counts UTF-16 characters; reserve room for UTF-8 expansion
// and ZIP metadata so every valid exported package can be imported again.
export const PACKAGE_ZIP_MAX_BYTES = 8 * 1024 * 1024
const ManifestSchema = z.object({ formatVersion: z.literal(1), type: z.literal('wireframe'),
  settings: z.object({ mode: z.enum(['card', 'line']) }).strict() }).strict()
const decoder = new TextDecoder('utf-8', { fatal: true })

export const exportDocumentPackage = (input: DocumentPackage): Buffer => {
  const { files, ...manifest } = DocumentPackageSchema.parse(input)
  const archive = new AdmZip()
  archive.addFile('package.json', Buffer.from(JSON.stringify(manifest, null, 2)))
  for (const [path, content] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    archive.addFile(path, Buffer.from(content))
  }
  return archive.toBuffer()
}

/** Unpack into bounded logical text files; never write archive paths to disk. */
export const importDocumentPackage = (bytes: Buffer): DocumentPackage => {
  if (bytes.length > PACKAGE_ZIP_MAX_BYTES) throw new Error('The package ZIP exceeds 8 MiB')
  const entries = new AdmZip(bytes).getEntries()
  if (entries.length > DOCUMENT_PACKAGE_LIMITS.files * 2 + 1) throw new Error('Too many package entries')
  const paths = new Set<string>()
  const files: Record<string, string> = Object.create(null) as Record<string, string>
  let manifest: z.infer<typeof ManifestSchema> | null = null
  let totalBytes = 0
  for (const entry of entries) {
    const path = entry.entryName
    PackagePathSchema.parse(entry.isDirectory ? path.replace(/\/$/u, '') : path)
    if (paths.has(path)) throw new Error('Duplicate package path')
    paths.add(path)
    const unixType = (entry.attr >>> 16) & 0xf000
    if (unixType !== 0 && unixType !== 0x8000 && unixType !== 0x4000) {
      throw new Error('Package links and special files are not supported')
    }
    if (entry.isDirectory) continue
    if (path !== 'package.json' && (!path.startsWith('content/') || !/\.ya?ml$/u.test(path))) {
      throw new Error('A wireframe ZIP contains package.json and YAML files inside content/')
    }
    totalBytes += entry.header.size
    if (totalBytes > PACKAGE_ZIP_MAX_BYTES) throw new Error('Expanded package exceeds 8 MiB')
    const content = decoder.decode(readZipEntry(entry,
      path === 'package.json' ? 4096 : DOCUMENT_PACKAGE_LIMITS.fileChars * 4))
    if (path === 'package.json') manifest = ManifestSchema.parse(JSON.parse(content) as unknown)
    else files[path] = content
  }
  if (!manifest) throw new Error('The package ZIP needs package.json')
  return DocumentPackageSchema.parse({ ...manifest, files })
}
