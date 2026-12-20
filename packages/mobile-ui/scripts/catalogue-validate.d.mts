import type { ScannedCatalogue } from './catalogue-scan.mjs'

export function fileSha256(absPath: string): string
export function listFilesRecursive(dir: string, rel?: string): string[]
export function validateCatalogue(
  scanned: ScannedCatalogue,
  docsDir: string,
  options?: { requireComplete?: boolean },
): string[]
