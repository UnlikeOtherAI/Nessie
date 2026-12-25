import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections } from './guide-section'

// /docs/personal-assistant: each person's Personal Assistant — where it is,
// what it holds (docs/standards/personal-assistant-tools.md), its private
// conversation, schedules and arrival watches, adding it to a channel,
// connected accounts and secure entry, and what a supervised member's
// assistant may do (docs/standards/member-supervision.md).

const tags = linkTags({
  agents: '/docs/agents',
  conversations: '/docs/agent-conversations',
  schedules: '/docs/agent-automations#from-a-conversation',
  signIns: '/docs/browsers#sign-in',
  supervision: '/docs/people#supervised-members',
  watches: '/docs/agent-automations#arrival-watches',
})

const sections = [
  { id: 'where', key: 'where' },
  { id: 'what-it-can-do', key: 'holds' },
  { id: 'private-conversation', key: 'private' },
  { id: 'schedules-and-watches', key: 'later' },
  { id: 'add-to-a-channel', key: 'channel' },
  { id: 'accounts-and-sign-ins', key: 'accounts' },
  { id: 'find-people', key: 'people' },
  { id: 'supervised-members', key: 'supervised' },
  { id: 'good-to-know', key: 'good' },
] as const

export const PersonalAssistantGuidePage = () => {
  const copy = useCopy('personalAssistant')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
