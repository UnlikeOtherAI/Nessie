import type { KnowledgeProvider, SpaceViewer } from '@nessie/knowledge'

import { WebsiteChatError } from './errors.js'

/*
 * "Answers from these folders": the knowledge spaces a website chat's agent
 * may read for a visitor. What a manager may pick is the existing spaces list
 * (`listSpaces` under the caller's viewer, which is bounded by the selected
 * team) narrowed to the folders shared with the whole team — `team` or
 * `organization` visibility — and not restricted: never a project's, a
 * channel's or a private folder, an agent's own documents home, the caller's
 * personal space or a restricted folder, which no agent reads. Listing one is
 * what lets the channel's agent read it on a visitor's wake, and only then;
 * its content is the team's, so the channel's existing disclosure rule covers
 * the answers. There is no second permission model: the list is the rule, and
 * a pick outside it is refused
 * (docs/plans/2026-10-16-website-chat/api.md → Admin routes).
 */

/** The visibilities whose folders a website chat may answer from. */
export const WEBSITE_CHAT_FOLDER_VISIBILITIES: ReadonlySet<string> = new Set(['team', 'organization'])

export type WebsiteChatFolderCandidate = { spaceId: string; name: string; visibility: string }

const PAGE_SIZE = 100

export const listWebsiteChatFolderCandidates = async (
  provider: KnowledgeProvider,
  input: { organizationId: string; viewer: SpaceViewer },
): Promise<WebsiteChatFolderCandidate[]> => {
  const folders: WebsiteChatFolderCandidate[] = []
  let cursor: string | undefined
  for (;;) {
    const page = await provider.listSpaces({
      organizationId: input.organizationId,
      viewer: input.viewer,
      excludeAgentOwned: true,
      includePersonal: false,
      limit: PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    })
    for (const space of page.data) {
      // Every stored space has a visibility; the provider's record type leaves it optional.
      if (space.visibility && WEBSITE_CHAT_FOLDER_VISIBILITIES.has(space.visibility)
        && space.sensitivityTier !== 'restricted') {
        folders.push({ spaceId: space.id, name: space.name, visibility: space.visibility })
      }
    }
    if (!page.meta.hasMore || !page.meta.cursor) break
    cursor = page.meta.cursor
  }
  return folders.sort((a, b) => a.name.localeCompare(b.name) || a.spaceId.localeCompare(b.spaceId))
}

/**
 * The picked folders, in the order picked and each once, when every one is a
 * folder the caller may offer; otherwise the refusal, which never says whether
 * a refused id exists elsewhere.
 */
export const admitWebsiteChatAnswerSources = async (
  provider: KnowledgeProvider,
  input: { organizationId: string; viewer: SpaceViewer; spaceIds: readonly string[] },
): Promise<string[]> => {
  const picked = [...new Set(input.spaceIds)]
  if (picked.length === 0) return []
  const offered = new Set((await listWebsiteChatFolderCandidates(provider, input)).map((folder) => folder.spaceId))
  if (picked.some((spaceId) => !offered.has(spaceId))) {
    throw new WebsiteChatError(409, 'FOLDER_NOT_AVAILABLE', 'Choose folders your whole team can read')
  }
  return picked
}
