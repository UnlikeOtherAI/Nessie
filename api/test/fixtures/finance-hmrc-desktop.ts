import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir, networkInterfaces, release, type, userInfo } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { SandboxError } from '../../src/services/finance-hmrc-vat/sandbox.js'

// This is the installed developer runner. Browser and native clients must use
// their own connection methods and must never report the API host as the device.
const pixels = z.number().int().positive()
const settings = z.object({
  manufacturer: z.string().trim().min(1),
  model: z.string().trim().min(1),
  screens: z.array(z.object({
    width: pixels, height: pixels, scale: z.number().positive(), depth: pixels,
  }).strict()).min(1),
  window: z.object({ width: pixels, height: pixels }).strict(),
}).strict()

function encode(value: string | number) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())
}

function pairs(values: Record<string, string | number>) {
  return Object.entries(values).map(([key, value]) => key + '=' + encode(value)).join('&')
}

export function timezone(minutesWest: number) {
  const pad = (n: number) => String(n).padStart(2, '0')
  const minutes = Math.abs(minutesWest)
  return 'UTC' + (minutesWest > 0 ? '-' : '+') + pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60)
}

async function deviceId() {
  const dir = join(homedir(), '.nessie', 'hmrc-sandbox')
  await mkdir(dir, { mode: 0o700, recursive: true })
  const path = join(dir, 'device-id')
  try {
    await writeFile(path, randomUUID(), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  return z.string().uuid().parse((await readFile(path, 'utf8')).trim())
}

export function describeDesktop(raw: string, device: {
  id: string
  family: string
  osVersion: string
  osUser: string
  version: string
}) {
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    throw new SandboxError('HMRC_SANDBOX_DEVICE must contain JSON.')
  }
  const config = settings.safeParse(input)
  if (!config.success) throw new SandboxError('Invalid sandbox display and device settings.')
  const { manufacturer, model, screens, window } = config.data
  return {
    'Gov-Client-Connection-Method': 'DESKTOP_APP_DIRECT',
    'Gov-Client-Device-ID': device.id,
    'Gov-Client-Screens': screens.map(screen => pairs({
      width: screen.width, height: screen.height, 'scaling-factor': screen.scale, 'colour-depth': screen.depth,
    })).join(','),
    'Gov-Client-User-Agent': pairs({
      'os-family': device.family, 'os-version': device.osVersion, 'device-manufacturer': manufacturer, 'device-model': model,
    }),
    'Gov-Client-User-IDs': pairs({ os: device.osUser }),
    'Gov-Client-Window-Size': pairs(window),
    'Gov-Vendor-Product-Name': 'Nessie',
    'Gov-Vendor-Version': pairs({ Nessie: device.version }),
  }
}

export async function confirmDeviceUse(ask: (prompt: string) => Promise<string>) {
  if (await ask('Type TEST ORGANISATION to confirm the test VRN and these prerequisites. ') !== 'TEST ORGANISATION'
    || await ask('Send device data to the HMRC sandbox? Type YES to continue. ') !== 'YES') {
    throw new SandboxError('Cancelled before connecting to HMRC.')
  }
}

export function runnerRevision() {
  return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim()
}

async function productVersion() {
  if (process.platform === 'darwin') {
    return execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()
  }
  if (process.platform === 'linux') {
    const info = await readFile('/etc/os-release', 'utf8')
    const version = /^VERSION_ID="?([^"\n]+)"?$/m.exec(info)?.[1]
    if (!version) throw new SandboxError('Cannot determine the Linux distribution version.')
    return version
  }
  return release()
}

export async function desktopHeaders(raw: string, version: string) {
  const id = await deviceId()
  const family = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'MacOS' : type()
  const user = userInfo().username
  const osUser = process.platform === 'win32' && process.env.USERDOMAIN
    ? process.env.USERDOMAIN + '\\' + user : user
  const fixed = describeDesktop(raw, { id, family, osVersion: await productVersion(), osUser, version })
  return () => {
    const network = Object.values(networkInterfaces()).flatMap(rows => rows ?? [])
      .filter(row => !row.internal)
    const addresses = [...new Set(network.map(row => row.address))]
    const macs = [...new Set(network.map(row => row.mac).filter(mac => mac && mac !== '00:00:00:00:00:00'))]
    if (!addresses.length || !macs.length) throw new SandboxError('Local network information is unavailable.')
    const now = new Date()
    return {
      ...fixed,
      'Gov-Client-Local-IPs': addresses.map(encode).join(','),
      'Gov-Client-Local-IPs-Timestamp': now.toISOString(),
      'Gov-Client-MAC-Addresses': macs.map(encode).join(','),
      'Gov-Client-Timezone': timezone(now.getTimezoneOffset()),
    }
  }
}
