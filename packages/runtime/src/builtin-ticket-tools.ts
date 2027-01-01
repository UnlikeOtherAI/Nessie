import {
  TICKET_PUBLICATION_FILE_MAX,
  TaskStatusSchema,
  createTicketFieldsFor,
  updateTicketFieldsFor,
  updateTicketTargetIdField,
  type CreateTicketWireField,
  type UpdateTicketWireField,
} from '@nessie/schemas'

import { parametersOf } from './builtin-tool-parameters.js'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const STATUS_FILTER = {
  type: 'string', enum: TaskStatusSchema.options,
  description: 'Omit to include all statuses. Use the status value, even when a board column has a different name.',
} as const
const UUID = { type: 'string', description: 'The UUID returned by a resolving tool.' } as const
// Optional on every tool a shared agent can be lent: it is lent them only in
// its own project channel, where the project is already known, and it holds no
// project_list to resolve one with. One definition serves both callers, so the
// description says which one may omit it: the Personal Assistant works across
// projects and is never defaulted (`ticketProjectIdFor`), not even in a
// project channel it has joined.
const PROJECT_ID = { type: 'string', description: 'The project’s UUID. An agent working in its own project channel omits it and gets that channel’s project. The Personal Assistant always names it, from project_list.' } as const
const LABEL_IDS = { type: 'array', items: { type: 'string' }, description: 'The ticket’s whole label set, as label UUIDs of the ticket’s board from ticket_labels_read; an empty list clears it.' } as const
// What the ticket is on its board (Bug, Feature, …): a typeId of that board from ticket_board_read.
const TYPE_ID = { type: 'string', description: 'What the ticket is (Bug, Feature, …): a typeId of the ticket’s board, from ticket_board_read.' } as const
// The epic a ticket sits in: a ticket of the same board whose type ticket_board_read marks epic.
const PARENT_TICKET_ID = { type: 'string', description: 'An epic on the same board — a ticket whose type ticket_board_read marks epic; the ticket becomes one of its tickets.' } as const
// Showing the person the tickets a read found, as the board draws them. The
// card holds only ids and each reader sees the rows their own access allows.
const PRESENT = { type: 'boolean', description: 'Also post the tickets this call returns into the conversation as a ticket list the person can page through and open, drawn as the board draws them. Default false — you get the tickets either way; set it when the person should see the tickets themselves rather than your summary of them.' } as const
const MARKDOWN = 'Ticket descriptions (detail) and comments are Markdown. To show an image inline, upload it with attachment_upload, attach it with ticket_attachment_add, and write ![alt](/api/attachments/<attachmentId>).'

/**
 * What each `ticket_create` argument means to a model. The words are this
 * tool's own; the fields are the one input schema's (`createTicketFields` in
 * `@nessie/schemas`), so a description for a name that is not an argument does
 * not compile, and `parametersOf` derives the schema from the same shape.
 */
const TICKET_CREATE_DESCRIPTIONS = {
  projectId: PROJECT_ID.description,
  boardId: UUID.description,
  dueDate: 'ISO date or timestamp.',
  assigneeUserId: UUID.description,
  assigneeAgentId: UUID.description,
  labelIds: LABEL_IDS.description,
  typeId: TYPE_ID.description,
  parentTicketId: PARENT_TICKET_ID.description,
  dependsOnTaskIds: 'The ids of the tickets the new ticket waits for, as ticket_search returns them.',
  parentTaskId: 'The same epic as parentTicketId, under the name the REST API uses. Send one of the two.',
  ownerUserId: 'The person who answers for the ticket, as a person’s UUID from ticket_people_read. Absent leaves it with no owner.',
  iterationId: 'A sprint of the project, by its iteration UUID. ticket_read shows the iterationId of a ticket that is already in one.',
  storyPoints: 'The ticket’s size in story points: a whole number, 0 or more.',
  attachmentIds: 'Files this conversation uploaded with attachment_upload and has not yet sent or attached. They become the ticket’s files as the ticket is created.',
} satisfies Partial<Record<CreateTicketWireField, string>>

