import NessieUI
import SwiftUI

/// The schedules of a dashboard's own conversation, read-only, as the web's Triggers section lists them
/// there: live ones first, then the one-off schedules that have run. Asking in the conversation changes them.
struct DashboardTriggersPanel: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let dashboard: String
  let agent: ChatValue
  let revision: Int
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var loaded = false
  @State private var failed = false
  @State private var mailboxes = TriggerMailboxes()
  private var watchesMail: Bool { live.contains { TriggerMailbox($0) != nil } }

  private var live: [ChatValue] { rows.filter { !$0["done"].yes } }
  private var done: [ChatValue] { rows.filter { $0["done"].yes } }

  /// Only an email or arrival watch has a page a reader who cannot manage it may open.
  private func opens(_ trigger: ChatValue) -> Bool {
    ConversationTriggerFacts.isWatch(trigger) || ConversationTriggerFacts.isEmailReceived(trigger)
  }

  @MainActor private func read(forceNetwork: Bool) async {
    do {
      let value = try await api.get(
        "/api/v1/integrations/dashboards/" + dashboard + "/triggers", forceNetwork: forceNetwork)
      guard api.isActive, !Task.isCancelled else { return }
      rows = value.items
      failed = false
      loaded = true
    } catch where api.isActive && !Task.isCancelled {
      if chatAccessLost(error) {
        rows = []
        loaded = false
      }
      failed = true
    } catch {}
  }

  @ViewBuilder private func row(_ trigger: ChatValue) -> some View {
    let open: (() -> Void)? = opens(trigger) ? { navigate("/admin/automations/triggers/" + trigger.id) } : nil
    ConversationTriggerRow(
      trigger: trigger, readOnly: true, completed: trigger["done"].yes, open: open,
      mailboxes: mailboxes, openMailbox: navigate)
  }

  var body: some View {
    NessieList {
      NessieListSection {
        // swiftlint:disable:next line_length
        Text(L("Ask in this conversation to schedule dashboard updates, review their instructions, or cancel your scheduled work."))
          .font(.footnote).foregroundStyle(palette.textMuted).nessiePageMargin()
        ForEach(live, id: \.id) { trigger in VStack(spacing: 0) { row(trigger) } }
        if failed {
          NessieErrorState(L("Could not load dashboard schedules."), layout: .inline) {
            Task { await read(forceNetwork: true) }
          }
        } else if !loaded {
          NessieSpinner(L("Loading dashboard schedules…"))
        } else if rows.isEmpty {
          NessieEmptyState(String(format: L("%@ has no triggers in this conversation yet."), agent["name"].text))
        }
      }
      if !done.isEmpty {
        NessieListSection(L("Completed")) {
          ForEach(done, id: \.id) { trigger in VStack(spacing: 0) { row(trigger) } }
        }
      }
    }
    .task(id: [api.owner, dashboard, String(revision)]) { await read(forceNetwork: revision > 0) }
    .task(id: [api.owner, agent.id, String(revision), String(watchesMail)]) {
      if watchesMail { mailboxes = await TriggerMailboxes.read(api, agent: agent.id) }
    }
    .refreshable { await read(forceNetwork: true) }
  }
}
