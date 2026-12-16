import {
  CHECK_BACK_IN_MINUTES,
  describeAgentTriggerTypes,
} from '@nessie/schemas'

/**
 * The Designer catalogue's trigger half: what can start an agent's work, and
 * how ticket work behaves once it has started. Generated from the typed
 * trigger config union (`AgentTriggerConfigInputSchema`) and its limit
 * constants, never written by hand — the same rule as the rest of
 * `global-agent-catalogue.ts`, of which this is a part split out for size.
 * Ticket-work behaviour follows docs/standards/ticket-work.md.
 */

const bullet = (line: string): string => `- ${line}`

export const triggerCatalogueSection = (): string[] => [
  'Triggers — what starts an agent\'s work. Each type an agent may be given, and the settings it takes '
  + '(agent_trigger_create and agent_trigger_update check exactly these):',
  ...describeAgentTriggerTypes(),
  bullet(
    'Scheduled and interval triggers need the creator to have a live SSO identity, because every '
    + 'future run re-uses it.',
  ),
  bullet(
    'Whoever creates a trigger is recorded as its author. That is authorship only: a schedule runs as '
    + 'the person who created it, and every other trigger runs as the agent itself.',
  ),
]

export const ticketWorkFactsSection = (): string[] => [
  'Ticket workflows are configured conversationally by Project Manager from Configure Board Settings:',
  bullet('Read project_setup_read for the selected project. Explain missing grants, who can fix them and the next link. '
    + 'Visibility never authorises a launch. Saving starts nothing. For Run now only use admission manual, '
    + 'onAssignment false and pickup null. Only the signed-in editor can confirm on the assigned ticket. '
    + 'For both human actions in either order use admission assignment_and_column, onAssignment true, '
    + 'pickup.columns by ID and assignOnPickup false. Neither mode starts epics.'),
  bullet('Set onAssignment to start when a board editor assigns a ticket to the trigger agent. '
    + 'Set pickup.columns to start when a board editor creates or moves a ticket there, including To Do. '
    + 'assignOnPickup assigns an unassigned ticket to that agent. Automated events do not authorize new work.'),
  bullet('typeIds selects ticket types, including epics; an empty list means all types. '
    + 'Overlapping start rules are refused. A ticket has at most one live work record and one work thread.'),
  bullet('The ticket is the task brief. instructions.general is one reusable workflow: describe what to do '
    + 'at the start, after changes and session results, while waiting, and at completion. '
    + 'Use an agent-owned document for a reusable skill and reference it in the agent instructions.'),
  bullet('The destination is a public project channel the agent is bound to, so every ticket reader can '
    + 'open its work thread. Followed ticket changes and coding-session results continue there. '
    + 'Moving to endOn ends work and closes its sessions; Done is the default.'),
  bullet('Computers is the machine-access authority. Every available assigned machine can be used; '
    + 'an offline machine does not gate work. Choose another available machine, or set check_back_in '
    + `(${CHECK_BACK_IN_MINUTES.min} to ${CHECK_BACK_IN_MINUTES.max} minutes) according to the workflow. `
    + 'There is no per-ticket wake ceiling, daily start quota, machine pool or automatic quiet timer.'),
  bullet('Ticket runs act as the agent, never as the person who assigned the ticket. Existing access, '
    + 'session ownership, run budgets and disclosure checks still apply. A machine grant is not human identity.'),
]

export const documentTriggerFactsSection = (): string[] => [
  'Document reviews (a document_changed trigger), as the platform runs them:',
  bullet(
    'It watches one document space of its channel\'s project — the whole space, one folder\'s subtree, '
    + 'named pages, or labelled pages. The space must be readable by everyone in the channel, by the '
    + 'agent and by the person setting it up; a refusal names the field.',
  ),
  bullet(
    'Saves inside the quiet window (quietSeconds) wake the agent once, with the whole change. The '
    + 'wake carries no document text: the agent reads the change with kb_page_diff and the ids the '
    + 'wake names. Its own saves never wake it; other agents\' only with includeAgentEdits.',
  ),
  bullet(
    'An edit to a ticket\'s document, while that ticket\'s work is live for the same agent, wakes that '
    + 'work in its ticket thread (reason document_changed) — so a ticket_changed trigger that follows '
    + '"document" hears about spec edits. Any other edit is reviewed in the document\'s own thread in the '
    + 'trigger\'s channel, as the agent itself with no person behind it.',
  ),
  bullet(
    'If the agent loses access to the space, the trigger is switched off with a reason its owner sees.',
  ),
]
