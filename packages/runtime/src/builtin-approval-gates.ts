import { BROWSER_TOOL_DEFINITIONS } from './builtin-browser-tools.js'
import { CLIENTS_MANAGEMENT_TOOL_DEFINITIONS } from './builtin-clients-management-tools.js'
import { CLIENTS_TOOL_DEFINITIONS } from './builtin-clients-tools.js'
import { EMAIL_TOOL_DEFINITIONS } from './builtin-email-tools.js'
import { EMAIL_ACCOUNT_TOOL_DEFINITIONS } from './builtin-email-account-tools.js'
import { GOOGLE_TOOL_DEFINITIONS } from './builtin-google-tools.js'
import { GOOGLE_FILE_TOOL_DEFINITIONS } from './builtin-google-file-tools.js'
import { MAILBOX_TOOL_DEFINITIONS } from './builtin-mailbox-tools.js'
import { CHANNELS_INBOX_TOOL_DEFINITIONS, MAIL_BRIDGE_TOOL_DEFINITIONS } from './builtin-mail-bridge-tools.js'
import { MICROSOFT_TOOL_DEFINITIONS } from './builtin-microsoft-tools.js'
import { SLACK_TOOL_DEFINITIONS } from './builtin-slack-tools.js'
import { SOCIAL_TOOL_DEFINITIONS } from './builtin-social-tools.js'

/**
 * Tool ids whose approval requirement is declared in code, not in policy data.
 *
 * `evaluateToolInvokePolicy` defaults to *allow* when no rule matches, and
 * default seeding writes no rule for sending mail — so a purely data-driven
 * gate is absent in every organisation that never configured one. These ids are
 * the exception, and they are collected from the definitions themselves rather
 * than listed by hand: a family that sets `requiresApproval` joins the set by
 * saying so, which is one fewer place to forget.
 *
 * The set lives in its own module because it spans families. It used to sit in
 * the Google file, and each new mail family made that file's name less true.
 */
export const STRUCTURALLY_APPROVAL_GATED_TOOL_IDS = new Set(
  [
    ...GOOGLE_TOOL_DEFINITIONS,
    ...GOOGLE_FILE_TOOL_DEFINITIONS,
    ...MICROSOFT_TOOL_DEFINITIONS,
    ...EMAIL_TOOL_DEFINITIONS,
    ...EMAIL_ACCOUNT_TOOL_DEFINITIONS,
    ...BROWSER_TOOL_DEFINITIONS,
    ...MAILBOX_TOOL_DEFINITIONS,
    ...MAIL_BRIDGE_TOOL_DEFINITIONS,
    ...CHANNELS_INBOX_TOOL_DEFINITIONS,
    ...CLIENTS_TOOL_DEFINITIONS,
    ...CLIENTS_MANAGEMENT_TOOL_DEFINITIONS,
    ...SOCIAL_TOOL_DEFINITIONS,
    ...SLACK_TOOL_DEFINITIONS,
  ]
    .filter((tool) => tool.requiresApproval)
    .map((tool) => tool.id),
)

/**
 * Tools whose family gate asks a named person in some cases only. The gate
 * decides each call (the worker's `structuralGate`); a call it lets through
 * follows the agent's policy like any other tool. Creating a schedule once its
 * owner already holds 25 active ones is such a case
 * (`worker/src/run/schedule-count-gate.ts`).
 */
export const CONDITIONALLY_APPROVAL_GATED_TOOL_IDS: ReadonlySet<string> = new Set(['schedule_task', 'schedule_message'])

/** A tool whose approval, when one is asked, is a named person's: alerted to them, answered only by them. */
export const isPersonApprovedTool = (toolName: string): boolean =>
  STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has(toolName) || CONDITIONALLY_APPROVAL_GATED_TOOL_IDS.has(toolName)
