import { useCopy, type Catalogs } from '../i18n/catalog';
import { linkTags } from '../i18n/link-tags';
import { GuideSections, type GuideSectionSpec } from './guide-section';

const tags = linkTags({
  accounts: '/docs/your-settings#your-calendar',
  calendar: '/docs/people#team-calendar',
  voice: '/docs/agent-conversations#voice-calls',
});

type Keys = keyof Catalogs['callsGuide'] & string;

const sections: GuideSectionSpec<Keys>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'start-a-call', key: 'start' },
  { id: 'answer-a-call', key: 'answer' },
  { id: 'missed-calls', key: 'missed' },
  { id: 'choose-the-call-service', key: 'provider' },
  { id: 'connect-google-or-microsoft', key: 'connect' },
  { id: 'meeting-cards', key: 'meetings' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
];

export const CallsGuidePage = () => (
  <GuideSections copy={useCopy('callsGuide')} sections={sections} tags={tags} />
);
