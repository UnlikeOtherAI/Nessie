import type { DownloadsManifest } from './computers-home-model'

/**
 * Where Nessie Computer can be downloaded from, as the Computers screens offer
 * it. There is no endpoint for this: it changes with a release, so it lives
 * here, and it holds only channels a stranger can reach today. A tile or a
 * terminal tab whose channel is absent says "coming soon" or is not shown.
 *
 * Checked on 2026-10-06, and why each channel is still absent:
 *
 * - `windows`: the signed MSI is an asset of the `executor-edge` release of
 *   UnlikeOtherAI/Nessie, which is a private repository, so
 *   https://github.com/UnlikeOtherAI/Nessie/releases/download/executor-edge/Nessie-Executor-Windows.msi
 *   answers 404 to anyone signed out. Add `windows: { url }` once a public
 *   copy exists (docs/releasing-executor-packages.md).
 * - `macos`: no signed, notarized Mac release is published. Add
 *   `macos: { url }` beside `windows` when the Developer ID build ships
 *   (docs/standards/build-and-release.md).
 * - `homebrew`, `apt`, `dnf`: the commands nessie.works/docs/executor-setup
 *   prints install `nessie-executor` from the `unlikeotherai/tap` tap and
 *   https://packages.nessie.works, but the tap repository does not exist and
 *   packages.nessie.works refuses TLS. When they answer, copy the lines from
 *   web/src/pages/executor-setup.tsx exactly — the brew formula
 *   `unlikeotherai/tap/nessie-executor`, the APT and DNF repositories, the
 *   package `nessie-executor` — so the two pages never disagree.
 */
export const COMPUTER_DOWNLOADS: DownloadsManifest = {}
