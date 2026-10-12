import type { KnowledgePageRecord, KnowledgeVersionRecord } from '../../src/facades/knowledge/hooks'

const date = '2026-10-12T09:30:00Z'
export const version = (pageId: string, body: string, versionNumber = 2): KnowledgeVersionRecord => ({
  attachmentId: null, authorId: 'platform-reviewer', authorType: 'user', body, bodyRef: null,
  changeComment: versionNumber === 2 ? 'Explain when to use this skill and the safe next step.' : 'First published guide.',
  createdAt: date, id: `${pageId}-v${versionNumber}`, pageId, policyChainTrace: [],
  sourceContentHash: null, sourceRef: 'platform-skill', versionNumber, visibilityReason: 'platform-superuser',
})

export const row = (
  id: string, title: string, parentPageId: string | null, body?: string,
): KnowledgePageRecord => ({
  createdAt: date, id, kind: body === undefined ? 'folder' : 'document', labels: [],
  latestVersion: body === undefined ? null : version(id, body), metadata: null, parentPageId,
  policyChainTrace: [], position: 0, publishedVersion: body === undefined ? null : version(id, body, 1),
  publishedVersionId: body === undefined ? null : `${id}-v1`, sourceRef: 'platform-skill', spaceId: 'platform',
  status: 'published', summary: null, title, updatedAt: date, visibilityReason: 'platform-superuser',
})

export const BROWSER_BODY = `# Browser automation

Use this skill when a task needs a real browser: opening a website, reading its current content, or completing an action the user requested.

## Start with the page

1. Read the browser instructions and inspect the page before interacting.
2. Use the page's visible controls and verify the result after each action.
3. Keep credentials out of messages, screenshots and stored guidance.

## Confirm the outcome

Report what changed and include the page that shows the result. A clicked button alone does not prove completion.

See the [browser reference](references/browser.md) for the detailed interaction contract.`

export const CLIENTS_BODY = `# Working with Clients

Use this skill to manage customer conversations and customer records in Nessie.

## Find the right customer

Open Clients and use the existing customer or conversation. Confirm the selected team before reading or changing a record.

## Reply and follow up

Read the conversation before drafting. Send a reply only when the user authorized it. Use a follow-up reminder when they ask to check back later.

## Verify changes

Confirm the saved record or sent message in its owning surface and give the user a short, concrete result.`

export const SEED = [
  row('browser-category', 'Browser', null),
  row('product-category', 'Product guidance', null),
  row('authoring-category', 'Authoring', null),
  row('browser', 'Browser automation', 'browser-category'),
  row('browser-guide', 'SKILL.md', 'browser', BROWSER_BODY),
  row('browser-references', 'references', 'browser'),
  row('browser-reference', 'browser.md', 'browser-references', '# Browser reference\n\nInspect the page before each action. Prefer stable accessible names and confirm visible outcomes.'),
  row('clients', 'Working with Clients', 'product-category'),
  row('clients-guide', 'SKILL.md', 'clients', CLIENTS_BODY),
]
