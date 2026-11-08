import { spawnSync } from 'node:child_process'

// EAS invokes this before Prebuild/Pods. Android continues using local Gradle.
if (process.env.EAS_BUILD_PLATFORM === 'ios') {
  const run = (command, args, options = {}) => spawnSync(command, args, {
    encoding: 'utf8', windowsHide: true, ...options,
  })
  for (const [command, formula] of [['cmake', 'cmake'], ['ninja', 'ninja']]) {
    if (run(command, ['--version']).status === 0) continue
    const installed = run('brew', ['install', formula], { stdio: 'inherit' })
    if (installed.status !== 0 || run(command, ['--version']).status !== 0) {
      throw new Error('The iOS Kelpie source Pod requires ' + command)
    }
  }
  const sdk = run('xcrun', ['--sdk', 'iphoneos', '--show-sdk-version'])
  if (sdk.status !== 0 || Number.parseInt(sdk.stdout, 10) < 27) {
    throw new Error('Use the pinned Xcode 27 EAS image for Nessie scene support')
  }
}
