import AdmZip from 'adm-zip'
import { inflateRawSync } from 'node:zlib'
import { CustomThemeManifestSchema, type CustomThemeManifest } from '@nessie/schemas'

export const THEME_ZIP_MAX_BYTES = 128 * 1024
export const THEME_MANIFEST_MAX_BYTES = 32 * 1024
export class ThemeArchiveError extends Error {}

/** Read only the manifest; never extract user-controlled paths or persist archive bytes. */
export const readThemeArchive = (buffer: Buffer): CustomThemeManifest => {
  try {
    if (buffer.length > THEME_ZIP_MAX_BYTES) throw new ThemeArchiveError('The ZIP must be smaller than 128 KiB.')
    const entries = new AdmZip(buffer).getEntries()
    if (entries.length !== 1 || entries[0]?.entryName !== 'theme.json' || entries[0].isDirectory) {
      throw new ThemeArchiveError('The ZIP must contain only theme.json at its root.')
    }
    const entry = entries[0]
    if ((entry.header.flags & 1) !== 0) throw new ThemeArchiveError('Encrypted ZIP files are not supported.')
    if (entry.header.size > THEME_MANIFEST_MAX_BYTES) throw new ThemeArchiveError('theme.json must be smaller than 32 KiB.')
    const compressed = entry.getCompressedData()
    const bytes = entry.header.method === 0 ? compressed
      : entry.header.method === 8 ? inflateRawSync(compressed, { maxOutputLength: THEME_MANIFEST_MAX_BYTES })
        : null
    if (!bytes) throw new ThemeArchiveError('Use a ZIP with stored or deflated compression.')
    if (bytes.length > THEME_MANIFEST_MAX_BYTES || bytes.length !== entry.header.size) {
      throw new ThemeArchiveError('theme.json has an invalid size.')
    }
    // The bounded inflate above proves this second CRC-checked read cannot expand without limit.
    if (!entry.getData().equals(bytes)) throw new ThemeArchiveError('The ZIP is damaged.')
    let json: unknown
    try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
    catch { throw new ThemeArchiveError('theme.json must contain valid UTF-8 JSON.') }
    const parsed = CustomThemeManifestSchema.safeParse(json)
    if (!parsed.success) {
      throw new ThemeArchiveError(parsed.error.issues.map((issue) => `${issue.path.join('.') || 'theme.json'}: ${issue.message}`).join('\n'))
    }
    return parsed.data
  } catch (error) {
    if (error instanceof ThemeArchiveError) throw error
    throw new ThemeArchiveError('Choose a valid ZIP containing theme.json.')
  }
}
