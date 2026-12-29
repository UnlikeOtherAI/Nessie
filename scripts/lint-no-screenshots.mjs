#!/usr/bin/env node
// No screenshots in the repository (AGENTS.md → "Workflow";
// docs/standards/pull-request-screenshots.md). Raster images and video belong
// only to the product assets that ship them: app and installer icons, logos,
// the admin's and website's public files, and images the admin bundles. A
// screenshot, recording or evidence picture is attached to the pull request
// with `gh … --attach` instead. `*.png` is ignored, so one can only arrive by
// `git add -f`; this check is what stops it.
import { execFileSync } from 'node:child_process'

const MEDIA = /\.(png|jpe?g|gif|webp|bmp|tiff?|avif|heic|mp4|webm|mov|mkv)$/i

const PRODUCT_ASSETS = [
  /^admin\/public\//,
  /^admin\/src\//,
  /^assets\//,
  /^packages\/nessie-apps\/apps\/icons\/[a-z0-9-]+\.png$/,
  // Portraits a Nessie recruit ships with, copied into a hiring team's storage.
  /^packages\/team-admin\/assets\/recruit-portraits\//,
  /^desktop\/src-tauri\/icons\//,
  /^macos\/[^/]+\/Assets\.xcassets\//,
  /^mobile\/assets\//,
  // Nessie Family's portraits and mark, shipped inside both apps (interface/family-art.mjs).
  /^mobile\/modules\/nessie-chat\/ios\/FamilyArt\/(avatar-\d{2}|helper-[a-z]+|mark)\.webp$/,
  // The portrait style samples of admin/public/portrait-styles, shipped inside both apps.
  /^mobile\/modules\/nessie-chat\/(ios\/PortraitStyles|android\/src\/main\/assets\/portrait-styles)\/portrait-[a-z]+\.webp$/,
  // The file-type icons T3 Code's app shows, in the phones' coding sessions.
  /^mobile\/modules\/nessie-chat\/ios\/T3\/FileIcons\/(pierre|provider)_[a-z_]+\.png$/,
  // The picture of admin/src/components/features/browser-cloud's start page, shipped inside both apps.
  /^mobile\/modules\/nessie-chat\/(ios\/BrowserArt|android\/src\/main\/assets\/browser)\/start-page-google\.png$/,
  /^web\/public\/[^/]+$/,
  // Screenshots and demo videos the website publishes on its docs and articles.
  /^web\/public\/media\//,
  // Generated mobile design-system catalogue screenshots (validated by pnpm lint:mobile-ui).
  /^docs\/design-system\/mobile-ui\/screenshots\/(ios|compose|rn)\/(phone|tablet)\/[a-z0-9-]+-(light|dark)\.(webp|png)$/,
]

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\0')
  .filter((file) => MEDIA.test(file))

const stray = tracked.filter((file) => !PRODUCT_ASSETS.some((pattern) => pattern.test(file)))

if (stray.length > 0) {
  console.error(`lint-no-screenshots: ${stray.length} image or video file(s) outside the product asset folders:`)
  for (const file of stray.slice(0, 50)) console.error(`  ${file}`)
  if (stray.length > 50) console.error(`  … and ${stray.length - 50} more`)
  console.error('Attach screenshots to the pull request with `gh pr create|edit|comment --attach` instead;')
  console.error('see docs/standards/pull-request-screenshots.md. A real product asset belongs in one of:')
  for (const pattern of PRODUCT_ASSETS) console.error(`  ${pattern.source}`)
  process.exit(1)
}

console.log(`lint-no-screenshots: ${tracked.length} product image(s), all in product asset folders`)
