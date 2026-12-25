import SwiftUI

/// Domain A2: Agents & agent sub-pages (`/admin/agents*`).
struct AdminAgentsRouter: View {
  let session: AdminSession

  var body: some View {
    switch session.route.section {
    case .newAgent:
      AdminAgentNew(session: session)
    case .agent(let id):
      AdminAgentDetail(session: session, agentID: id).id(id)
    case .agentPublish(let id):
      AdminAgentPublish(session: session, agentID: id).id(id)
    case .agentMailbox(let id):
      AdminAgentMailbox(session: session, agentID: id).id(id)
    case .agentTodo(let agentID, let todoID):
      AdminAgentTodoPage(session: session, agentID: agentID, kind: .todo, itemID: todoID).id(todoID)
    case .agentTodoTemplate(let agentID, let templateID):
      AdminAgentTodoPage(session: session, agentID: agentID, kind: .template, itemID: templateID).id(templateID)
    case .agentHistory(let id):
      AdminAgentHistory(session: session, agentID: id).id(id)
    case .agentExchange(let agentID, let communicationID):
      AdminAgentExchange(session: session, agentID: agentID, communicationID: communicationID).id(communicationID)
    default:
      AdminAgentsList(session: session)
    }
  }
}
