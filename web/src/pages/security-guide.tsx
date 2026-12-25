import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// /docs/security: how people and programs get into Nessie, access keys,
// sessions, paired programs, the audit log and sharing documents by link.

const tags = linkTags({
  connect: '/docs/connect',
  editKey: '/docs/your-settings#edit-a-key',
  problems: '/docs/people#sign-in-problems',
  shareDocument: '/docs/documents#share-a-document-by-link',
  showKey: '/docs/your-settings#show-or-copy-a-key',
})

type SectionKey = Exclude<keyof Catalogs['securityGuide'] & string, 'intro'>

const sections: GuideSectionSpec<SectionKey>[] = [
  { id: 'where-to-find-it', key: 'where' },
  { id: 'sign-in-methods', key: 'signIn' },
  { id: 'single-sign-on', key: 'sso' },
  { id: 'sessions', key: 'sessions' },
  { id: 'change-password', key: 'password' },
  { id: 'access-keys', key: 'keys' },
  { id: 'which-key-is-used', key: 'precedence', level: 3 },
  { id: 'revoke-a-key', key: 'revoke', level: 3 },
  { id: 'programs-nessie-mcp', key: 'programs' },
  { id: 'program-coding-sessions', key: 'codingSessions', level: 3 },
  { id: 'organisation-paired-programs', key: 'organisationPrograms', level: 3 },
  { id: 'audit-log', key: 'audit' },
  { id: 'audit-entry', key: 'entry', level: 3 },
  { id: 'verify-and-export', key: 'verify', level: 3 },
  { id: 'document-sharing', key: 'sharing' },
  { id: 'words', key: 'words' },
]

export const SecurityGuidePage = () => {
  const copy = useCopy('securityGuide')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
