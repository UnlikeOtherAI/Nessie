// Builds the Google Play bundle on any build machine. The Play upload key stays off it: the bundle is signed with a
// key made for this one build, and `release-play.mjs` signs it again where the upload key is.
// Bella runs it as `mobile-android-play-bundle`, with the Firebase client file and the Sentry address from the caller.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

const win = process.platform === 'win32'
for (const name of ['NESSIE_GOOGLE_SERVICES_BASE64', 'EXPO_PUBLIC_SENTRY_DSN']) {
  if (!process.env[name]) throw new Error(`Set ${name}`)
}
if (existsSync('mobile/android') || existsSync('mobile/google-services.json')) {
  throw new Error('Use a clean source archive without generated files or signing material')
}
writeFileSync('mobile/google-services.json', Buffer.from(process.env.NESSIE_GOOGLE_SERVICES_BASE64, 'base64'))

const password = randomBytes(24).toString('hex')
const keystore = join(mkdtempSync(join(tmpdir(), 'nessie-play-')), 'throwaway.jks')
const env = {
  ...process.env, CI: 'true', NODE_ENV: 'production', SENTRY_DISABLE_AUTO_UPLOAD: 'true',
  EXPO_PUBLIC_RELEASE_CHANNEL: 'store', NESSIE_ANDROID_SHARED_MACHINE: '1',
  ANDROID_HOME: process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(),
    win ? 'AppData/Local/Android/Sdk' : process.platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk'),
  NESSIE_ANDROID_KEYSTORE_PATH: keystore, NESSIE_ANDROID_KEYSTORE_PASSWORD: password,
  NESSIE_ANDROID_KEY_ALIAS: 'throwaway', NESSIE_ANDROID_KEY_PASSWORD: password,
}
// Without them the app speaks to production.
delete env.EXPO_PUBLIC_ADMIN_URL
delete env.EXPO_PUBLIC_CHAT_API_ORIGIN
const run = (command, args, nodeEnv = 'production') =>
  execFileSync(command, args, { stdio: 'inherit', shell: win, env: { ...env, NODE_ENV: nodeEnv } })
run('keytool', ['-genkeypair', '-keystore', keystore, '-storepass:env', 'NESSIE_ANDROID_KEYSTORE_PASSWORD',
  '-alias', 'throwaway', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '2', '-dname', 'CN=throwaway'])
run('pnpm', ['--filter', '@nessie/mobile...', '--filter', '@nessie/admin...', '--filter', '.', 'install',
  '--frozen-lockfile', '--ignore-scripts'], 'development')
run('node', ['mobile/scripts/build-android.mjs', 'aab'])
