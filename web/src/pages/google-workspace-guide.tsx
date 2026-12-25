import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSection } from './guide-section'

// /docs/google-workspace: connecting a person's Google account — the
// permission picker in Your settings → Google, what agents can do in Gmail,
// Calendar, Meet, Contacts, Drive, Docs, Sheets and Slides, the approvals, and
// the words on the account's Permissions.

export const GoogleWorkspaceGuidePage = () => {
  const copy = useCopy('googleWorkspaceGuide')
  const tags = linkTags({ calls: '/docs/calls' })
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-it" tags={tags} />
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.connect} id="connect-your-account" tags={tags} />
      <GuideSection copy={copy.gmailAgents} id="choose-gmail-agents" level={3} tags={tags} />
      <GuideSection copy={copy.products} id="what-agents-can-do" tags={tags} />
      <GuideSection copy={copy.approvals} id="approvals" tags={tags} />
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.recovery} id="restore-or-change-account" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
