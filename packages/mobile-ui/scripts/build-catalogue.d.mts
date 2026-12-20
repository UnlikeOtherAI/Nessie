import type { ScannedCatalogue } from './catalogue-scan.mjs'

export function validateCatalogue(
  scanned: ScannedCatalogue,
  docsDir: string,
  options?: { requireComplete?: boolean },
): string[]
export function runCli(argv?: string[]): void
