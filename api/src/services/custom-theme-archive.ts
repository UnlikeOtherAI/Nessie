import AdmZip from 'adm-zip'
import { createBoundedAdmZipDecoder } from '../lib/archive-zip.js'
import { readZipEntry as readEntry, ZipEntryError } from '../lib/bounded-zip-entry.js'
import {
  CustomThemeManifestSchema, CUSTOM_THEME_LOGO_MAX_BYTES, type CustomThemeUpload,
} from '@nessie/schemas'
import { readThemeLogo, ThemeLogoError } from './custom-theme-logo.js'

export const THEME_ZIP_MAX_BYTES = 128 * 1024
export const THEME_MANIFEST_MAX_BYTES = 32 * 1024
export class ThemeArchiveError extends Error {}

/** Never extract user-controlled paths or persist archive bytes; only canonical theme content survives. */
export const readThemeArchive = (buffer: Buffer): CustomThemeUpload => {
  try {
    if (buffer.length > THEME_ZIP_MAX_BYTES) throw new ThemeArchiveError('The ZIP must be smaller than 128 KiB.')
    const zip = new AdmZip(buffer, {
      noSort: true,
      decoder: createBoundedAdmZipDecoder({ maxEntries: 16, maxNameBytes: 128, maxDepth: 2 }),
    })
    const entries = zip.getEntries()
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
    if (error instanceof ZipEntryError) throw new ThemeArchiveError(error.message)
    if (error instanceof ThemeArchiveError) throw error
    if (error instanceof ThemeLogoError) throw new ThemeArchiveError(error.message)
    throw new ThemeArchiveError('Choose a valid ZIP containing theme.json.')
  }
}
