import { existsSync, readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  initNodeErrorReporting,
  resolveNodeSentryDsn,
} from '@nessie/error-reporting/node'

/** Load deployment defaults while preserving process environment overrides. */
const loadRootEnvFile = (envFile: string): void => {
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

export const initApiErrorReporting = (envFile = resolve(import.meta.dirname, '../../.env')): void => {
  loadRootEnvFile(envFile)
  initNodeErrorReporting({
    dsn: resolveNodeSentryDsn(process.env, 'NESSIE_API_SENTRY_DSN', 'NESSIE_SERVER_SENTRY_DSN'),
    component: 'api',
    surface: 'api',
    release: process.env['SENTRY_RELEASE'] || process.env['NESSIE_SOURCE_REVISION'],
    environment: process.env['SENTRY_ENVIRONMENT'] ?? process.env['NODE_ENV'],
  })
}

const entrypoint = new URL(`./index${extname(fileURLToPath(import.meta.url))}`, import.meta.url)
export const isApiEntrypoint = !!process.argv[1] && pathToFileURL(process.argv[1]).href === entrypoint.href
