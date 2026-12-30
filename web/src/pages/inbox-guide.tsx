import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { LocalLink } from '../i18n/paths'
import { GuideSection } from './guide-section'

// /docs/inbox: Channels › Inbox — connected mailboxes and unread Nessie
// conversations in one place, from connecting an account to the AI apps that
// may use it.

export const InboxGuidePage = () => {
  const copy = useCopy('inboxGuide')
  const tags = {
    clients: (text: ReactNode) => <LocalLink to="/docs/clients">{text}</LocalLink>,
    connect: (text: ReactNode) => <LocalLink to="/docs/connect#mailbox-access">{text}</LocalLink>,
    documents: (text: ReactNode) => <LocalLink to="/docs/documents">{text}</LocalLink>,
  }
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" />
      <GuideSection copy={copy.where} id="where-to-find-it" tags={tags} />
      <GuideSection copy={copy.connect} id="connect-email" />
      <GuideSection copy={copy.manage} id="manage-a-mailbox" />
      <GuideSection copy={copy.problems} id="mailbox-problems" />
      <GuideSection copy={copy.privacy} id="personal-and-team-mailboxes" tags={tags} />
      <GuideSection copy={copy.organise} id="read-and-organise" />
      <GuideSection copy={copy.shortcuts} id="keyboard-shortcuts" />
      <GuideSection copy={copy.activity} id="nessie-conversations" />
      <GuideSection copy={copy.compose} id="write-and-send" />
      <GuideSection copy={copy.outcome} id="email-does-not-arrive" />
      <GuideSection copy={copy.gmailDrafts} id="gmail-drafts" />
      <GuideSection copy={copy.files} id="files-and-images" tags={tags} />
      <GuideSection copy={copy.actions} id="turn-email-into-work" />
      <GuideSection copy={copy.apps} id="ai-apps" tags={tags} />
      <GuideSection copy={copy.devices} id="phones-and-desktop" />
      <GuideSection copy={copy.good} id="good-to-know" />
    </>
  )
}
