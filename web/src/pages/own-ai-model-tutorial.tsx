import type { ReactNode } from 'react'

import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections } from './guide-section'

// /docs/own-ai-model: one private agent on one Ollama model on the person's
// own computer. Labels in bold are the admin's and Nessie Computer's own.

const tags = {
  ...linkTags({
    allow: '/docs/local-models#allow',
    firstAgent: '/docs/first-agent',
    firstComputer: '/docs/first-computer',
    models: '/docs/models-and-cost',
    server: '/docs/local-models#add-a-model-server',
    share: '/docs/local-models#share-with-your-team',
    words: '/docs/local-models#what-the-words-mean',
  }),
  ollama: (children: ReactNode) => <a href="https://ollama.com/download">{children}</a>,
}

const sections = [
  { id: 'what-you-will-do', key: 'goal' },
  { id: 'get-the-model-running', key: 'install' },
  { id: 'check-nessie-computer', key: 'offer' },
  { id: 'choose-it-for-an-agent', key: 'choose' },
  { id: 'talk-to-the-agent', key: 'talk' },
  { id: 'check-it-worked', key: 'check' },
  { id: 'what-next', key: 'next' },
] as const

export const OwnAiModelTutorialPage = () => (
  <GuideSections copy={useCopy('ownAiModelTutorial')} sections={sections} tags={tags} />
)
