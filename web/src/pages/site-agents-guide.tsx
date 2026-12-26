import { useCopy } from '../i18n/catalog'
import { GuideSection } from './guide-section'

// /docs/site-agents: adding a site agent, installing its script, how visitors
// sign in, what it can do on a page, teaching it and removing it. The product
// explanation is the marketing page (/site-agents).

const scriptSample = `<script src="https://api.nessie.works/api/site-agent/script.js"
        data-installation="INSTALLATION_PUBLIC_ID" defer></script>`

const policySample = `script-src  https://api.nessie.works
connect-src https://api.nessie.works
frame-src   https://nessie.works`

const Sample = ({ children }: { children: string }) => <pre><code>{children}</code></pre>

export const SiteAgentsGuidePage = () => {
  const copy = useCopy('siteAgentsGuide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-site-agents-are-for" />
      <GuideSection copy={copy.where} id="where-to-find-them" />
      <GuideSection copy={copy.before} id="before-you-start" />
      <GuideSection copy={copy.add} id="add-a-site-agent" />
      <GuideSection copy={copy.install} id="install-the-script">
        <Sample>{scriptSample}</Sample>
      </GuideSection>
      <GuideSection copy={copy.address} id="address-rules" />
      <GuideSection copy={copy.policy} id="content-security-policy">
        <Sample>{policySample}</Sample>
      </GuideSection>
      <GuideSection copy={copy.signIn} id="visitor-sign-in" />
      <GuideSection copy={copy.visitors} id="product-visitors" />
      <GuideSection copy={copy.abilities} id="what-the-agent-can-do" />
      <GuideSection copy={copy.teaching} id="teach-a-procedure" />
      <GuideSection copy={copy.pays} id="who-pays" />
      <GuideSection copy={copy.remove} id="delete-a-site-agent" />
      <GuideSection copy={copy.words} id="what-the-words-mean" />
      <GuideSection copy={copy.good} id="good-to-know" />
    </>
  )
}
