import { buildChannelMessagePath } from './navigation.js'

/** Canonical product destinations; routing on arrival remains the navigation
 * framework's responsibility and every destination enforces its normal access.
 */
export const buildNessieResourcePath = (input: Record<string, unknown>): string => {
  const value = (key: string): string => {
    const result = input[key]
    if (typeof result !== 'string' || !result.trim()) throw new Error(`${key} is required.`)
    return encodeURIComponent(result)
  }
  const id = value('id')
  switch (input.kind) {
    case 'agent': return `/admin/agents/${id}`
    case 'executor': return `/admin/computers/${id}`
    case 'terminal': return `/admin/computers/${value('executorId')}/sessions/${id}`
    case 'trigger': return `/admin/automations/triggers/${id}`
    case 'task_set': return `/admin/automations/batch-jobs/${id}`
    case 'channel': return `/channels/${id}`
    case 'conversation': return `/channels/${value('channelId')}/threads/${id}`
    case 'message': return buildChannelMessagePath({
      channelId: value('channelId'), threadId: value('threadId'), messageId: id,
      ...(input.rootMessageId ? { rootMessageId: value('rootMessageId') } : {}),
    })
    case 'project': return `/projects/${id}`
    case 'board': return `/projects/${value('projectId')}/board?board=${id}`
    case 'ticket': return `/projects/${value('projectId')}/board?task=${id}`
    case 'dashboard': return `/projects/${value('projectId')}/dashboards/${id}`
    case 'space': return `/knowledge-base/spaces/${id}`
    case 'document': return `/knowledge-base/spaces/${value('spaceId')}?pageId=${id}`
    case 'app': return `/admin/apps/${id}`
    // An account's page is addressed `<kind>:<id>`. The email account list
    // names a Google or Microsoft account `provider` and a connected mailbox
    // `mailbox`; with no kind the id is a Google or Microsoft account's.
    case 'connection': return `/settings/accounts/${input.accountKind === 'mailbox' ? 'mailbox' : 'comms'}:${id}`
    default: throw new Error('Choose a supported Nessie resource kind.')
  }
}
