import SwiftUI

/// The workflow run notice (`metadata.workflowRun`): a finished or failed run of an installed workflow.
/// A failed run offers Retry, which starts the whole workflow over as the server's own retry does, and View
/// run, which opens the run in the automations screen. Retry is offered only to an owner or admin while the
/// run is still the failed one, so a run that was already retried, or one the viewer cannot read, is not
/// offered a second press.
struct NativeWorkflowRunCard: View {
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  @State private var live: ChatValue = .null
  @State private var admin = false
  @State private var busy = false
  @State private var retried = false
  @State private var problem: String?

  private var card: CompanionPlans.WorkflowCard? { CompanionPlans.workflowCard(message["metadata"]) }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let card {
        if retried {
          Text(L("Run retried")).font(.subheadline.weight(.semibold))
          CompanionCaption(text: L("The workflow starts over from the top."))
        } else if CompanionPlans.offersWorkflowRetry(card, live: live, admin: admin) {
          NativeCardButton(title: busy ? L("Retrying…") : L("Retry"), prominent: true, disabled: busy) {
            retry(card)
          }
        }
        NativeCardButton(title: L("View run")) { navigate(card.viewPath) }
        if let problem { CompanionCaption(text: problem, danger: true) }
      }
    }.task(id: card?.runID ?? "") { await load() }
  }

  @MainActor private func load() async {
    guard let card, card.failed else { return }
    admin = await companionViewerIsAdmin(api)
    guard admin else { return }
    live = (try? await api.get("/api/v1/workflows/workflow-runs/" + card.runID)) ?? .null
  }

  private func retry(_ card: CompanionPlans.WorkflowCard) {
    guard !busy, !retried else { return }
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        try await api.get("/api/v1/workflows/workflow-runs/" + card.runID + "/retry", "POST", [:])
        retried = true
      } catch {
        problem = NativeOutcomeCard.failure(error, L("Could not retry the run"))
      }
    }
  }
}
