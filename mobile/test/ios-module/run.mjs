// Compiles every Swift file of the app's own modules for the iOS simulator against the real NessieUI
// and NessieFamilyUI, without prebuilding the app. It compiles rather than type-checks: a missing
// `return` or a path through an initialiser that sets nothing is only found after type-checking.
// ExpoModulesCore, WebRTC and the A2UI card are stand-ins; linking, resources and those three still
// need the app build.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import widget from '../../modules/nessie-live-progress/widget-ios/sources.js'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const repoRoot = here('../../../')
const modules = here('../../modules/')
const swiftIn = dir => readdirSync(dir, { recursive: true })
  .filter(name => name.endsWith('.swift'))
  .map(name => join(dir, name))
  .sort()

const CACHE_VERSION = 'v1'
const MODULE_ARTIFACTS = ['.swiftmodule', '.swiftdoc', '.abi.json', '.swiftsourceinfo']

const workDir = mkdtempSync(join(tmpdir(), 'ios-module-'))
const cacheRoot = process.env.IOS_MODULE_CACHE_DIR ? resolve(process.env.IOS_MODULE_CACHE_DIR) : null
const moduleDir = cacheRoot ? join(cacheRoot, 'modules') : workDir
const stampDir = cacheRoot ? join(cacheRoot, 'stamps') : null
const clangCacheDir = cacheRoot ? join(cacheRoot, 'clang-module-cache') : null

if (cacheRoot) {
  // Clang's modules name the folder they were compiled in and are refused in any other. A fleet worker gives a kept
  // cache to a job in another folder, so a cache that moved starts again.
  const placeFile = join(cacheRoot, 'place')
  if (!existsSync(placeFile) || readFileSync(placeFile, 'utf8') !== cacheRoot) {
    // macOS may still be writing in there, for its index for one.
    for (const dir of [moduleDir, stampDir, clangCacheDir]) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    }
    mkdirSync(cacheRoot, { recursive: true })
    writeFileSync(placeFile, cacheRoot)
  }
  mkdirSync(moduleDir, { recursive: true })
  mkdirSync(stampDir, { recursive: true })
  mkdirSync(clangCacheDir, { recursive: true })
}

const removeModuleArtifacts = name => {
  for (const ext of MODULE_ARTIFACTS) rmSync(join(moduleDir, name + ext), { force: true })
  if (stampDir) rmSync(join(stampDir, name + '.sha256'), { force: true })
}

