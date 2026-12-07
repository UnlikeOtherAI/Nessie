import { runEmailSearchTool } from './pa-tools/agent-email-search.js'
import {
  runChannelsInboxUnreadTool,
  runChannelsMarkReadTool,
  runChannelsThreadsListTool,
} from './pa-tools/channels-inbox-tools.js'
import { runMailboxMarkReadTool } from './pa-tools/mailbox-mark-read.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'
import { runGmailDraftSendTool } from './pa-tools/gmail-send-tool.js'
import {
  runGmailAccountsListTool,
  runGmailDraftCreateTool,
  runGmailDraftUpdateTool,
  runGmailMessageReadTool,
  runGmailSearchTool,
  runGmailThreadReadTool,
} from './pa-tools/gmail-tools.js'
import {
  runContactsSearchTool,
  runGmailAttachmentReadTool,
  runGmailAttachmentSaveTool,
  runGmailLabelsListTool,
  runGmailOrganiseTool,
} from './pa-tools/gmail-organise-tools.js'
import {
  runCalendarEventCancelTool,
  runCalendarEventCreateTool,
  runCalendarEventRespondTool,
  runCalendarEventUpdateTool,
  runCalendarEventsListTool,
  runCalendarFreeBusyTool,
  runCalendarListTool,
} from './pa-tools/calendar-tools.js'
import {
  runMailboxReadTool,
  runMailboxSearchTool,
  runMailboxSendTool,
} from './pa-tools/mailbox-tools.js'
import {
  runMailboxAccountsListTool,
  runMailboxAttachmentReadTool,
  runMailboxAttachmentSaveTool,
  runMailboxFoldersListTool,
  runMailboxOrganiseTool,
} from './pa-tools/mailbox-extra-tools.js'
import {
  runMailCalendarRsvpTool,
  runMailCreateTicketTool,
  runMailSendToFinanceTool,
} from './pa-tools/mail-bridge-tools.js'
import { runMailboxComposeTool, runMailPresentTool } from './pa-tools/mail-presentation.js'
import {
  runEmailAccountAgentAccessTool,
  runEmailAccountCheckTool,
  runEmailAccountConnectTool,
  runEmailAccountDisconnectTool,
  runEmailAccountListTool,
  runEmailAccountUpdateTool,
  runEmailListTool,
  runEmailReadTool,
  runEmailSendTool,
} from './pa-tools.js'
import { runEmailSubscribersSendTool } from './pa-tools/subscriber-email.js'
import { wrapTool } from './tool-util.js'
import { runEmailAccountClientsAccessTool } from './pa-tools/email-account-clients-access.js'
import { runClientsServiceConfigureTool } from './pa-tools/clients-service-configure.js'
import { runEmailAccountSyncSettingsTool } from './pa-tools/email-account-sync-settings.js'
import { runEmailAccountActionsTool } from './pa-tools/email-account-actions.js'
import { runEmailTriggerReplyPermissionTool, runEmailTriggerReplyTool } from './pa-tools/email-trigger-replies.js'
import { runEmailTriggerSetupTool } from './pa-tools/email-trigger-setup.js'

