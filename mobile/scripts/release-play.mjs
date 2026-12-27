// Signs an Android bundle with the Play upload key and puts it on a testing track of Google Play. Nobody signs in to
// Play Console: a service account does it, and gcloud makes it a token of fifteen minutes
// (docs/running-the-apps/mobile.md#google-play). With no NESSIE_ANDROID_KEYSTORE_PATH the bundle was signed on the
// machine that keeps the upload key, and is sent as it is: Play takes no other signature.
//
//   node mobile/scripts/release-play.mjs <bundle.aab> [track, internal unless said] [draft]
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [source, track = 'internal', status = 'completed'] = process.argv.slice(2)
if (!source || !['completed', 'draft'].includes(status)) {
  throw new Error('Usage: release-play.mjs <bundle.aab> [track] [completed|draft]')
}
if (track === 'production') throw new Error('A production release is made in Play Console')
const need = name => {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}
const config = fileURLToPath(new URL('../app.json', import.meta.url))
const { version, android } = JSON.parse(readFileSync(config, 'utf8')).expo

let bundle = source
if (process.env.NESSIE_ANDROID_KEYSTORE_PATH) {
  // Whatever signed the bundle where it was built gives way to the upload key, which stays on this machine.
  bundle = join(source, '..', `Nessie-${version}-${android.versionCode}-play.aab`)
  rmSync(bundle, { force: true })
  copyFileSync(source, bundle)
  const names = execFileSync('unzip', ['-Z1', bundle], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n')
  const signatures = names.filter(name => /^META-INF\/(MANIFEST\.MF|[^/]+\.(SF|RSA|DSA|EC))$/.test(name))
  if (signatures.length) execFileSync('zip', ['-q', '-d', bundle, ...signatures])
  execFileSync('jarsigner', ['-keystore', need('NESSIE_ANDROID_KEYSTORE_PATH'),
    '-storepass:env', 'NESSIE_ANDROID_KEYSTORE_PASSWORD', '-keypass:env', 'NESSIE_ANDROID_KEY_PASSWORD',
    '-sigalg', 'SHA256withRSA', '-digestalg', 'SHA-256', bundle, need('NESSIE_ANDROID_KEY_ALIAS')],
  { stdio: ['ignore', 'ignore', 'inherit'] })
}
execFileSync('jarsigner', ['-verify', bundle], { stdio: ['ignore', 'ignore', 'inherit'] })

async function ask(url, token, method = 'GET', body, type = 'application/json') {
  const answer = await fetch(url, {
    method, body, headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': type }) },
  })
  const text = await answer.text()
  if (!answer.ok) {
    throw new Error(`${method} ${new URL(url).pathname} answered ${answer.status}: ${text.slice(0, 800)}`)
  }
  return text ? JSON.parse(text) : null
}

const own = execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim()
const account = need('NESSIE_PLAY_SERVICE_ACCOUNT')
const { accessToken } = await ask(
  `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`, own, 'POST',
  JSON.stringify({ scope: ['https://www.googleapis.com/auth/androidpublisher'], lifetime: '900s' }))

const api = 'https://androidpublisher.googleapis.com'
const path = `/androidpublisher/v3/applications/${android.package}/edits`
const { id } = await ask(api + path, accessToken, 'POST')
const sent = await ask(`${api}/upload${path}/${id}/bundles?uploadType=media`, accessToken, 'POST', readFileSync(bundle),
  'application/octet-stream')
if (sent.versionCode !== android.versionCode) throw new Error(`Play read version ${sent.versionCode}`)
await ask(`${api}${path}/${id}/tracks/${track}`, accessToken, 'PUT', JSON.stringify({
  track, releases: [{ name: `Nessie ${version} (${android.versionCode})`, status, versionCodes: [sent.versionCode] }],
}))
await ask(`${api}${path}/${id}:commit`, accessToken, 'POST')
console.log(`Nessie ${version} (${android.versionCode}) is on the ${track} track: ${status}`)