try {
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const swiftVersion = execFileSync('xcrun', ['swiftc', '--version'], { encoding: 'utf8' }).trim()
  const emittedHashes = new Map()

  const fingerprint = (name, files, extra) => {
    const hash = createHash('sha256')
    hash.update(CACHE_VERSION).update('\0')
    hash.update(swiftVersion).update('\0')
    hash.update(sdk).update('\0')
    hash.update(name).update('\0')
    hash.update(JSON.stringify(extra)).update('\0')
    for (const [dep, depHash] of [...emittedHashes.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      hash.update(dep).update('=').update(depHash).update('\0')
    }
    for (const file of [...files].sort()) {
      hash.update(relative(repoRoot, file)).update('\0')
      hash.update(readFileSync(file)).update('\0')
    }
    return hash.digest('hex')
  }

  // The objects land in the temporary folder and go with it; modules & Clang cache persist when configured.
  const swiftc = args => execFileSync('xcrun', [
    'swiftc', '-swift-version', '5', '-c', '-Onone', '-j2',
    '-sdk', sdk, '-target', 'arm64-apple-ios17.0-simulator', '-I', moduleDir,
    ...(clangCacheDir ? ['-module-cache-path', clangCacheDir] : []),
    ...args,
  ], { stdio: 'inherit', cwd: workDir })

  const emit = (name, files) => {
    const hash = fingerprint(name, files, ['emit'])
    const modPath = join(moduleDir, name + '.swiftmodule')
    const stampPath = stampDir ? join(stampDir, name + '.sha256') : null
    if (stampPath && existsSync(modPath) && existsSync(stampPath) && readFileSync(stampPath, 'utf8').trim() === hash) {
      console.log(`iOS module cache hit: ${name}`)
      emittedHashes.set(name, hash)
      return
    }
    removeModuleArtifacts(name)
    swiftc(['-emit-module', '-parse-as-library', '-module-name', name, '-emit-module-path', modPath, ...files])
    if (stampPath) writeFileSync(stampPath, hash + '\n')
    emittedHashes.set(name, hash)
  }

  const compileOnly = (name, extraArgs, files, check) => {
    const hash = fingerprint(name, files, extraArgs)
    const stampPath = stampDir ? join(stampDir, name + '.sha256') : null
    if (stampPath && existsSync(stampPath) && readFileSync(stampPath, 'utf8').trim() === hash) {
      console.log(`iOS module cache hit: ${name}`)
      return
    }
    if (stampPath) rmSync(stampPath, { force: true })
    swiftc([...extraArgs, ...files])
    check?.(files)
    if (stampPath) writeFileSync(stampPath, hash + '\n')
  }

  // Xcode reads the App Intents of a program from its source after compiling it, and stops the build at Swift the
  // compiler takes, such as `let name, team: String` in an entity. Without its answer iOS offers nothing to choose.
  const INTENT_VALUES = 'widget.swiftconstvalues'
  const toolchain = join(execFileSync('xcrun', ['-f', 'swiftc'], { encoding: 'utf8' }).trim(), '../../..')
  const xcode = execFileSync('xcodebuild', ['-version'], { encoding: 'utf8' }).trim().split(/\s+/).at(-1)
  const extractIntents = files => {
    writeFileSync(join(workDir, 'intent-sources.txt'), files.join('\n') + '\n')
    writeFileSync(join(workDir, 'intent-values.txt'), join(workDir, INTENT_VALUES) + '\n')
    execFileSync('xcrun', ['appintentsmetadataprocessor', '--toolchain-dir', toolchain, '--sdk-root', sdk,
      '--xcode-version', xcode, '--module-name', 'NessieLiveProgressWidget', '--platform-family', 'iOS',
      '--deployment-target', '17.0', '--target-triple', 'arm64-apple-ios17.0-simulator',
      '--bundle-identifier', 'works.nessie.check', '--output', 'intents', '--force',
      '--source-file-list', 'intent-sources.txt', '--swift-const-vals-list', 'intent-values.txt',
    ], { stdio: 'inherit', cwd: workDir })
    // It reports what it could not read and still exits with 0.
    const actions = join(workDir, 'intents/Metadata.appintents/extract.actionsdata')
    if (!existsSync(actions) || !readFileSync(actions, 'utf8').includes('ChooseHomeWidget')) {
      throw new Error('Xcode could not read the App Intents of the widget extension; the app would not build.')
    }
    // Built with Xcode 27, a widget gets the default whatever entity its owner chose (Apple's FB23176939).
    if (Object.keys(JSON.parse(readFileSync(actions, 'utf8')).entities ?? {}).length) {
      throw new Error('A widget setting cannot be an AppEntity: iOS ignores what the person chooses.')
    }
  }

  emit('NessieUI', swiftIn(here('../../../packages/mobile-ui/ios/Sources/NessieUI/')))
  emit('NessieFamilyUI', swiftIn(here('../../../packages/family-ui/ios/Sources/NessieFamilyUI/')))
  emit('ExpoModulesCore', [here('ExpoStandIn.swift')])
  emit('WebRTC', [here('WebRtcStandIn.swift')])
  emit('NessieVoiceCall', swiftIn(join(modules, 'nessie-voice-call/ios/')))
  const session = join(modules, 'nessie-session/ios/')
  if (existsSync(session)) emit('NessieSession', swiftIn(session))
  else removeModuleArtifacts('NessieSession')

  // Live progress is two programs: the module inside the app, and the widget extension beside it.
  const live = join(modules, 'nessie-live-progress')
  emit('NessieLiveProgress', swiftIn(join(live, 'ios')))
  compileOnly(
    'NessieLiveProgressWidget',
    ['-parse-as-library', '-application-extension', '-module-name', 'NessieLiveProgressWidget',
      '-D', 'NESSIE_WIDGET_EXTENSION', '-wmo', '-emit-const-values-path', INTENT_VALUES,
      '-Xfrontend', '-const-gather-protocols-file', '-Xfrontend', here('intent-protocols.json')],
    widget.map(file => resolve(live, file)),
    extractIntents,
  )

  const chat = swiftIn(join(modules, 'nessie-chat/ios/')).filter(file => !file.endsWith('/BasicChatSurface.swift'))
  // Two small batches at a time keep this under 4 GB, so a Mac somebody works on can run it. Every batch
  // reports, so one run names all errors.
  compileOnly(
    'NessieChat',
    ['-parse-as-library', '-module-name', 'NessieChat', '-enable-batch-mode',
      '-driver-batch-size-limit', '40', '-continue-building-after-errors'],
    [...chat, here('AgentSurfaceStandIn.swift')],
  )
  console.log(`iOS modules: ${chat.length} files of the chat module compile`)
} finally {
  rmSync(workDir, { recursive: true, force: true })
}
