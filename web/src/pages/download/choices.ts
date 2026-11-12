// Which files a platform offers for each product, and which one leads.

import { fileFor, type DownloadFile, type DownloadsManifest, type Product } from './manifest'
import type { Platform } from './platform'

/** The platforms a download can be for, in the order the page lists them. */
export const COMPUTER_PLATFORMS = ['mac', 'windows', 'linux'] as const
export type ComputerPlatform = (typeof COMPUTER_PLATFORMS)[number]

export const isComputerPlatform = (platform: string | null): platform is ComputerPlatform =>
  (COMPUTER_PLATFORMS as readonly string[]).includes(platform ?? '')

/** How a button is named: by what it does, or by the processor or package it is for. */
export type ChoiceLabel = 'download' | 'appleSilicon' | 'intel' | 'AppImage' | '.deb' | '.rpm'
export type Choice = { file: DownloadFile; label: ChoiceLabel }

const present = (choices: (Choice | null)[]): Choice[] => choices.filter((choice) => choice !== null)

/**
 * The buttons a platform's row shows. One file is simply "Download"; where a
 * person has to pick — two Mac processors, two Linux packages — each button
 * names its choice. An Intel Mac leads with its own build.
 */
export const choicesFor = (
  manifest: DownloadsManifest | null, product: Product, platform: ComputerPlatform, intelMac = false,
): Choice[] => {
  const file = (slot: Parameters<typeof fileFor>[2], label: ChoiceLabel): Choice | null => {
    const found = fileFor(manifest, product, slot)
    return found ? { file: found, label } : null
  }
  if (platform === 'windows') return present([file('windows-x64', 'download')])
  const choices = platform === 'mac'
    ? present([file('mac-arm64', 'appleSilicon'), file('mac-x64', 'intel')])
    : present([file('linux-x64-appimage', 'AppImage'), file('linux-x64-deb', '.deb'), file('linux-x64-rpm', '.rpm')])
  if (platform === 'mac' && intelMac) choices.reverse()
  return choices
}

export type Chip = 'appleSilicon' | 'intel'
const chipOf = (label: ChoiceLabel): Chip | null => (label === 'appleSilicon' || label === 'intel' ? label : null)

/** A build offered beside the main action; `chip` marks a Mac's other processor. */
export type OtherDownload = { chip: Chip | null; file: DownloadFile; platform: ComputerPlatform }

/**
 * What the top of the page offers a visitor.
 * - `download`: the app for their own computer, the other builds as small links.
 * - `browser`: nothing to install on their device yet, so Nessie in the browser
 *   and the reason; a phone is offered no installer at all.
 * - `all`: a device the page cannot name is shown every app, none in front.
 */
export type HeroPlan =
  | { kind: 'download'; chip: Chip | null; file: DownloadFile; others: OtherDownload[]; platform: ComputerPlatform }
  | { kind: 'browser'; others: OtherDownload[]; platform: ComputerPlatform; reason: 'linux' | 'notYet' }
  | { kind: 'browser'; others: []; reason: 'phone' }
  | { kind: 'all'; others: OtherDownload[] }

export const heroPlan = (manifest: DownloadsManifest, platform: Platform | null, intelMac = false): HeroPlan => {
  const mine = isComputerPlatform(platform) ? platform : null
  const choices = (name: ComputerPlatform) => choicesFor(manifest, 'desktop', name, intelMac)
  const others: OtherDownload[] = COMPUTER_PLATFORMS.filter((name) => name !== mine)
    .flatMap((name) => choices(name).slice(0, 1).map(({ file }) => ({ chip: null, file, platform: name })))
  if (!mine) {
    const phone = platform === 'ios' || platform === 'android'
    return phone ? { kind: 'browser', others: [], reason: 'phone' } : { kind: 'all', others }
  }
  const [first, second] = choices(mine)
  if (!first) return { kind: 'browser', others, platform: mine, reason: mine === 'linux' ? 'linux' : 'notYet' }
  // A Mac's other processor comes before the other platforms.
  const sibling: OtherDownload[] = mine === 'mac' && second
    ? [{ chip: chipOf(second.label), file: second.file, platform: mine }]
    : []
  return { chip: chipOf(first.label), file: first.file, kind: 'download', others: [...sibling, ...others], platform: mine }
}
