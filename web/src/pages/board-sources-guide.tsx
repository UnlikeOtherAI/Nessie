import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSection } from './guide-section'

// /docs/board-sources: bringing GitHub, Jira, Linear and Trello work onto a
// project board — connecting, mapping statuses, fields and people, write mode,
// syncing, watchers, Linear's per-project boards, and removing a source.

const tags = linkTags({
  before: '/docs/board-sources#before-you-start',
  boards: '/docs/boards',
})

export const BoardSourcesGuidePage = () => {
  const copy = useCopy('boardSourcesGuide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-connected-sources-are-for" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-them" tags={tags} />
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.providers} id="what-each-provider-needs" tags={tags} />
      <GuideSection copy={copy.connect} id="connect-a-source" tags={tags} />
      <GuideSection copy={copy.mapping} id="match-statuses-fields-and-people" tags={tags} />
      <GuideSection copy={copy.sync} id="keep-it-up-to-date" tags={tags} />
      <GuideSection copy={copy.githubWorkflow} id="move-github-issues" tags={tags} />
      <GuideSection copy={copy.triage} id="triage-new-github-issues" tags={tags} />
      <GuideSection copy={copy.watchers} id="watchers" tags={tags} />
      <GuideSection copy={copy.linear} id="linear-teams-across-several-boards" tags={tags} />
      <GuideSection copy={copy.remove} id="remove-a-source" tags={tags} />
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