// The connected-mail, Gmail and calendar families share a user-controlled
// account boundary. Keep their dispatch together so the generic run dispatcher
// remains orchestration rather than a growing catalogue switchboard.
export const dispatchMailTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext,
  inputSummary: string,
): Promise<AgenticToolResult | null> => {
  // Arrival-driven suggestions are local review forms, not provider drafts.
  // Refuse the route before credentials, identity lookup or provider mutation;
  // the model can correct its call, with the existing exact-call audit intact.
  if (context.runContext?.mailAutomation
    && (toolName === 'gmail_draft_create' || toolName === 'gmail_draft_update')) return Promise.resolve({
    inputSummary,
    output: 'Unattended mail suggestions use mailbox_compose with source:"gmail", accountId and the read thread '
      + 'reference. Post the unsent Send/Edit/Cancel form directly; do not create or update a provider Gmail draft.',
    success: false,
    correctable: true,
  })
  switch (toolName) {
    case 'email_trigger_setup_read':
      return wrapTool(inputSummary, () => runEmailTriggerSetupTool(context, args, false))
    case 'email_trigger_setup':
      return wrapTool(inputSummary, () => runEmailTriggerSetupTool(context, args, true))
    case 'email_trigger_reply_permission_read':
      return wrapTool(inputSummary, () => runEmailTriggerReplyPermissionTool(context, args, 'read'))
    case 'email_trigger_reply_permission_request':
      return wrapTool(inputSummary, () => runEmailTriggerReplyPermissionTool(context, args, 'request'))
    case 'email_trigger_reply_permission_revoke':
      return wrapTool(inputSummary, () => runEmailTriggerReplyPermissionTool(context, args, 'revoke'))
    case 'email_trigger_reply':
      return wrapTool(inputSummary, () => runEmailTriggerReplyTool(context, args))
    case 'email_account_sync_settings':
      return wrapTool(inputSummary, () => runEmailAccountSyncSettingsTool(context, args))
    case 'email_account_clients_access':
      return wrapTool(inputSummary, () => runEmailAccountClientsAccessTool(context, args))
    case 'clients_service_configure':
      return wrapTool(inputSummary, () => runClientsServiceConfigureTool(context, args))
    case 'email_account_actions_read':
      return wrapTool(inputSummary, () => runEmailAccountActionsTool(context, args, false))
    case 'email_account_actions_set':
      return wrapTool(inputSummary, () => runEmailAccountActionsTool(context, args, true))
    case 'email_search':
      return wrapTool(inputSummary, () => runEmailSearchTool(context, args))
    case 'email_list':
      return wrapTool(inputSummary, () => runEmailListTool(context, args))
    case 'email_read':
      return wrapTool(inputSummary, () => runEmailReadTool(context, args))
    case 'email_send':
      return wrapTool(inputSummary, () => runEmailSendTool(context, args))
    case 'email_subscribers_send':
      return wrapTool(inputSummary, () => runEmailSubscribersSendTool(context, args))
    case 'email_account_list':
      return wrapTool(inputSummary, () => runEmailAccountListTool(context))
    case 'email_account_connect':
      return wrapTool(inputSummary, () => runEmailAccountConnectTool(context, args))
    case 'email_account_check':
      return wrapTool(inputSummary, () => runEmailAccountCheckTool(context, args))
    case 'email_account_disconnect':
      return wrapTool(inputSummary, () => runEmailAccountDisconnectTool(context, args))
    case 'email_account_agent_access':
      return wrapTool(inputSummary, () => runEmailAccountAgentAccessTool(context, args))
    case 'email_account_update':
      return wrapTool(inputSummary, () => runEmailAccountUpdateTool(context, args))
    case 'gmail_search':
      return wrapTool(inputSummary, () => runGmailSearchTool(context, args))
    case 'gmail_thread_read':
      return wrapTool(inputSummary, () => runGmailThreadReadTool(context, args))
    case 'gmail_message_read':
      return wrapTool(inputSummary, () => runGmailMessageReadTool(context, args))
    case 'gmail_draft_create':
      return wrapTool(inputSummary, () => runGmailDraftCreateTool(context, args))
    case 'gmail_draft_update':
      return wrapTool(inputSummary, () => runGmailDraftUpdateTool(context, args))
    case 'gmail_draft_send':
      return wrapTool(inputSummary, () => runGmailDraftSendTool(context, args))
    case 'calendar_list':
      return wrapTool(inputSummary, () => runCalendarListTool(context, args))
    case 'calendar_events_list':
      return wrapTool(inputSummary, () => runCalendarEventsListTool(context, args))
    case 'calendar_freebusy':
      return wrapTool(inputSummary, () => runCalendarFreeBusyTool(context, args))
    case 'calendar_event_create':
      return wrapTool(inputSummary, () => runCalendarEventCreateTool(context, args))
    case 'calendar_event_update':
      return wrapTool(inputSummary, () => runCalendarEventUpdateTool(context, args))
    case 'calendar_event_cancel':
      return wrapTool(inputSummary, () => runCalendarEventCancelTool(context, args))
    case 'calendar_event_respond':
      return wrapTool(inputSummary, () => runCalendarEventRespondTool(context, args))
    case 'gmail_accounts_list':
      return wrapTool(inputSummary, () => runGmailAccountsListTool(context))
    case 'gmail_labels_list':
      return wrapTool(inputSummary, () => runGmailLabelsListTool(context, args))
    case 'gmail_organise':
      return wrapTool(inputSummary, () => runGmailOrganiseTool(context, args))
    case 'gmail_attachment_read':
      return wrapTool(inputSummary, () => runGmailAttachmentReadTool(context, args))
    case 'gmail_attachment_save':
      return wrapTool(inputSummary, () => runGmailAttachmentSaveTool(context, args))
    case 'contacts_search':
      return wrapTool(inputSummary, () => runContactsSearchTool(context, args))
    case 'mailbox_accounts_list':
      return wrapTool(inputSummary, () => runMailboxAccountsListTool(context))
    case 'mailbox_folders_list':
      return wrapTool(inputSummary, () => runMailboxFoldersListTool(context, args))
    case 'mailbox_search':
      return wrapTool(inputSummary, () => runMailboxSearchTool(context, args))
    case 'mailbox_mark_read':
      return wrapTool(inputSummary, () => runMailboxMarkReadTool(context, args))
    case 'mailbox_organise':
      return wrapTool(inputSummary, () => runMailboxOrganiseTool(context, args))
    case 'mailbox_read':
      return wrapTool(inputSummary, () => runMailboxReadTool(context, args))
    case 'mailbox_attachment_read':
      return wrapTool(inputSummary, () => runMailboxAttachmentReadTool(context, args))
    case 'mailbox_attachment_save':
      return wrapTool(inputSummary, () => runMailboxAttachmentSaveTool(context, args))
    case 'mailbox_compose':
      return wrapTool(inputSummary, () => runMailboxComposeTool(context, args))
    case 'mailbox_send':
      return wrapTool(inputSummary, () => runMailboxSendTool(context, args))
    case 'mail_present':
      return wrapTool(inputSummary, () => runMailPresentTool(context, args))
    case 'mail_create_ticket':
      return wrapTool(inputSummary, () => runMailCreateTicketTool(context, args))
    case 'mail_send_to_finance':
      return wrapTool(inputSummary, () => runMailSendToFinanceTool(context, args))
    case 'mail_calendar_rsvp':
      return wrapTool(inputSummary, () => runMailCalendarRsvpTool(context, args))
    case 'channels_inbox_unread':
      return wrapTool(inputSummary, () => runChannelsInboxUnreadTool(context, args))
    case 'channels_threads_list':
      return wrapTool(inputSummary, () => runChannelsThreadsListTool(context, args))
    case 'channels_mark_read':
      return wrapTool(inputSummary, () => runChannelsMarkReadTool(context, args))
    default:
      return Promise.resolve(null)
  }
}
