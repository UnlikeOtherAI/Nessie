import type { BuiltinToolDefinition } from './builtin-tools-types.js'
import { WIREFRAME_TOOL_DEFINITIONS } from './builtin-wireframe-tools.js'
import { DOCUMENT_READ_CONTROL_DESCRIPTION, DOCUMENT_READ_CONTROL_PROPERTIES } from './builtin-document-controls.js'
import { REPEAT_READ_FRESH_PROPERTY, repeatReadSentence } from './builtin-repeat-reads.js'

// Read-only knowledge-base discovery tools shared by every agent (not gated
// behind personalAssistantOnly): search, read a single page's full content,
// and list spaces/page trees. All access is re-checked against the caller's
// own SpaceViewer inside the handlers — these definitions only describe the
// schema, never bypass access.
export const KB_SEARCH_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_search',
  category: 'knowledge',
  summary: 'Search accessible knowledge pages by semantic and keyword matching.',
  label: 'KB Search',
  description:
    'Search the knowledge base (hybrid semantic + keyword). Returns compact ' +
    'hits; use kb_page_read for full content. Without scope filters this searches accessible spaces; ' +
    'listing those spaces does not broaden the search. For a missing named document, use a focused ' +
    'query and at most one useful alternate. If neither finds it, report that you could not find it in ' +
    'the searched sources and ask for a link or location. Continue searching only with a concrete new ' +
    'lead from the results or the person. A search miss does not prove that the document does not exist.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The search query' },
      present: { type: 'boolean', description: 'Show these documents as a list the person can open in chat.' },
      publishedOnly: { type: 'boolean', description: 'Search published versions without consuming pending draft metadata.' },
      spaceId: {
        type: 'string',
        description: 'Optional knowledge-base space id to scope the search to',
      },
      projectId: {
        type: 'string',
        description: 'Optional project id to scope the search to',
      },
      taskId: {
        type: 'string',
        description: 'Optional ticket (task) id — restricts results to documents bound to this ticket',
      },
      limit: {
        type: 'integer',
        description: 'Maximum number of hits to return (1-8, default 5)',
        minimum: 1,
        maximum: 8,
      },
    },
    required: ['query'],
  },
  safe: true,
}

export const KB_PAGE_READ_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_page_read',
  category: 'knowledge',
  summary: 'Read one exact knowledge-page version, with bounded continuation.',
  label: 'KB Page Read',
  description:
    "Read a knowledge page's text. Returns versionId, draftRevision and nextOffset when more text remains; "
    + 'pass all three back to continue without mixing revisions. Defaults to the published version when '
    + 'available. Before editing Markdown, read any different latestVersionId explicitly as versionId. '
    + 'Publication retains source restrictions; a person can share the published body via Let <project> read '
    + 'this. Agents cannot approve this release. Native pages use offset and limit (omit action, section, '
    + 'query, question, researchId and retry); section controls apply only to pages with an uploaded file.'
    + DOCUMENT_READ_CONTROL_DESCRIPTION + repeatReadSentence('Reading the same exact versionId'),
  parameters: {
    type: 'object',
    properties: {
      pageId: { type: 'string', description: 'Knowledge-base page id' },
      ...REPEAT_READ_FRESH_PROPERTY,
      ...DOCUMENT_READ_CONTROL_PROPERTIES,
      publishedOnly: { type: 'boolean', description: 'Read only the published version and its caption, without draft metadata.' },
      versionId: { type: 'string', description: 'Exact version to continue reading; omit on the first call' },
      draftRevision: { type: 'integer', minimum: 0, description: 'Draft revision from the first read when continuing.' },
      offset: {
        type: 'integer',
        description: 'Character offset within the exact version (default 0)',
        minimum: 0,
      },
      limit: {
        type: 'integer',
        description: 'Maximum characters to return (1-20000, default 12000)',
        minimum: 1,
        maximum: 20000,
      },
    },
    required: ['pageId'],
  },
  safe: true,
}

