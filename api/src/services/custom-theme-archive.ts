import AdmZip from 'adm-zip'
import { inflateRawSync } from 'node:zlib'
import {
  CustomThemeManifestSchema, CUSTOM_THEME_LOGO_MAX_BYTES, type CustomThemeUpload,
} from '@nessie/schemas'
import { readThemeLogo, ThemeLogoError } from './custom-theme-logo.js'

export const THEME_ZIP_MAX_BYTES = 128 * 1024
export const THEME_MANIFEST_MAX_BYTES = 32 * 1024
export class ThemeArchiveError extends Error {}

const readEntry = (entry: AdmZip.IZipEntry, limit: number): Buffer => {
  if ((entry.header.flags & 1) !== 0) throw new ThemeArchiveError('Encrypted ZIP files are not supported.')
  if (entry.header.size > limit) throw new ThemeArchiveError(`${entry.entryName} must be at most ${limit / 1024} KiB.`)
  const compressed = entry.getCompressedData()
  const bytes = entry.header.method === 0 ? compressed
    : entry.header.method === 8 ? inflateRawSync(compressed, { maxOutputLength: limit }) : null
  if (!bytes) throw new ThemeArchiveError('Use a ZIP with stored or deflated compression.')
  if (bytes.length > limit || bytes.length !== entry.header.size) throw new ThemeArchiveError('The ZIP has an invalid size.')
  // The bounded inflate proves this CRC-checked read cannot expand without limit.
  if (!entry.getData().equals(bytes)) throw new ThemeArchiveError('The ZIP is damaged.')
  return bytes
}

/** Never extract user-controlled paths or persist archive bytes; only canonical theme content survives. */
export const readThemeArchive = (buffer: Buffer): CustomThemeUpload => {
  try {
    if (buffer.length > THEME_ZIP_MAX_BYTES) throw new ThemeArchiveError('The ZIP must be smaller than 128 KiB.')
    const entries = new AdmZip(buffer).getEntries()
    const names = entries.map((entry) => entry.entryName)
    if (!names.includes('theme.json') || new Set(names).size !== names.length || entries.length > 3
      || entries.some((entry) => entry.isDirectory || !['theme.json', 'organization.png', 'team.png'].includes(entry.entryName))) {
      throw new ThemeArchiveError('The ZIP must contain root theme.json and only its referenced organization.png or team.png.')
    }
    const bytes = readEntry(entries.find((entry) => entry.entryName === 'theme.json')!, THEME_MANIFEST_MAX_BYTES)
    let json: unknown
    try { json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
    catch { throw new ThemeArchiveError('theme.json must contain valid UTF-8 JSON.') }
    const parsed = CustomThemeManifestSchema.safeParse(json)
    if (!parsed.success) {
      throw new ThemeArchiveError(parsed.error.issues.map((issue) => `${issue.path.join('.') || 'theme.json'}: ${issue.message}`).join('\n'))
    }
    const logos: NonNullable<CustomThemeUpload['logos']> = {}
    for (const kind of ['organization', 'team'] as const) {
      const filename = `${kind}.png`, entry = entries.find((candidate) => candidate.entryName === filename)
      if (Boolean(parsed.data.logos?.[kind]) !== Boolean(entry)) {
        throw new ThemeArchiveError(`Reference ${filename} in theme.json and include that file in the ZIP.`)
      }
      if (entry) logos[kind] = readThemeLogo(readEntry(entry, CUSTOM_THEME_LOGO_MAX_BYTES))
    }
    return { manifest: parsed.data, ...(Object.keys(logos).length ? { logos } : {}) }
  } catch (error) {
    if (error instanceof ThemeArchiveError) throw error
    if (error instanceof ThemeLogoError) throw new ThemeArchiveError(error.message)
    throw new ThemeArchiveError('Choose a valid ZIP containing theme.json.')
  }
}
