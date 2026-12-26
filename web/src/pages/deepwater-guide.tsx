// /docs/deepwater: researching a question with DeepWater, from the brief to the
// saved report. Words in the `deepwaterGuide` catalog; order, ids and links
// here (skills/product-docs/SKILL.md §3).
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections } from './guide-section'

const tags = linkTags({
  assistant: '/docs/personal-assistant',
  documents: '/docs/documents',
})

export const DeepwaterGuidePage = () => {
  const copy = useCopy('deepwaterGuide')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections
        copy={copy.sections}
        sections={[
          { id: 'where-to-find-it', key: 'find' },
          { id: 'before-you-start', key: 'before' },
          { id: 'agree-the-brief', key: 'brief' },
          { id: 'edit-the-pillars', key: 'pillars' },
          { id: 'choose-settings', key: 'settings' },
          { id: 'start-the-research', key: 'start' },
          { id: 'follow-progress', key: 'follow' },
          { id: 'read-the-report', key: 'read' },
          { id: 'download-and-copy', key: 'download' },
          { id: 'retry', key: 'retry' },
          { id: 'cancel', key: 'cancel' },
          { id: 'what-the-words-mean', key: 'words' },
          { id: 'good-to-know', key: 'good' },
        ]}
        tags={tags}
      />
    </>
  )
}
