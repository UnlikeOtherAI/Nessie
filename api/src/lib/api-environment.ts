import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Fold the repo-root `.env` into `process.env` before any config is parsed.
 *
 * This used to run at module scope, which made importing this file — for
 * `createCorsOriginChecker`, or for a test that wanted `buildApp` — read the
 * filesystem and mutate the environment (2026-09-05 review, FO3-5). It now
 * runs only on the paths that are about to construct a server context. Keys
 * already present in the environment always win, so calling it twice is a
 * no-op.
 */
export const loadRootEnvFile = (): void => {
  const envFile = resolve(import.meta.dirname, '../../../.env')
  if (!existsSync(envFile)) return
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 1) continue
    const key = trimmed.slice(0, eq).trim()
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '')
    if (!(key in process.env)) process.env[key] = val
  }
}

