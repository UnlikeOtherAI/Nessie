"""Fixed metadata joins for non-FK purpose contracts; never caller query text."""
from reference_sql import GRANTS, MODELS, column, lit, q, val


def read(model, fields):
 for f in fields:
  GRANTS[MODELS[model]['table']].add(column(model, f))


def scopes(alias, row='r'):
 return f"{alias}.organization_id::text={row}->>'organization_id' AND {alias}.team_id::text={row}->>'team_id' AND {alias}.isolation_state='active'"


def custom_predicates(model):
 if model == 'TaskSet':
  read('Thread', ['id','organizationId','teamId','isolationState','channelId','agentId'])
  read('AgentBinding', ['channelId','agentId','organizationId','teamId','isolationState'])
  return ["""EXISTS(SELECT 1 FROM public.threads t WHERE t.id::text=r->>'execution_thread_id'
   AND """+scopes('t')+""" AND (t.agent_id::text=r->>'execution_agent_id'
   OR (t.agent_id IS NULL AND EXISTS(SELECT 1 FROM public.agent_bindings b
    WHERE b.channel_id=t.channel_id AND b.agent_id::text=r->>'execution_agent_id' AND """+scopes('b')+'))))']
 if model == 'AgentConversationSuggestions':
  read('Channel', ['id','organizationId','teamId','isolationState','type','visibility'])
  read('ChannelMember', ['channelId','userId','organizationId','teamId','isolationState'])
  read('AgentBinding', ['channelId','agentId','principalUserId','organizationId','teamId','isolationState'])
  return ["""EXISTS(SELECT 1 FROM public.channels c JOIN public.agent_bindings b ON b.channel_id=c.id
   WHERE c.type='dm' AND c.visibility='private' AND """+scopes('c')+' AND '+scopes('b')+"""
   AND b.agent_id::text=r->>'agent_id' AND (b.principal_user_id IS NULL OR b.principal_user_id::text=r->>'user_id')
   AND EXISTS(SELECT 1 FROM public.channel_members m WHERE m.channel_id=c.id AND m.user_id::text=r->>'user_id' AND """+scopes('m')+""" )
   AND NOT EXISTS(SELECT 1 FROM public.channel_members m WHERE m.channel_id=c.id AND m.isolation_state='active'
    AND m.user_id::text IS DISTINCT FROM r->>'user_id')
   AND NOT EXISTS(SELECT 1 FROM public.agent_bindings other WHERE other.channel_id=c.id AND other.isolation_state='active'
    AND other.agent_id::text IS DISTINCT FROM r->>'agent_id'))"""]
 if model in ('TaskExternalLink','TaskLabelLink'):
  target, root = ('BoardSource','source_id') if model == 'TaskExternalLink' else ('TaskLabel','label_id')
  read(target, ['id','boardId','organizationId','teamId','isolationState'])
  read('Task', ['id','boardId','organizationId','teamId','isolationState'])
  read('TaskBoardPlacement', ['taskId','boardId','organizationId','teamId','isolationState'])
  return [f"""EXISTS(SELECT 1 FROM public.tasks t JOIN public.{q(MODELS[target]['table'])} s ON s.id::text=r->>{lit(root)}
    WHERE t.id::text=r->>'task_id' AND {scopes('t')} AND {scopes('s')}
     AND (t.board_id=s.board_id OR EXISTS(SELECT 1 FROM public.task_board_placements p
      WHERE p.task_id=t.id AND p.board_id=s.board_id AND {scopes('p')})))"""]
 if model == 'MessageConversationReadState':
  read('Message', ['id','rootMessageId','threadId','organizationId','teamId','isolationState'])
  return ["""r->>'last_read_message_id' IS NULL OR EXISTS(SELECT 1 FROM public.messages m
   WHERE m.id::text=r->>'last_read_message_id' AND """+scopes('m')+"""
    AND (m.id::text=r->>'root_message_id' OR m.root_message_id::text=r->>'root_message_id'))"""]
 if model == 'CommsMessage':
  read('CommsConversationStream', ['conversationId','streamId','organizationId','teamId','isolationState'])
  return ["""EXISTS(SELECT 1 FROM public.comms_conversation_streams l
   WHERE l.conversation_id::text=r->>'conversation_id' AND l.stream_id::text=r->>'stream_id' AND """+scopes('l')+')']
 if model == 'RunCoreDocumentSnapshot':
  read('Run', ['id','agentId','principalUserId','organizationId','teamId','isolationState'])
  read('KnowledgePageVersion', ['id','pageId','organizationId','teamId','isolationState'])
  read('AgentCoreDocument', ['agentId','pageId','role','organizationId','teamId','isolationState'])
  read('PersonalAgentCoreOverlay', ['agentId','userId','pageId','role','organizationId','teamId','isolationState'])
  return ["""EXISTS(SELECT 1 FROM public.runs run JOIN public.knowledge_page_versions v ON v.id::text=r->>'version_id'
   WHERE run.id::text=r->>'run_id' AND """+scopes('run')+' AND '+scopes('v')+"""
    AND (EXISTS(SELECT 1 FROM public.agent_core_documents c WHERE c.agent_id=run.agent_id
     AND c.page_id=v.page_id AND c.role::text=r->>'role' AND """+scopes('c')+""" )
    OR EXISTS(SELECT 1 FROM public.personal_agent_core_overlays c WHERE c.agent_id=run.agent_id
     AND c.user_id=run.principal_user_id AND c.page_id=v.page_id AND c.role::text=r->>'role' AND """+scopes('c')+')))']
 return []


CUSTOM_FIELDS = {
 'TaskSet': {'executionThreadId','executionAgentId'},
 'AgentConversationSuggestions': {'agentId','userId'},
 'TaskExternalLink': {'taskId','sourceId'}, 'TaskLabelLink': {'taskId','labelId'},
 'MessageConversationReadState': {'lastReadMessageId','rootMessageId'},
 'CommsMessage': {'streamId','conversationId'}, 'RunCoreDocumentSnapshot': {'runId','versionId','role'},
}
