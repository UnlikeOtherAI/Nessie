import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { MCP_ENDPOINT } from './connect'
import { GuideSection } from './guide-section'

// /docs/connect-ai-app: Claude connected to Nessie, one question, one ticket,
// and where the connection is revoked. Checked against the admin's consent and
// Security screens and their en-GB labels. Claude's own controls follow the
// connect guide and are not in bold, because Nessie does not name them.

const tags = linkTags({
  can: '/docs/connect#what-it-can-do',
  chatgpt: '/docs/connect#chatgpt',
  claude: '/docs/connect#claude',
  organisation: '/docs/security#organisation-paired-programs',
  project: '/docs/first-project',
  teams: '/docs/connect#change-team-access',
  trouble: '/docs/connect#connection-troubleshooting',
})

export const ConnectAiAppTutorialPage = () => {
  const copy = useCopy('connectAiAppTutorial')
  return (
    <>
      <GuideSection copy={copy.goal} id="what-you-will-do" tags={tags} />
      <GuideSection copy={copy.add} id="add-nessie-to-claude" tags={tags}>
        <pre><code>{MCP_ENDPOINT}</code></pre>
      </GuideSection>
      <GuideSection copy={copy.allow} id="allow-the-connection" tags={tags} />
      <GuideSection copy={copy.ask} id="ask-about-your-work" tags={tags} />
      <GuideSection copy={copy.change} id="create-a-ticket" tags={tags} />
      <GuideSection copy={copy.disconnect} id="find-where-to-disconnect" tags={tags} />
      <GuideSection copy={copy.check} id="check-it-worked" tags={tags} />
      <GuideSection copy={copy.next} id="what-next" tags={tags} />
    </>
  )
}
