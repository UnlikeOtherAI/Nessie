import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSection } from './guide-section'

// /docs/desktop-app: what Nessie Desktop adds over the browser, installing,
// updating and removing it, and connecting the computer it runs on. Nessie
// Computer, browsers and dictation have their own guides.

const tags = linkTags({
  alerts: '/docs/desktop-app#mac-notifications',
  browser: '/docs/browsers#manage-browsers',
  dictation: '/docs/local-models#desktop-dictation',
  documents: '/docs/desktop-app#document-windows',
  download: '/download',
  menus: '/docs/desktop-app#menu-bar-commands',
  nessie: '/docs/desktop-app#connect-this-computer',
  setup: '/docs/executor-setup#connect-a-team',
})

export const DesktopAppGuidePage = () => {
  const copy = useCopy('desktopAppGuide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" tags={tags} />
      <GuideSection copy={copy.adds} id="what-it-adds" tags={tags} />
      <GuideSection copy={copy.where} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.mac} id="install-on-a-mac" tags={tags} />
      <GuideSection copy={copy.windows} id="install-on-windows" tags={tags} />
      <GuideSection copy={copy.menus} id="menu-bar-commands" tags={tags} />
      <GuideSection copy={copy.companion} id="connect-this-computer" tags={tags} />
      <GuideSection copy={copy.companionMac} id="connect-on-a-mac" level={3} tags={tags} />
      <GuideSection copy={copy.companionWindows} id="connect-on-windows" level={3} tags={tags} />
      <GuideSection copy={copy.browser} id="open-a-browser" tags={tags} />
      <GuideSection copy={copy.dictation} id="dictation" tags={tags} />
      <GuideSection copy={copy.documents} id="document-windows" tags={tags} />
      <GuideSection copy={copy.alerts} id="mac-notifications" tags={tags} />
      <GuideSection copy={copy.updates} id="updates" tags={tags} />
      <GuideSection copy={copy.deploy} id="company-deployment" tags={tags} />
      <GuideSection copy={copy.remove} id="remove-it" tags={tags} />
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
