// Local experiment only. The caller supplies membership from the current run's catalogue.
const vocabulary = [
  ['authored_message_search', 'messages'],
  ['kb_search', 'documents'],
  ['skills_list', 'skills'],
  ['list_scheduled_tasks', 'schedules'],
  ['calendar_events_list', 'calendar'],
  ['mailbox_search', 'mail'],
  ['people_search', 'people'],
  ['channel_find', 'channels'],
  ['ticket_search', 'tickets'],
  ['clients_crm_read', 'clients'],
  ['browser_control', 'browser'],
  ['browser_tabs', 'tabs'],
  ['memory_search', 'memory'],
  ['outcome_job_open', 'jobs'],
  ['agent_conversations_list', 'conversations'],
  ['card_post', 'cards'],
  ['todo_list', 'todos'],
  ['agent_handoff', 'specialists'],
]
const queryInstruction = 'Use visible tools directly. For tool_catalog search, try a few words naming the object and action. Load relevant IDs together, then call them. Rephrase a miss or open its guide.'

const replyStyle = 'Lead with the answer in the person’s language. Use plain words, concrete verbs, and source links. Keep quantities, attribution and uncertainty. Omit filler, repetition and raw internal IDs. Explain what remains when work is incomplete.'
const guideStart = 'Call tools already shown directly.'

function searchWords(hasOperation) {
  return vocabulary.filter(([id]) => hasOperation(id)).map(([, word]) => word)
}

function transform(anchor, arm, words) {
  if (arm === 'current') return anchor
  if (!['query', 'hints', 'compact'].includes(arm)) throw new Error('Unknown fixture arm')
  let parts = anchor.split('\n\n')
  const guide = parts.findIndex(p => p.startsWith(guideStart))
  if (guide < 0) throw new Error('Captured opening lacks the baseline guide')
  parts[guide] = queryInstruction + (parts[guide].includes('Use capability_use') ? ' For group work use capability_use.' : '')
  if (arm !== 'query' && words.length) parts[guide] += '\nTool search hints: ' + words.join(' · ')
  if (arm !== 'compact') return parts.join('\n\n')
  // Apply only to the pinned synthetic Personal Assistant fixture. Keep the permissions,
  // private-data, financial, credential and completion rules before the guide.
  const reply = parts.indexOf('How you reply:')
  if (reply <= guide) throw new Error('Unexpected Personal Assistant prompt')
  const deferred = [
    'Research routing:', 'Client records:', 'Mailbox and calendar:', 'Built-in specialists:',
    'agent_conversation_start opens', 'Delegating work:', 'For durable work use', 'Use To-dos through',
  ]
  parts = parts.slice(0, reply).filter(p => !deferred.some(start => p.startsWith(start)))
  return [...parts, replyStyle].join('\n\n')
}

module.exports = { searchWords, transform }