/**
 * Who is in a document right now — the agent's view of the participant strip
 * a person sees at the top of the page. A tool rather than injected context:
 * presence matters at one moment, before writing into a page somebody is in.
 * docs/standards/collaboration-presence.md
 */
export const KB_PAGE_PRESENCE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_page_presence',
  category: 'knowledge',
  label: 'Who is in a document',
  summary: 'List who is in a document or spreadsheet now, and where each one is.',
  description:
    'Call before editing a page somebody may be working in. Returns one line per participant: name, '
    + 'person or agent, and their location (section, sheet and cells) as text. Nothing is stored; the '
    + 'answer is who announced themselves within the last moment.',
  parameters: {
    type: 'object',
    properties: {
      pageId: { type: 'string', description: 'Knowledge-base page id' },
    },
    required: ['pageId'],
  },
  safe: true,
}

export const KB_WORKBOOK_READ_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_workbook_read', category: 'knowledge', label: 'KB Workbook Read', safe: true,
  summary: 'Read selected original Excel rows without importing the workbook.',
  description: 'Read a saved original XLSX file through the Documents preview reader. Omit columns to discover '
    + 'worksheet/header names only; no data cells are returned until you explicitly choose columns. '
    + 'Choose only fields needed for the task; do not select credentials or token-bearing links. '
    + 'Pass the returned versionId and worksheet on subsequent calls. Each row comes back with its Excel row '
    + '`number`, which counts the header row; when you cite or save a row, copy that number from the result '
    + 'beside the row\'s own key value instead of working it out. '
    + 'This reads literal/cached values, never evaluates formulas or follows cell links.',
  parameters: {
    type: 'object', required: ['pageId'], properties: {
      pageId: { type: 'string', description: 'Documents page id of the original XLSX file.' },
      versionId: { type: 'string', description: 'Exact saved version. Omit only on the first call to pin the latest.' },
      worksheet: { type: 'string', description: 'Exact worksheet name; omitted discovery starts at the first sheet.' },
      headerRow: { type: 'integer', minimum: 1, maximum: 1048576,
        description: 'Excel row containing field names (default 1).' },
      firstRow: { type: 'integer', minimum: 1, maximum: 1048576,
        description: 'Original one-based Excel row (default 1).' },
      limit: { type: 'integer', minimum: 1, maximum: 25, description: 'Maximum original rows to read (default 5).' },
      columns: { type: 'array', minItems: 1, maxItems: 16,
        items: { anyOf: [{ type: 'string' }, { type: 'integer', minimum: 1, maximum: 512 }] },
        description: 'Explicit exact header names or one-based indices, up to 16. Omit for header discovery only.' },
    },
  },
}

export const KB_PAGE_DIFF_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_page_diff',
  category: 'knowledge',
  summary: 'Show what changed in a knowledge page between two of its versions.',
  label: 'KB Page Diff',
  description:
    'What changed in a knowledge page between two versions, as line-diff hunks (- removed, + added), '
    + 'at most 12000 characters. A document-change wake names the pageId and both versionIds; read the '
    + 'change with this before you act on it. Without version ids, list them with kb_page_versions.',
  parameters: {
    type: 'object',
    properties: {
      pageId: { type: 'string', description: 'Knowledge-base page id' },
      fromVersionId: { type: 'string', description: 'The older version, the one the change starts from' },
      toVersionId: { type: 'string', description: 'The newer version, the one the change ends at' },
    },
    required: ['pageId', 'fromVersionId', 'toVersionId'],
  },
  safe: true,
}

/**
 * The history a person opens beside a document, for an agent asked what
 * changed and when. It is how a run finds the two `versionId`s `kb_page_diff`
 * compares (docs/standards/agent-documents.md).
 */