const TICKET_UPDATE_DESCRIPTIONS = {
  dueDate: 'ISO date or timestamp, or null to clear.',
  labelIds: LABEL_IDS.description,
  typeId: `${TYPE_ID.description} Null clears it.`,
  parentTicketId: `${PARENT_TICKET_ID.description} Null takes the ticket out of its epic.`,
  parentTaskId: 'The same epic as parentTicketId, under the name the REST API uses. Send one of the two.',
  storyPoints: 'The ticket’s size in story points: a whole number (0 or more), or null to clear.',
  fieldValues: 'Custom field values keyed by the field UUID from ticket_fields_read. A value of null clears that field.',
} satisfies Partial<Record<UpdateTicketWireField, string>>

/**
 * Project ticket operations for a person's delegated Personal Assistant.
 * There is deliberately no hard delete: the board's reversible equivalent is
 * `ticket_transition` to `cancelled`, followed by `inbox` to restore it.
 */
export const TICKET_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: 'ticket_list', category: 'projects', label: 'List Tickets', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'List tickets in one project.', safe: true,
    description: 'List up to 200 tickets in one project. Omit status to include all statuses. A partial list cannot rule out duplicates. needsAttention true returns only the tickets In progress that are not moving, longest standing first, each with the reason Nessie recorded: a person has to answer, a ticket it depends on is not finished, its pull request merged, its agent stopped or never started, nothing is running or planned, or nothing happened for days. The reason is a fact about the records, not a verdict: read the ticket and its comments, then decide whether it is really stuck and do what resolves it, or tell the person what only they can do.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, status: STATUS_FILTER, needsAttention: { type: 'boolean', description: 'Only tickets In progress that are not moving, with why. Use it to check on work under way.' }, present: PRESENT }, required: [] },
  },
  {
    id: 'ticket_search', category: 'projects', label: 'Search Tickets', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Find tickets by key or text. Shared agents search only the channel’s project.', safe: true,
    description: 'Search tickets by text and narrow by project, board, status, priority or assignee. Text finds every ticket whose title, purpose, detail, comments or custom field values match any of its words, each as the start of a word and in any language, or the ticket a pasted ticketId, a ticket number or key (42 or ERP-42) or a provider key names. Use assigneeUserId for a colleague; use unmappedAssignee for somebody who works in Jira, Linear, Trello or GitHub but has no Nessie account — resolve them with ticket_people_read. typeId, isEpic and parentTicketId narrow by what a ticket is: a typeId from ticket_board_read (none for untyped), isEpic true for epics or false for every other ticket, and parentTicketId for an epic’s own tickets (none for tickets in no epic). Shared agents search only this channel’s project. The Personal Assistant can search across accessible projects.',
    parameters: { type: 'object', properties: { text: { type: 'string', description: 'Words, ticketId, ticket number or key such as ERP-42, or exact provider key. Omit to list by filter alone.' }, projectId: { type: 'string', description: 'An agent working in its own project channel omits it and searches only that project. The Personal Assistant may omit it to search all accessible projects.' }, boardId: UUID, status: STATUS_FILTER, priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] }, assigneeUserId: UUID, unmappedAssignee: { type: 'string', description: 'A provider person with no Nessie account, by the externalUserId or displayName from ticket_people_read.' }, unassigned: { type: 'boolean', description: 'Only tickets nobody at all is on.' }, typeId: { type: 'string', description: 'A typeId from ticket_board_read, or none for tickets with no type.' }, isEpic: { type: 'boolean', description: 'true: epics only; false: every ticket that is not an epic.' }, parentTicketId: { type: 'string', description: 'An epic’s ticketId to list its tickets, or none for tickets in no epic.' }, includeArchived: { type: 'boolean' }, limit: { type: 'integer', description: 'Up to 200; 50 by default.' }, present: PRESENT }, required: [] },
  },
  {
    id: 'ticket_search_remote', category: 'projects', label: 'Search Provider Tickets', personalAssistantOnly: true,
    summary: 'Search connected Jira, Linear, Trello and GitHub live.', safe: true,
    description: 'Search the connected Jira, Linear, Trello and GitHub sources directly, for work Nessie has not mirrored — an item outside the sync window, in a state the board does not map, or newer than the last sync. Use ticket_search first: it covers everything already mirrored and is what you can act on. Results say which items exist in Nessie and which do not; an item that does not cannot be updated, moved or assigned until it syncs.',
    parameters: { type: 'object', properties: { text: { type: 'string', description: 'Words to search the provider for.' }, projectId: UUID, limit: { type: 'integer', description: 'Up to 25.' } }, required: ['text'] },
  },
  {
    id: 'ticket_people_read', category: 'projects', label: 'Read Ticket People', personalAssistantOnly: true,
    summary: 'List who can hold a ticket, mapped or not.', safe: true,
    description: 'List the people tickets can be attributed to: colleagues with a Nessie account, and the Jira, Linear, Trello or GitHub users a mirrored ticket names that Nessie has no account for. Use it to turn a name into the assigneeUserId or unmappedAssignee that ticket_search takes.',
    parameters: { type: 'object', properties: { projectId: UUID }, required: [] },
  },
  {
    id: 'ticket_read', category: 'projects', label: 'Read Ticket', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Read one ticket after resolving its ID.', safe: true,
    description: `Read a ticket by ID from ticket_list or, when available, ticket_search. Returns its key, full detail, type, the tickets it depends on and those that depend on it, its linked pull requests and whether each is open, merged or closed, assignment, labels, origin, linked document pageIds you can read, file and comment counts (ticket_attachment_list and ticket_comment_list) and Eval progress (ticket_evals_read). ${MARKDOWN}`,
    parameters: { type: 'object', properties: { ticketId: UUID }, required: ['ticketId'] },
  },
  {
    id: 'ticket_checklist_read', category: 'projects', label: 'Checklist', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Checklist: read a ticket’s ordered steps, completion and results.', safe: true,
    description: 'Checklist belongs to the ticket and follows ticket access. Read stable step keys before editing. Ticket read grants include this operation; private agent to-dos and templates are separate.',
    parameters: { type: 'object', properties: { ticketId: UUID }, required: ['ticketId'] },
  },
  {
    id: 'ticket_research_ready', category: 'projects', label: 'Hand over research',
    personalAssistantOnly: true, projectDelegatedOnly: true, safe: false,
    summary: 'Complete sponsored board research after saved CRM and dossier readback.',
    description: 'Only for explicitly sponsored serial board work. Finish the research Checklist with evidence; '
      + 'read back CRM records and the full saved dossier with its draft revision, and use ticket_move to place this ticket in the '
      + 'configured Review column first. This records the evidence handoff to the exact coordinator and '
      + 'releases the next company only after the handoff is accepted. A reply, To-do or inference ending '
      + 'does not finish research. Uncertain CRM effects must be reconciled first. This never sends mail.',
    parameters: { type: 'object', properties: { ticketId: UUID, dossierPageId: UUID, dossierVersionId: UUID,
      dossierDraftRevision: { type: 'integer', minimum: 0 },
      crmReadbackEffectIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
      crmReferences: { type: 'array', minItems: 1, items: { type: 'object', properties: { readbackEffectId: UUID,
        recordId: { type: 'string' }, dossierLinkId: { type: 'string' }, recordUrl: { type: 'string' } },
      required: ['readbackEffectId', 'recordId', 'dossierLinkId', 'recordUrl'] } },
      sourceLinks: { type: 'array', items: { type: 'string' }, minItems: 1 },
      disposition: { type: 'string', enum: ['contact', 'defer', 'reject'] }, reason: { type: 'string' } },
    required: ['ticketId', 'dossierPageId', 'dossierVersionId', 'crmReadbackEffectIds', 'crmReferences', 'sourceLinks', 'disposition', 'reason'] },
  },
  {
    id: 'ticket_checklist_apply', category: 'projects', label: 'Checklist — Create', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Checklist: create a task-owned checklist from a title and ordered steps.', safe: false,
    description: 'Create the ticket’s checklist directly. Steps take title and optional instructions. Refuses if a checklist already exists: read and edit it instead. Ticket write grants include Checklist; no agent template is read.',
    parameters: { type: 'object', properties: { ticketId: UUID, title: { type: 'string', maxLength: 500 }, steps: { type: 'array', maxItems: 200, items: { type: 'object', properties: { title: { type: 'string', maxLength: 500 }, instructions: { type: 'string', maxLength: 10000 } }, required: ['title'] } } }, required: ['ticketId', 'title'] },
  },
  {
    id: 'ticket_checklist_step_update', category: 'projects', label: 'Checklist — Edit', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Checklist: rename, add, edit, reorder, check or remove task checklist steps.', safe: false,
    description: 'Edit Checklist with change.action: rename (title), add (title, optional instructions), update (stepKey, optional title/instructions/completed/result), reorder (every stepKey once in stepKeys), remove (stepKey), or delete (whole checklist). result:null clears a result. Omitted fields preserve saved work. Ticket write grants include this operation.',
    parameters: { type: 'object', properties: { ticketId: UUID, change: { type: 'object', properties: { action: { type: 'string', enum: ['rename', 'add', 'update', 'reorder', 'remove', 'delete'] }, title: { type: 'string', maxLength: 500 }, instructions: { type: 'string', maxLength: 10000 }, stepKey: { type: 'string' }, stepKeys: { type: 'array', items: { type: 'string' } }, completed: { type: 'boolean' }, result: { type: ['string', 'null'], maxLength: 10000 } }, required: ['action'] } }, required: ['ticketId', 'change'] },
  },
  {
    id: 'ticket_evals_read', category: 'projects', label: 'Evals', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Evals: read how a ticket is judged done, with each eval and its links.', safe: true,
    description: 'Evals belong to the ticket and follow ticket access: ordered tick boxes that say how to tell the work is done, each with a title, an optional Markdown description and links. Returns each evalId, whether it is ticked and the progress. Read them before checking your work and before editing. Ticket read grants include this operation.',
    parameters: { type: 'object', properties: { ticketId: UUID }, required: ['ticketId'] },
  },
  {
    id: 'ticket_evals_update', category: 'projects', label: 'Evals — Edit', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Evals: add, edit, tick, untick, reorder or remove a ticket’s evals.', safe: false,
    description: 'Change one eval per call with change.action: add (title, optional description, links, checked), update (evalId and any of title, description, links, checked — checked true ticks it, false unticks it), reorder (every evalId once in evalIds), or remove (evalId). links replaces that eval’s whole link list; each link is { label, url } where url is a path inside Nessie such as /knowledge-base/spaces/<spaceId>?pageId=<pageId> for a document or /projects/<projectId>/board?task=<ticketId> for a ticket, or an http(s) address. Tick an eval only once you have checked the work against it. Ticking evals never moves the ticket. Ticket write grants include this operation.',
    parameters: { type: 'object', properties: { ticketId: UUID, change: { type: 'object', properties: { action: { type: 'string', enum: ['add', 'update', 'reorder', 'remove'] }, evalId: UUID, evalIds: { type: 'array', items: { type: 'string' } }, title: { type: 'string', maxLength: 500 }, description: { type: 'string', maxLength: 10000 }, links: { type: 'array', maxItems: 10, items: { type: 'object', properties: { label: { type: 'string', maxLength: 200 }, url: { type: 'string', maxLength: 2000 } }, required: ['url'] } }, checked: { type: 'boolean' } }, required: ['action'] } }, required: ['ticketId', 'change'] },
  },
  {
    id: 'ticket_dependencies_update', category: 'projects', label: 'Dependencies — Edit', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Dependencies: add or remove the tickets a ticket waits for.', safe: false,
    description: 'Make a ticket wait for other tickets of the team, or stop it waiting. addTicketIds and removeTicketIds take ticketIds from ticket_search; ticket_read lists the ones it has. The call is applied whole or not at all. A ticket cannot wait for itself, and a dependency that would close a circle is refused. Dependencies start and stop no work. Ticket write grants include this operation.',
    parameters: { type: 'object', properties: { ticketId: UUID, addTicketIds: { type: 'array', maxItems: 50, items: { type: 'string' }, description: 'Tickets it should wait for.' }, removeTicketIds: { type: 'array', maxItems: 50, items: { type: 'string' }, description: 'Tickets it should stop waiting for.' } }, required: ['ticketId'] },
  },
  {
    id: 'ticket_verify_live', category: 'projects', label: 'Verify Live Delivery', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Verify the deployed revision for a ticket assigned to you as tester.', safe: false,
    description: 'First read ticket_evals_read, then call without observations to confirm the deployment. Run declared observed flows at that environment and submit exact outcomes with the returned deployed SHA. Only an independent, assigned project agent may verify. For a mutation use the declared sandbox ticket check. Report a block only for its declared human click, hardware or external credential. A block keeps the ticket open.',
    parameters: { type: 'object', properties: { ticketId: UUID, check: { type: 'object', properties: {
      expectedDeployedSha: { type: 'string' }, observations: { type: 'array', maxItems: 100, items: { type: 'object', properties: {
        evalId: UUID, outcome: { type: 'string', enum: ['passed', 'failed', 'blocked'] },
        detail: { type: 'string', maxLength: 4000 }, reason: { type: 'string', enum: ['human_click', 'hardware', 'external_credential'] },
      }, required: ['evalId', 'outcome', 'detail'] } },
    } } }, required: ['ticketId'] },
  },
  {
    id: 'ticket_board_read', category: 'projects', label: 'Read Ticket Board', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'List a project’s boards and their columns.', safe: true,
    description: 'Read a project’s boards before choosing a destination for a ticket. Each board has its own columns and ticket types. Use the returned boardId, columnId or typeId.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID }, required: [] },
  },
  {
    id: 'ticket_create', category: 'projects', label: 'Create Ticket', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Create a ticket in an accessible project.', safe: false,
    description: `Create a project ticket. It is owned by the user and can be assigned to one person or agent. Give a boardId from ticket_board_read to put it on a particular board; without one it lands on the project’s default board. typeId must be a type of the board it lands on; omit it for no type. parentTicketId (also accepted as parentTaskId) puts it in an open epic of that board; an epic itself is in no epic and no sprint. ownerUserId, iterationId and storyPoints are set as the ticket is made. To give it files from the start, upload them with attachment_upload and pass their ids as attachmentIds; a file added later goes on with ticket_attachment_add. ${MARKDOWN}`,
    // The one input schema of the verb, generated: packages/schemas/src/task-create.ts.
    parameters: parametersOf(createTicketFieldsFor('builtin', TICKET_CREATE_DESCRIPTIONS)),
  },
  {
    id: 'ticket_update', category: 'projects', label: 'Update Ticket', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Edit a ticket’s fields.', safe: false,
    description: `Update one or more ticket fields. Use ticket_read first when you need its current values. labelIds replaces the whole label set. typeId is a type of the ticket’s own board; null clears it. parentTicketId (also accepted as parentTaskId) puts the ticket in an epic of its board; null takes it out. An epic keeps an epic type while it holds tickets, and a ticket that becomes an epic leaves its epic and its sprint. ${MARKDOWN}`,
    // The one input schema of the verb, generated: packages/schemas/src/task-update.ts.
    parameters: parametersOf({
      ticketId: updateTicketTargetIdField.describe(UUID.description),
      ...updateTicketFieldsFor('builtin', TICKET_UPDATE_DESCRIPTIONS),
    }),
  },
  {
    id: 'ticket_labels_read', category: 'projects', label: 'Read Ticket Labels', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'List a board’s labels and their IDs.', safe: true,
    description: 'Read a board’s labels before setting labelIds. A ticket’s labels are the labels of the board it is on (ticket_read names it). With boardId, that board’s labels; without, every board’s, grouped by board. Each line gives the labelId to use; do not guess them. A label an external source (Linear, Jira, GitHub, Trello) owns says so.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, boardId: UUID }, required: [] },
  },
  {
    id: 'ticket_label_create', category: 'projects', label: 'Create Ticket Label', personalAssistantOnly: true, projectDelegatedOnly: true, projectOperator: true,
    summary: 'Add a label to a board.', safe: false,
    description: 'Create a label on a board: boardId’s, or the project’s default board when it is omitted. If the name is already taken on that board (ignoring case), the existing label is returned instead; use it. color is #rrggbb and optional.',
    parameters: { type: 'object', properties: { projectId: PROJECT_ID, boardId: UUID, name: { type: 'string' }, color: { type: 'string', description: '#rrggbb' } }, required: ['name'] },
  },
  {
    id: 'ticket_comment_list', category: 'projects', label: 'Read Ticket Comments', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Read the comments on one ticket.', safe: true,
    description: `Read a ticket’s comments, oldest first by default; pass order="newest" with a small limit on follow-up checks to read only the latest comments. Each says whether a person, an agent or someone in an external system wrote it, with their id; pass nextCursor back as cursor for more. ${MARKDOWN}`,
    parameters: { type: 'object', properties: { ticketId: UUID, cursor: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 100 }, order: { type: 'string', enum: ['oldest', 'newest'], description: 'oldest (default) or newest.' } }, required: ['ticketId'] },
  },
  {
    id: 'ticket_comment_add', category: 'projects', label: 'Comment on Ticket', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Add a comment to a ticket.', safe: false,
    description: `Add a comment to a ticket. On a ticket mirrored from an external system with read & write access it is posted there too; otherwise it stays in Nessie and the result says so. ${MARKDOWN}`,
    parameters: {
      type: 'object',
      properties: {
        ticketId: UUID,
        body: { type: 'string' },
        attachmentIds: { type: 'array', items: UUID, maxItems: TICKET_PUBLICATION_FILE_MAX,
          description: 'Optional image attachment ids. A private agent working on its assigned ticket stages only its owner’s uploads or screenshots from that exact work; the owner must approve the exact comment and images before publication.' },
        awaitsAnswer: {
          type: 'boolean',
          description: 'Set true when your comment asks the people on the ticket something. While your ticket work waits for an answer it wakes immediately when a person who can edit the board replies; when nothing else is active, leave check_back_in unset so Nessie schedules the fallback check automatically.',
        },
      },
      required: ['ticketId', 'body'],
    },
  },
  {
    id: 'ticket_comment_update', category: 'projects', label: 'Edit Ticket Comment', personalAssistantOnly: true,
    summary: 'Change the text of a comment you wrote.', safe: false,
    description: `Change a comment’s text. Only its author can change a comment; take the commentId from ticket_comment_list. ${MARKDOWN}`,
    parameters: { type: 'object', properties: { ticketId: UUID, commentId: UUID, body: { type: 'string' } }, required: ['ticketId', 'commentId', 'body'] },
  },
  {
    id: 'ticket_comment_delete', category: 'projects', label: 'Delete Ticket Comment', personalAssistantOnly: true,
    summary: 'Delete a comment you wrote.', safe: false,
    description: 'Delete a comment; its files are marked removed and stay downloadable. Only its author can delete a comment; take the commentId from ticket_comment_list.',
    parameters: { type: 'object', properties: { ticketId: UUID, commentId: UUID }, required: ['ticketId', 'commentId'] },
  },
  {
    id: 'ticket_attachment_list', category: 'projects', label: 'Read Ticket Files', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'List the files on one ticket.', safe: true,
    description: 'List a ticket’s files, newest first, with the attachmentId to read one with attachment_read. Files an external system keeps are listed as links; a removed file says who removed it, when and why, and can still be read.',
    parameters: { type: 'object', properties: { ticketId: UUID }, required: ['ticketId'] },
  },
  {
    id: 'ticket_attachment_add', category: 'projects', label: 'Attach File to Ticket', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Attach an uploaded file to a ticket.', safe: false,
    description: `Attach a file this conversation uploaded with attachment_upload (and has not yet sent) to a ticket. ${MARKDOWN}`,
    parameters: { type: 'object', properties: { ticketId: UUID, attachmentId: UUID }, required: ['ticketId', 'attachmentId'] },
  },
  {
    id: 'ticket_document_link_add', category: 'projects', label: 'Link Document to Ticket',
    personalAssistantOnly: true, projectDelegatedOnly: true, safe: false,
    summary: 'Link an existing document or folder to a ticket without changing access.',
    description: 'Link an existing document or folder from Docs to a ticket. Repeating a link changes nothing. '
      + 'If copy_required is returned, nothing was linked. Leave the decision to make a copy to the person.',
    parameters: { type: 'object', properties: { ticketId: UUID, pageId: UUID }, required: ['ticketId', 'pageId'] },
  },
  {
    id: 'ticket_attachment_remove', category: 'projects', label: 'Remove Ticket File', personalAssistantOnly: true,
    summary: 'Mark a file on a ticket as removed.', safe: false,
    description: 'Mark a file on a ticket as removed. It stays downloadable and the ticket shows who removed it and why; give a reason when you have one (at most 500 characters). Take the attachmentId from ticket_attachment_list.',
    parameters: { type: 'object', properties: { ticketId: UUID, attachmentId: UUID, reason: { type: 'string', maxLength: 500 } }, required: ['ticketId', 'attachmentId'] },
  },
  {
    id: 'ticket_fields_read', category: 'projects', label: 'Read Ticket Fields', personalAssistantOnly: true,
    summary: 'List a project’s custom ticket fields and their option IDs.', safe: true,
    description: 'Read a project’s custom field definitions before setting fieldValues with ticket_update. Select fields answer with the option IDs to use; do not guess them.',
    parameters: { type: 'object', properties: { projectId: UUID }, required: ['projectId'] },
  },
  {
    id: 'ticket_assign', category: 'projects', label: 'Assign Ticket', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Assign a ticket to a person or agent.', safe: false,
    description: 'Assign one ticket to a user or agent. Omitting both clears its assignment.',
    parameters: { type: 'object', properties: { ticketId: UUID, assigneeUserId: UUID, assigneeAgentId: UUID }, required: ['ticketId'] },
  },
  {
    id: 'ticket_move', category: 'projects', label: 'Move Ticket', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Move a ticket to a board column.', safe: false,
    description: 'Move or reorder a ticket with a columnId from ticket_board_read. A columnId on another board moves the ticket to that board: it leaves its epic, and an epic that still holds tickets cannot move.',
    parameters: { type: 'object', properties: { ticketId: UUID, columnId: UUID, position: { type: 'integer', minimum: 0 } }, required: ['ticketId', 'columnId'] },
  },
  {
    id: 'ticket_transition', category: 'projects', label: 'Change Ticket Status', personalAssistantOnly: true, projectDelegatedOnly: true,
    summary: 'Change a ticket’s workflow status.', safe: false,
    description: 'Change ticket status. Set status to cancelled to remove it from the board; set a cancelled ticket to inbox to restore it.',
    parameters: { type: 'object', properties: { ticketId: UUID, status: { type: 'string', enum: ['inbox', 'assigned', 'in_progress', 'review', 'done', 'failed', 'cancelled', 'awaiting_approval'] } }, required: ['ticketId', 'status'] },
  },
  {
    id: 'ticket_iteration_set', category: 'projects', label: 'Set Ticket Iteration', personalAssistantOnly: true,
    summary: 'Add or remove a ticket from a sprint iteration.', safe: false,
    description: 'Set a ticket’s iteration UUID, or null to move it back to the backlog. An epic stays out of sprints: plan its tickets instead.',
    parameters: { type: 'object', properties: { ticketId: UUID, iterationId: { type: ['string', 'null'] } }, required: ['ticketId', 'iterationId'] },
  },
  {
    id: 'ticket_archive_done', category: 'projects', label: 'Archive Completed Tickets', personalAssistantOnly: true,
    summary: 'Archive completed tickets from one project.', safe: false,
    description: 'Archive completed tickets in one explicit project, optionally only tickets untouched for the given days.',
    parameters: { type: 'object', properties: { projectId: UUID, olderThanDays: { type: 'integer', minimum: 1 } }, required: ['projectId'] },
  },
  {
    id: 'ticket_activity', category: 'projects', label: 'Read Ticket Activity', personalAssistantOnly: true,
    summary: 'Read what changed on a ticket and who changed it.', safe: true,
    description: `List a ticket’s own changes, newest first, each with who made it and when: moves, status, priority, type, epic, assignee, labels, description, comments, files, checklist and due date. It has no comment text (read that with ticket_comment_list) and no agent work (that is shown on the ticket itself). The last line matters: when older changes are not shown because one of them names something you can no longer read, say that the history stops there, and never that nothing happened before it. Pass its before back for older changes. ${MARKDOWN}`,
    parameters: { type: 'object', properties: { ticketId: UUID, before: { type: 'string', description: 'The before value the last page ended with' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['ticketId'] },
  },
]

export const TICKET_BOARD_CREATE_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: 'ticket_board_create', category: 'projects', label: 'Create Ticket Board',
  personalAssistantOnly: true, projectDelegatedOnly: true, projectOperator: true, requiresExplicitGrant: true,
  summary: 'Create a board in a project.', safe: false,
  description: 'Create a board, acting as the person asking you with exactly their rights: in the project this conversation belongs to, or — when you set up projects for the person — in the projectId you name. Requires a live member of that project (or an organisation owner or admin) or their bounded peer delegation. The result gives the boardId ticket_board_column_create takes.',
  parameters: { type: 'object', properties: { name: { type: 'string' }, projectId: { type: 'string', description: 'The project’s UUID. An agent working in its own project channel omits it and gets that channel’s project; only an agent with the project-operator grant may name another the person can change, from project_list or a /projects/… link. The Personal Assistant always names it, from project_list.' }, iconEmoji: { type: ['string', 'null'] } }, required: ['name'] },
}
