package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key

/** Domain A2: Agents & agent sub-pages (`/admin/agents*`). */
@Composable
internal fun AdminAgentsRouter(session: AdminSession) {
    CompositionLocalProvider(LocalTranscriptPictures provides rememberPictures(session.page)) {
        val section = session.route.section
        key(section) {
            when (section) {
                is AdminSection.NewAgent -> AdminAgentNew(session)
                is AdminSection.Agent -> AdminAgentDetail(session, section.id)
                is AdminSection.AgentPublish -> AdminAgentPublish(session, section.id)
                is AdminSection.AgentMailbox -> AdminAgentMailbox(session, section.id)
                is AdminSection.AgentTodo ->
                    AdminAgentTodoPage(session, section.agentId, section.todoId, isTemplate = false)
                is AdminSection.AgentTodoTemplate ->
                    AdminAgentTodoPage(session, section.agentId, section.templateId, isTemplate = true)
                is AdminSection.AgentHistory -> AdminAgentHistory(session, section.id)
                is AdminSection.AgentExchange -> AdminAgentExchange(session, section.agentId, section.communicationId)
                else -> AdminAgentsList(session)
            }
        }
    }
}
