// Explicit package selectors keep Turbo configuration files out of change
// detection. Turbo still owns dependency expansion and task prerequisites.
import { posix } from 'node:path'
import { readFileSync } from 'node:fs'

const rendererSources = new Set(JSON.parse(readFileSync(
  new URL('../mobile/modules/nessie-chat/renderers/inputs.generated.json', import.meta.url), 'utf8',
)))

export const isClientsRendererInput = file => rendererSources.has(file)
  || /^packages\/newsletter-designs\/src\/catalogue\/[^/]+\.ts$/.test(file)
  || /^admin\/src\/i18n\/locales\/(?:cs|de|en-GB|en-US|es|fr|it)\/(?:common|commsNewsletter)\.json$/.test(file)

export const packageScopeForFiles = (files, readFile) => {
  // Every ordinary test task declares api/prisma/** as an input, including
  // packages that do not depend on @nessie/api. Preserve that shared input
  // when bypassing Turbo's SCM selection for a mixed configuration/source diff.
  if (files.some(file => file.startsWith('api/prisma/'))) return '--filter=*'
  const workspace = readFile('pnpm-workspace.yaml') ?? ''
  const section = /^packages:\s*\n((?:[ \t]+[^\n]*(?:\n|$))*)/m.exec(workspace)?.[1] ?? ''
  const patterns = [...section.matchAll(/^\s*-\s*["']?([^\s"']+)["']?\s*$/gm)].map(match => match[1])
  if (!patterns.length) throw new Error('Cannot resolve workspace package paths')
  const ownsPackage = directory => patterns.some(pattern => !pattern.startsWith('!')
    && posix.matchesGlob(directory, pattern)) && !patterns.some(pattern => pattern.startsWith('!')
    && posix.matchesGlob(directory, pattern.slice(1)))
  const packages = new Set()
  if (files.some(isClientsRendererInput)) packages.add('@nessie/mobile')
  // The WebView and phone app share this native-owned wire contract and its cancellation helper.
  if (files.some(file => ['native/dictation/contract.ts', 'native/dictation/transcription.ts'].includes(file))) {
    packages.add('@nessie/admin')
    packages.add('@nessie/mobile')
  }
  // Mobile also imports the model manifest and both shared native UI catalogues.
  if (files.some(file => ['native/dictation/catalog.json', 'native/dictation/ui/strings.json',
    'native/dictation/ui/mobile-strings.json'].includes(file))) packages.add('@nessie/mobile')
  // The account-free entry imports these files from the Nessie mobile package.
  // Keep its selection aligned with the external typecheck inputs in turbo.json.
  if (ownsPackage('native/dictation-mobile') && files.some(file => file.startsWith('native/dictation/')
    || file.startsWith('mobile/modules/nessie-dictation/') || file.startsWith('mobile/modules/nessie-phone-keyboard/')
    || file.startsWith('mobile/src/i18n/locales/')
    || ['mobile/metro-dictation.js', 'mobile/dictation-entry.tsx', 'mobile/src/components/NativeDictation.tsx',
      'mobile/src/lib/local-dictation.ts', 'mobile/src/lib/dictation-catalogue.ts', 'mobile/src/lib/dictation-download.ts',
      'mobile/src/lib/dictation-download-store.ts', 'mobile/src/lib/dictation-capture.ts', 'mobile/src/i18n/native.tsx',
      'mobile/plugins/with-ios-pod-deployment-target.js', 'mobile/plugins/ios-deployment-target.js',
      'mobile/plugins/with-dictation-keyboard.js', 'mobile/plugins/with-android-gradle-version.js',
      'mobile/plugins/with-android-release-signing.js', 'mobile/plugins/with-computer-keyboard.js',
      'mobile/src/components/DictationSurface.tsx', 'mobile/src/components/KeyboardSessionControl.tsx',
      'mobile/src/components/PhoneKeyboard.tsx', 'mobile/src/components/phone-keyboard-strings.json',
      'mobile/src/components/PhoneKeyboardBluetooth.tsx', 'mobile/src/components/PhoneKeyboardLan.tsx',
      'mobile/src/components/ComputerPairing.tsx', 'mobile/src/components/phone-keyboard-transport.ts',
      'mobile/src/lib/computer-link.ts'].includes(file))) {
    packages.add('@nessie/dictation-mobile')
  }
  for (const file of files) {
    let directory = posix.dirname(file)
    while (directory !== '.') {
      const source = ownsPackage(directory) ? readFile(`${directory}/package.json`) : null
      if (source !== null) {
        const { name } = JSON.parse(source)
        if (typeof name !== 'string' || !/^[@a-zA-Z0-9/._-]+$/.test(name)) {
          throw new Error(`Invalid workspace package name in ${directory}/package.json`)
        }
        packages.add(name)
        break
      }
      directory = posix.dirname(directory)
    }
  }
  return packages.size
    ? [...packages].sort().map(name => `--filter=...${name}`).join(' ')
    : '--filter=!*'
}
