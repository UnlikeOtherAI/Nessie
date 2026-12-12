# Knowledge selection ownership

The existing Documents Finder serves Knowledge, project Docs and an agent's
embedded Docs. Route identity belongs to the navigation registry; selection
within that owner uses the existing Knowledge navigation state machine.

| Selection | Authority | Synchronization and lifetime |
| --- | --- | --- |
| Knowledge space, agent root, Latest, Shared with me, product view | URL on full Knowledge routes | `useKnowledgeRouteSelection` restores the address into the retained workspace; covered layers do not select another route |
| Folder ancestry and open document on Knowledge/project Docs | Canonical `/items/` URL plus entitled page ancestry | `useKnowledgeDocumentRoute` resolves current parents, corrects moved-document links with replacement, and clears the reader on Back to the directory |
| Project Docs initial space | Project's existing canonical Documents read | Used only before the caller explicitly selects another space; a route's `spaceId` wins |
| Embedded agent Docs space | Owning surface's `spaceId` prop | Fixed scope; unrelated Knowledge addresses cannot replace the embedded selection |
| Embedded folder/document selection | `useKnowledgeNavigation` | Local to the retained scoped mount; no global Finder URL is written |
| Editor, history dialog and space settings | Feature state and existing draft owner | Transient overlays remain local; draft identity and save/recovery contracts are unchanged |
| Legacy page lookup and query intents | Existing consumed-intent contract | Resolved once per arrival, then replaced by the canonical item URL |

There is one URL-to-selection synchronization hook. Routed pages compose the
workspace and tabs; they do not restore a second selection. Local selection
is deliberate: it holds retained workspace and embedded-state lifetime, not a
second address authority. Do not put editor or history-dialog state into the
URL merely to eliminate local hooks.

The local-only `test:ui:admin-architecture` gate characterizes cold space links,
reload, Back/Forward, project and agent roots and fixed embedded state. The
navigation browser journeys additionally exercise real retained layers,
folder/document Back and cross-navigation. See
[focused verification](../../testing/focused-gates.md).

The folder header's Select documents doorway opens one shared, transient checkbox
picker in every Finder view. Its selection belongs to that folder and closes
when the folder or space changes; it does not write navigation state. Download,
Move and Delete share the existing page-action and dialog owners. See
[bulk document actions](../../testing/documents-bulk-actions.md).