export const KB_PAGE_VERSIONS_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_page_versions',
  category: 'knowledge',
  summary: 'List a document\'s saved versions, newest first: when and by whom it changed.',
  label: 'Document version history',
  description:
    "List a document's saved versions, newest first, 50 per call. Use it to see when and by whom a document "
    + 'changed, or to find an earlier version. Each line gives versionId, versionNumber, time, author and the '
    + 'name given to the change. Pass the returned cursor for older versions. Compare two with '
    + 'kb_page_diff(pageId, fromVersionId, toVersionId); read one with kb_page_read(pageId, versionId).',
  parameters: {
    type: 'object',
    properties: {
      pageId: { type: 'string', description: 'Knowledge-base page id' },
      cursor: { type: 'string', description: 'nextCursor from the previous call, for older versions' },
    },
    required: ['pageId'],
  },
  safe: true,
}

export const KB_LIST_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_list',
  category: 'knowledge',
  summary: 'List knowledge spaces, page trees, or task documents you can access.',
  label: 'KB List',
  description:
    'List knowledge spaces you can access, the page tree of one space, or the ' +
    'documents filed under a ticket.',
  parameters: {
    type: 'object',
    properties: {
      publishedOnly: { type: 'boolean', description: 'List published documents only; omit pending drafts and their metadata.' },
      spaceId: {
        type: 'string',
        description:
          'When set, list the page tree of this space; omit to list spaces instead',
      },
      taskId: {
        type: 'string',
        description:
          'When set, list the documents bound to this ticket (task) instead of a space tree',
      },
    },
  },
  safe: true,
}

// Write tools: agents may draft, file, and request publication of knowledge
// pages, but never publish directly (see api/src/routes/knowledge-base.ts —
// the publish endpoint rejects agent actors). All three are unsafe (require
// approval-gated tool-call confirmation) since they mutate the knowledge base,
// even though the mutation itself only ever produces a draft.
export const KB_DRAFT_WRITE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_draft_write',
  category: 'knowledge',
  summary: 'Amend an existing rich-text page with a draft version, or create a new page.',
  label: 'KB Draft Write',
  description:
    'Amend an existing rich-text knowledge page (kind=document) by supplying its pageId and complete revised HTML body. '
    + 'Read the existing page first and preserve its identity; this saves to the page’s active draft. '
    + 'For a project amendment, pass its publishedVersionId as baseVersionId and write only the revised body; '
    + 'Replacing an existing draft requires reading it and supplying its page revision as expectedRevision. '
    + 'Omit pageId only to create a new page. Drafts only — a human reviews and publishes.',
  parameters: {
    type: 'object',
    properties: {
      spaceId: {
        type: 'string',
        description: 'Knowledge-base space id to create the page in (required when creating a new page)',
      },
      pageId: {
        type: 'string',
        description:
          'Existing page id — when set, edits the active draft of this page instead of creating a new one',
      },
      baseVersionId: {
        type: 'string',
        description: 'Current publishedVersionId to amend. Requires pageId; body only, no title/summary/labels edits.',
      },
      expectedRevision: { type: 'integer', minimum: 0, description: 'Page revision from the read you are editing.' },
      title: { type: 'string', description: 'Page title (required when creating a new page)' },
      body: { type: 'string', description: 'Draft body as an HTML string' },
      summary: { type: 'string', description: 'Optional short summary of the page' },
      labels: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional labels for the page (max 16)',
        maxItems: 16,
      },
      parentPageId: {
        type: 'string',
        description: 'Optional parent page id to nest this page under (new pages only)',
      },
      taskId: {
        type: 'string',
        description:
          'Optional ticket (task) id to bind a new page to (new pages only — ignored when ' +
          'adding a version to an existing page via pageId)',
      },
      changeComment: {
        type: 'string',
        description: 'Optional short note describing this draft/version',
      },
    },
    required: ['body'],
  },
  safe: false,
}

/**
 * The tool id is referenced by the worker's document-stream recorder, which
 * decides from the streaming tool name alone whether to open a live document
 * session. Keep them in one place so the two can never drift.
 */
export const KB_DOCUMENT_COMPOSE_TOOL_ID = 'kb_document_compose'

