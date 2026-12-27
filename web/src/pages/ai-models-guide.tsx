import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/ai-models: the levels people pick from, what they cost, where models
// run, who may choose, people's own AI and dictation. Checked against the
// admin's AI models page, its en-GB labels and the agents guide's model
// sections, which this page must agree with.

const tags = linkTags({
  agentModel: '/docs/agents#model',
  billing: '/docs/billing',
  chatgpt: '/docs/local-models#chatgpt-plans',
  dictation: '/docs/local-models#local-english-dictation',
  localModels: '/docs/local-models',
  thinking: '/docs/agents#thinking',
})

const sections: GuideSectionSpec<keyof Catalogs['aiModelsGuide'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'levels', key: 'levels' },
  { id: 'prices-and-credits', key: 'prices' },
  { id: 'where-models-run', key: 'residency' },
  { id: 'require-for-every-team', key: 'require', level: 3 },
  { id: 'who-can-choose-a-level', key: 'access' },
  { id: 'own-computers', key: 'ownComputers' },
  { id: 'personal-ai-plan', key: 'personalPlan' },
  { id: 'voice-and-audio', key: 'audio' },
  { id: 'model-profiles', key: 'profiles' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const AiModelsGuidePage = () => (
  <GuideSections copy={useCopy('aiModelsGuide')} sections={sections} tags={tags} />
)
