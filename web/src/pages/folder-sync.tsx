// /docs/folder-sync: keeping a copy of a team's documents in a folder on your
// own computer through Nessie Computer (docs/standards/folder-sync.md). Words
// in the `folderSync` catalog; order and ids here (skills/product-docs/SKILL.md §3).
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections, type GuideSection } from './guide'

const sections: GuideSection[] = [
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'turn-it-on', key: 'turnOn' },
  { id: 'what-is-in-the-folder', key: 'what' },
  { id: 'when-sync-needs-you', key: 'decide' },
  { id: 'delete-files-from-the-synced-folder', key: 'deletions' },
  { id: 'pause-or-turn-off', key: 'stop' },
  { id: 'words', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

const tags = linkTags({ computers: '/docs/executor-setup', documents: '/docs/documents' })

export const FolderSyncPage = () => {
  const copy = useCopy('folderSync')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
