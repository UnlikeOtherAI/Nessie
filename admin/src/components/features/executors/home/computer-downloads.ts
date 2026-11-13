import type { DownloadsManifest } from './computers-home-model'

/**
 * Nessie Computer's public releases. Every stable release carries one file per
 * platform under a name that never changes, so `latest/download/<name>` is
 * always the newest build (docs/releasing-executor-packages.md → "Permanent
 * public download links").
 */
const LATEST = 'https://github.com/UnlikeOtherAI/nessie-computer/releases/latest/download'

/**
 * Every download on the public site, at Nessie Computer's own card: the Linux
 * packages and their instructions, each file's version and checksum, and the
 * Nessie app itself. The Computers screens link it beside their own buttons.
 */
export const DOWNLOAD_PAGE_URL = 'https://nessie.works/download#computer'

/** What Nessie Computer is and how agents use a computer: the guide a help rail and a doorway link. */
export const COMPUTER_GUIDE_URL = 'https://nessie.works/docs/executors'

/** Installing Nessie Computer and adding the machine to a team, app and command line: the guide the flow links. */
export const COMPUTER_SETUP_GUIDE_URL = 'https://nessie.works/docs/executor-setup'

/**
 * Where Nessie Computer can be downloaded from, as the Computers screens offer
 * it. There is no endpoint for this: it changes with a release, so it lives
 * here, and it holds only channels a stranger can reach today. A tile or a
 * terminal tab whose channel is absent says "coming soon" or is not shown.
 *
 * Checked on 2026-11-12, signed out:
 *
 * - `macos` and `windows` answer from Nessie Computer 1.1.0, the first stable
 *   release of the public repository.
 * - `homebrew`, `apt`, `dnf`: still absent. The tap and packages.nessie.works
 *   are not provisioned, so no terminal command is offered. Linux installs
 *   from a downloaded package; the download page has the files and the steps.
 */
export const COMPUTER_DOWNLOADS: DownloadsManifest = {
  macos: { url: `${LATEST}/Nessie-Computer-macOS-Apple-Silicon.dmg` },
  windows: { url: `${LATEST}/Nessie-Computer-Windows-x64.msi` },
}
