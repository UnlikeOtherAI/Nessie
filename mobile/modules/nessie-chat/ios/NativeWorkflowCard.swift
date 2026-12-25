import SwiftUI

/// A saved workflow an agent proposed: its steps in the order they run. Only a team owner or admin may
/// read a workflow, so everyone else is told that instead.
struct WorkflowPreviewCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  @State private var admin: Bool?

  var body: some View {
    Group {
      if admin == true {
        workflow
      } else if admin == false {
        ChatCardShell {
          ChatCardHeader(title: L("Workflow preview"))
          Text(L("Workflow admin access is required to view this diagram."))
            .font(.caption).foregroundStyle(palette.textMuted)
        }
      } else {
        ChatCardShell { ProgressView().frame(maxWidth: .infinity) }
      }
    }.task { admin = await companionViewerIsAdmin(card.api) }
  }

  private var workflow: some View {
    ChatCardResource(
      api: card.api, path: "/api/v1/workflows/" + card.metadata["workflowPreview"]["workflowTemplateId"].text
    ) { workflow in
      ChatCardShell {
        ChatCardHeader(eyebrow: L("Workflow preview"), title: workflow["name"].text)
        NativeCardDiagram.workflow(workflow)
        ChatCardDoorway(
          title: L("Open"), symbol: "point.3.connected.trianglepath.dotted",
          action: {
            card.navigate("/admin/automations/workflows/designer/" + ClientsLink.segment(workflow["id"].text))
          })
      }
    }
  }
}
