import SwiftUI

/// Domain A6: Automations, Triggers, Batch Jobs & Workflow Designer.
struct AdminAutomationsRouter: View {
  let session: AdminSession

  var body: some View {
    switch session.route.section {
    case .trigger(let id): AutoTrigger(session: session, id: id).id(id)
    case .newBatch: AutoNewBatch(session: session)
    case .batch(let id): AutoBatch(session: session, id: id).id(id)
    case .newWorkflow: AutoDesigner(session: session, id: nil)
    case .workflowDesigner(let id): AutoDesigner(session: session, id: id).id(id)
    default: AutoHome(session: session)
    }
  }
}

/// Schedules and triggers, batch jobs, and workflows of several steps, one tab each (`Automations.tsx`).
private struct AutoHome: View {
  let session: AdminSession
  @State private var tab: String
  /// An agent's own page sends a person here to add a trigger by hand: once, not at every return to the tab.
  @State private var creating: Bool

  private static let tabs = ["triggers", "batch-jobs", "workflows"]

  init(session: AdminSession) {
    self.session = session
    _tab = State(initialValue: Self.tab(session.query))
    _creating = State(initialValue: session.query["new"] == "1")
  }

  /// The tab an address names.
  private static func tab(_ query: [String: String]) -> String {
    let named = query["tab"] ?? ""
    return tabs.contains(named) ? named : "triggers"
  }

  private var strip: AutoItem {
    .tabs("automations", adminText("triggers.automations.ariaLabel"), tab, [
      AutoChoice("triggers", adminText("triggers.automations.tabs.triggers")) { tab = "triggers" },
      AutoChoice("batch-jobs", adminText("triggers.automations.tabs.batchJobs")) { tab = "batch-jobs" },
      AutoChoice("workflows", adminText("triggers.automations.tabs.workflows")) { tab = "workflows" }
    ])
  }

  var body: some View {
    page.onChange(of: session.query) { _, next in tab = Self.tab(next) }
  }

  @ViewBuilder private var page: some View {
    let query = session.query
    if tab == "batch-jobs" {
      AutoBatchList(session: session, tabs: strip)
    } else if tab == "workflows" {
      AutoWorkflows(session: session, tabs: strip)
    } else if let trigger = Auto.filled(query["trigger"]) {
      // An older link to one trigger of the list.
      AutoTrigger(session: session, id: trigger).id(trigger)
    } else if let space = Auto.filled(query["documentSpace"]), let page = Auto.filled(query["documentPage"]) {
      AutoDocumentTrigger(session: session, spaceID: space, pageID: page)
    } else {
      AutoTriggers(session: session, tabs: strip, creating: $creating)
    }
  }
}