// Writes a markdown file rather than a rich-text page: the artifact is the .md
// itself, so nothing here converts to HTML. Arguments are ordered
// location-then-body deliberately — models emit them in schema order, which
// lets the live popup show the title and destination while the body is still
// arriving.
export const KB_DOCUMENT_COMPOSE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: KB_DOCUMENT_COMPOSE_TOOL_ID,
  category: 'knowledge',
  summary: 'Live-write a complete markdown document as a new knowledge-base file.',
  label: 'KB Document Compose',
  description:
    'Create a new Markdown document as a .md file in the knowledge base. This does not amend an existing page. '
    + 'For an existing rich-text page (kind=document), use kb_draft_write with its pageId if that tool is enabled. '
    + 'Agree the destination with the person first (use kb_list to resolve names to ids). '
    + 'The person watches the document appear live as you write it, so put the finished '
    + 'document in `markdown` with no preamble, commentary, or wrapper fences.',
  parameters: {
    type: 'object',
    properties: {
      spaceId: {
        type: 'string',
        description: 'Knowledge-base space id to save the document in',
      },
      parentPageId: {
        type: 'string',
        description: 'Optional folder/page id to nest the document under',
      },
      title: {
        type: 'string',
        description: 'Document title. The saved file is named "<title>.md".',
      },
      summary: { type: 'string', description: 'Optional one-line summary' },
      labels: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional labels (max 16)',
        maxItems: 16,
      },
      taskId: { type: 'string', description: 'Optional ticket id to bind the document to' },
      changeComment: { type: 'string', description: 'Optional note describing this document' },
      markdown: {
        type: 'string',
        description: 'The complete document body, in GitHub-flavored markdown',
      },
    },
    required: ['spaceId', 'title', 'markdown'],
  },
  safe: false,
}

export const KB_DOCUMENT_EDIT_TOOL_ID = 'kb_document_edit'

// Targeted edits rather than a rewrite: the person watches each change land in
// place in the existing document, and only the changed passages are generated.
export const KB_DOCUMENT_EDIT_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: KB_DOCUMENT_EDIT_TOOL_ID,
  category: 'knowledge',
  summary: 'Apply targeted exact-match edits to an existing markdown document.',
  label: 'KB Document Edit',
  description:
    'Change parts of an existing markdown document in place. Prefer this over rewriting: '
    + 'give only the passages that change. Each edit finds an exact snippet of the current '
    + 'document and replaces it, so `find` must match the file exactly once — include '
    + 'enough surrounding text to be unambiguous. An empty `replace` deletes the snippet. '
    + 'The person watches each change appear where it belongs, so edit in document order.',
  parameters: {
    type: 'object',
    properties: {
      pageId: { type: 'string', description: 'Id of the .md document page to edit' },
      baseVersionId: {
        type: 'string',
        description: 'Required versionId from kb_page_read. If latestVersionId differs, read it explicitly with '
          + 'kb_page_read(pageId, versionId=latestVersionId) and reconcile before editing. Stale edits are refused.',
      },
      baseDraftRevision: { type: 'integer', minimum: 0, description: 'draftRevision from kb_page_read.' },
      changeComment: {
        type: 'string',
        description: 'Optional short note describing this revision',
      },
      edits: {
        type: 'array',
        description: 'Edits to apply, in document order',
        items: {
          type: 'object',
          properties: {
            find: {
              type: 'string',
              description:
                'Exact snippet of the current document to replace. Must occur exactly once.',
            },
            replace: {
              type: 'string',
              description: 'Replacement text. Empty string deletes the snippet.',
            },
          },
          required: ['find', 'replace'],
        },
        maxItems: 40,
      },
    },
    required: ['pageId', 'baseVersionId', 'edits'],
  },
  safe: false,
}

