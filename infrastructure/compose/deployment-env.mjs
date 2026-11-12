import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Node installers use the same host lock and writer as shell preflights.
// The shell verifies fd 9 against the real lock inode before trusting it.
export function replaceDeploymentEnv(path, entries) {
  const names = Object.keys(entries)
  for (const [name, value] of Object.entries(entries)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(name) || /[\r\n\0]/.test(value)) {
      throw new Error('Invalid deployment environment entry')
    }
  }
  const input = Object.entries(entries).filter(([, value]) => value)
    .map(([name, value]) => `${name}=${value}\n`).join('')
  const stdio = ['pipe', 'inherit', 'inherit']
  if (process.env._NESSIE_DEPLOY_LOCK_INHERITED === '1') {
    while (stdio.length < 9) stdio.push('ignore')
    stdio.push(9)
  }
  const result = spawnSync('bash', [fileURLToPath(new URL('./deployment-env.sh', import.meta.url)), path, ...names], {
    input, stdio, windowsHide: true,
  })
  if (result.error || result.status !== 0) throw new Error('Deployment environment update failed')
}
