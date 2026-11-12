// The download page: the Nessie app and Nessie Computer, for the computer
// the visitor is on.
//
// What is offered comes from the downloads manifest (`download/manifest.ts`),
// read in the browser: a release appears here without a website release, and
// a platform with nothing published says so instead of offering a dead link.
// The words are the `download` catalog; the title and summary are the page's
// registry copy.
import { heroPlan } from './download/choices'
import { DownloadHero } from './download/hero'
import { Products } from './download/products'
import { Guides, MobileApps, Verify, WhatChanged } from './download/sections'
import { useDownloads, useVisitor } from './download/use-downloads'

export const DownloadPage = () => {
  const { loaded, retry } = useDownloads()
  const visitor = useVisitor()
  const manifest = loaded.status === 'ready' ? loaded.manifest : null
  const plan = manifest ? heroPlan(manifest, visitor.platform, visitor.intelMac) : null
  return (
    <>
      <DownloadHero loaded={loaded} plan={plan} retry={retry} />
      <Products browserInHero={plan?.kind === 'browser'} loaded={loaded} visitor={visitor} />
      <MobileApps />
      <Guides />
      {manifest && <WhatChanged manifest={manifest} />}
      {manifest && <Verify manifest={manifest} />}
    </>
  )
}