export const KB_FOLDER_CREATE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_folder_create', category: 'knowledge', label: 'Create Documents Folder',
  summary: 'Create or reuse one named Documents folder.',
  description: 'Create one folder inside an accessible Documents space or parent folder. Reuses the exact same '
    + 'live folder name in that parent on retries. Resolve space and parent ids with kb_list; supply one folder '
    + 'name, not a path. Returns pageId to use as parentPageId in kb_document_compose. '
    + 'Do not pre-create empty folders for tickets, agents or planned work. Create a folder only when the person '
    + 'explicitly asks for one or when filing actual documents into it. '
    + 'Conflicting files or duplicate folders require resolution in Documents.',
  parameters: { type: 'object', properties: {
    spaceId: { type: 'string', description: 'Documents space id' },
    parentPageId: { type: 'string', description: 'Optional existing parent folder id; omitted means space root' },
    title: { type: 'string', minLength: 1, maxLength: 200, description: 'One folder name without path separators' },
  }, required: ['spaceId', 'title'] },
  safe: false,
}

export const KB_FILE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_file',
  category: 'knowledge',
  summary: 'Move, rename, or relabel a knowledge-base draft.',
  label: 'KB File',
  description: 'File a draft: move it in the tree, rename it, or set labels.',
  parameters: {
    type: 'object',
    properties: {
      pageId: { type: 'string', description: 'Knowledge-base page id' },
      parentPageId: {
        type: 'string',
        description: 'New parent page id to move this page under; pass null to move it to the space root',
      },
      position: { type: 'integer', description: 'New sort position among its new siblings' },
      title: { type: 'string', description: 'New title' },
      labels: {
        type: 'array',
        items: { type: 'string' },
        description: 'Replacement label set (max 16)',
        maxItems: 16,
      },
    },
    required: ['pageId'],
  },
  safe: false,
}

export const KB_PUBLISH_REQUEST_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_publish_request',
  category: 'knowledge',
  summary: 'Request human review and publication of a knowledge-page draft.',
  label: 'KB Publish Request',
  description: 'Request human review + publication of a draft page you wrote.',
  parameters: {
    type: 'object',
    properties: {
      pageId: { type: 'string', description: 'Knowledge-base page id' },
      reason: { type: 'string', description: 'Optional short justification shown to the reviewer' },
      publishedOnly: {
        type: 'boolean',
        description: 'Review a published-base amendment without consuming unrelated private page metadata or history.',
      },
    },
    required: ['pageId'],
  },
  safe: false,
}

export const KB_PAGE_ACTIVITY_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'kb_page_activity',
  category: 'knowledge',
  summary: 'Read what changed on a knowledge page and who changed it.',
  label: 'KB Page Activity',
  description:
    'List a document’s changes, newest first, each with who made it and when: every saved version (with its number '
    + 'and what its author called the save), and its renames, moves, archiving, restoring and publishing. It holds no '
    + 'document text: read a version with kb_page_read. Saved versions stay for as long as the document exists; the '
    + 'other changes are kept for a limited time, and the last line says from which date on it can answer. Pass its '
    + 'before back for older changes.',
  parameters: {
    type: 'object',
    properties: {
      pageId: { type: 'string', description: 'Knowledge-base page id' },
      before: { type: 'string', description: 'The before value the last page ended with' },
      limit: { type: 'integer', description: 'Changes to return (1-50, default 20)', minimum: 1, maximum: 50 },
    },
    required: ['pageId'],
  },
  safe: true,
}

export const KB_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  ...WIREFRAME_TOOL_DEFINITIONS,
  KB_SEARCH_TOOL_DEFINITION,
  KB_PAGE_READ_TOOL_DEFINITION,
  KB_PAGE_PRESENCE_TOOL_DEFINITION,
  KB_WORKBOOK_READ_TOOL_DEFINITION,
  KB_PAGE_DIFF_TOOL_DEFINITION,
  KB_PAGE_VERSIONS_TOOL_DEFINITION,
  KB_PAGE_ACTIVITY_TOOL_DEFINITION,
  KB_LIST_TOOL_DEFINITION,
  KB_DRAFT_WRITE_TOOL_DEFINITION,
  KB_DOCUMENT_COMPOSE_TOOL_DEFINITION,
  KB_DOCUMENT_EDIT_TOOL_DEFINITION,
  KB_FOLDER_CREATE_TOOL_DEFINITION,
  KB_FILE_TOOL_DEFINITION,
  KB_PUBLISH_REQUEST_TOOL_DEFINITION,
]
