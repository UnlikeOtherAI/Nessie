import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// EAS invokes this before Prebuild/Pods. Android continues using local Gradle.
if (process.env.EAS_BUILD_PLATFORM === 'ios') {
  const run = (command, args, options = {}) => spawnSync(command, args, {
    encoding: 'utf8', windowsHide: true, ...options,
  })
  for (const [command, formula] of [['cmake', 'cmake'], ['ninja', 'ninja'], ['swiftlint', 'swiftlint']]) {
    if (run(command, ['--version']).status === 0) continue
    const installed = run('brew', ['install', formula], { stdio: 'inherit' })
    if (installed.status !== 0 || run(command, ['--version']).status !== 0) {
      throw new Error('The iOS Kelpie source Pod requires ' + command)
    }
  }
  const lint = run('swiftlint', ['lint', '--strict', '--quiet', '--config',
    fileURLToPath(new URL('../../native/kelpie/.swiftlint.yml', import.meta.url))], { stdio: 'inherit' })
  if (lint.status !== 0) throw new Error('Nessie Kelpie Swift lint failed')
  const sdk = run('xcrun', ['--sdk', 'iphoneos', '--show-sdk-version'])
  const [major, minor = 0] = (sdk.stdout ?? '').trim().split('.').map(Number)
  if (sdk.status !== 0 || !(major > 27 || (major === 27 && minor >= 1))) {
    throw new Error('Use an iOS 27.1 or later SDK for Nessie scene and iPhone Duo support')
  }
}
