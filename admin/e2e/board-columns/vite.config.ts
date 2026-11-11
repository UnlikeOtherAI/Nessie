import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { mergeConfig, type ConfigEnv } from 'vite'
import config from '../../vite.config'

// Scan the actual app entry, rather than every unrelated HTML fixture. The
// dependency root also lets a base-revision worktree share installed packages.
export default (env: ConfigEnv) => mergeConfig(config(env), {
  optimizeDeps: { entries: ['index.html'] },
  server: { fs: { allow: [
    resolve(import.meta.dirname, '../../..'),
    resolve(realpathSync(resolve(import.meta.dirname, '../../../node_modules')), '..'),
  ] } },
})
