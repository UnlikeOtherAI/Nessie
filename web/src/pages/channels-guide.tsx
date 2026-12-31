import { useCopy, type Catalogs } from '../i18n/catalog';
import { linkTags } from '../i18n/link-tags';
import { GuideSections, type GuideSectionSpec } from './guide-section';

const tags = linkTags({
  agentChat: '/docs/agent-conversations',
  calls: '/docs/calls',
  files: '/docs/agent-conversations#files',
  guests: '/docs/people#invite-a-guest',
  mention: '/docs/agent-conversations#mention-a-teammate',
  mute: '/docs/your-settings#mute-a-conversation',
  notifications: '/docs/your-settings#notification-preferences',
  webhooks: '/docs/agent-conversations#channel-webhooks',
  workflows: '/docs/workflows',
});

type Keys = keyof Catalogs['channelsGuide'] & string;

const sections: GuideSectionSpec<Keys>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'create-a-channel', key: 'createChannel' },
  { id: 'join-or-request-access', key: 'join' },
  { id: 'write-and-react', key: 'write' },
  { id: 'edit-or-delete-a-message', key: 'change' },
  { id: 'reply-in-a-thread', key: 'threads' },
  { id: 'send-a-direct-message', key: 'direct' },
  { id: 'channel-settings', key: 'settings' },
  { id: 'announcements', key: 'announcements' },
  { id: 'how-agents-respond', key: 'respond' },
  { id: 'channel-automations', key: 'automations' },
  { id: 'search-a-channel', key: 'search' },
  { id: 'star-a-channel', key: 'star' },
  { id: 'follow-up-reminders', key: 'reminders' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
];

export const TeamChannelsGuidePage = () => (
  <GuideSections copy={useCopy('channelsGuide')} sections={sections} tags={tags} />
);
