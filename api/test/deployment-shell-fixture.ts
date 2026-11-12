import { readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/** Exercise the production lock/writer in the fixture, never the host lock. */
export function copyDeploymentShell(source: string, directory: string): string {
  const lock = join(directory, 'deployment.lock').replaceAll('\\', '/')
  for (const name of [basename(source), 'deployment-env.sh', 'deployment-lock.sh']) {
    const contents = readFileSync(join(dirname(source), name), 'utf8')
      .replaceAll('/var/lock/nessie-redeploy.lock', lock)
    writeFileSync(join(directory, name), contents)
  }
  return join(directory, basename(source))
}
