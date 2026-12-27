// Run in a clean Builderella capture of the pinned app and Kelpie SDK. The
// emulator variant uses local debug signing, bundled JS, and the loopback Admin fixture.
// NESSIE_APP_VARIANT=family builds Nessie Family instead, signing in to the example
// family server (docs/testing/focused-gates/family-native.md).
import { execSync } from 'node:child_process'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

const variant = createRequire(import.meta.url)('../../variants').resolveAppVariant()
const fixture = variant ? 'http://127.0.0.1:6533' : 'http://127.0.0.1:6517'

const win = process.platform === 'win32'
// The emulator's own architecture: x86_64, or arm64-v8a on an Apple computer.
const abi = process.env.NESSIE_ANDROID_EMULATOR_ABI ||
  process.argv.find(arg => arg.startsWith('--abi='))?.slice('--abi='.length) || 'x86_64'
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
  join(homedir(), win ? 'AppData/Local/Android/Sdk' : process.platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk')
Object.assign(process.env, { CI: 'true', ANDROID_HOME: sdk, NODE_ENV: 'development' })
for (const name of ['core/android/build.gradle.kts', 'core/native/CMakeLists.txt',
  'scripts/native/generate-browser-contract.mjs', 'packages/shared/package.json', 'pnpm-lock.yaml']) {
  if (!existsSync('vendor/kelpie/' + name)) throw new Error('Include the full pinned Kelpie submodule. Missing ' + name)
}
if (!existsSync('executor/packaging/session-engine/source.mjs')) {
  throw new Error('Include the pinned executor submodule for the schemas build.')
}
// Builderella mounts its Gradle cache at `mobile/android/.gradle`, so check for
// generated prebuild files rather than the directory itself.
if (existsSync('mobile/android/app') || existsSync('mobile/android/settings.gradle') ||
  existsSync('mobile/google-services.json') ||
  existsSync('mobile/variants/family/google-services.json')) {
  throw new Error('Use a clean source archive without generated files or signing material')
}
const run = command => execSync(command, { stdio: 'inherit' })
// The app bundles Admin's controllers, so it needs their packages too.
run('pnpm --filter @nessie/mobile... --filter @nessie/admin... --filter . install --frozen-lockfile --ignore-scripts')
run('pnpm --filter @nessie/mobile run build:packages')
Object.assign(process.env, {
  NODE_ENV: 'production', SENTRY_DISABLE_AUTO_UPLOAD: 'true',
  EXPO_PUBLIC_ADMIN_URL: fixture, EXPO_PUBLIC_CHAT_API_ORIGIN: fixture,
})
process.chdir('mobile')
writeFileSync(variant?.androidGoogleServicesFile ?? 'google-services.json', JSON.stringify({
  project_info: { project_number: '100000000000', project_id: 'local-emulator' },
  client: [{
    client_info: { mobilesdk_app_id: '1:100000000000:android:0000000000000000',
      android_client_info: { package_name: variant?.androidPackage ?? 'com.unlikeotherai.nessie' } },
    api_key: [{ current_key: 'local-emulator-placeholder' }],
  }],
}), { flag: 'wx' })
run('pnpm exec expo prebuild --no-install --platform android')
process.chdir('android')
appendFileSync('app/build.gradle', `
android.buildTypes {
    emulator {
        initWith release
        signingConfig project.android.signingConfigs.debug
        matchingFallbacks = ['release']
        debuggable false
    }
}
// One Metro worker per core of a large machine takes more memory than the job may use.
react { extraPackagerArgs = ['--max-workers', '2'] }
// Lint of a release has its own gate. Here it would only repeat it for every library.
android.lint { checkReleaseBuilds false }
`)
// The generated 2 GB heap spends its time collecting garbage while the app is packed. Kotlin shares
// this heap: a daemon of its own would take as much again.
appendFileSync('gradle.properties',
  '\norg.gradle.jvmargs=-Xmx5g -XX:MaxMetaspaceSize=1g\nkotlin.compiler.execution.strategy=in-process\n')
// Keep the release graph out of a failed page compile. Gradle otherwise waits for
// the browser and native dependencies to finish even after Kotlin reports errors.
const gradle = (win ? 'gradlew.bat' : 'sh ./gradlew') +
  ` --no-daemon --max-workers=2 --console=plain -PreactNativeArchitectures=${abi}`
if (!process.argv.includes('--app-only')) run(gradle + ' :nessie-chat:testDebugUnitTest')
if (!process.argv.includes('--unit-tests-only')) run(gradle + ' :app:assembleEmulator')
