import { useCopy } from '../i18n/catalog'
import { GuideSection } from './guide-section'

// /docs/microsoft-365: connecting a person's Microsoft 365 account — the
// permission picker on Apps → Microsoft 365, what agents can do in Outlook
// Calendar, Teams, OneDrive, SharePoint and Excel, the approval every change
// waits for, and the words on the account's Permissions.

export const Microsoft365GuidePage = () => {
  const copy = useCopy('microsoft365Guide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" />
      <GuideSection copy={copy.where} id="where-to-find-it" />
      <GuideSection copy={copy.before} id="before-you-start" />
      <GuideSection copy={copy.connect} id="connect-your-account" />
      <GuideSection copy={copy.products} id="what-agents-can-do" />
      <GuideSection copy={copy.approvals} id="approvals" />
      <GuideSection copy={copy.words} id="what-the-words-mean" />
      <GuideSection copy={copy.recovery} id="restore-or-change-account" />
      <GuideSection copy={copy.good} id="good-to-know" />
    </>
  )
}
