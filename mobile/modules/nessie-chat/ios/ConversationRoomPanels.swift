import NessieUI
import SwiftUI

/// The workflows installed on this channel: what runs here, its last run, and the controls the
/// web's Automations section offers (run now for a member, pause or resume for an admin).
struct ConversationAutomationsPanel: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channelID: String
  let canPause: Bool
  let navigate: (String) -> Void
  @State private var installations: [ChatValue] = []
  @State private var names: [String: String] = [:]
  @State private var lastRuns: [String: ChatValue] = [:]
  @State private var loaded = false
  @State private var problem: String?
  @State private var notice: String?
  @State private var busy: Set<String> = []

  private func status(_ value: String) -> String {
    switch value {
    case "disabled": return L("Disabled")
    case "draft": return L("Draft")
    case "paused": return L("Paused")
    default: return L("Active")
    }
  }

  private func runStatus(_ value: String) -> String {
    switch value {
    case "pending": return L("Pending")
    case "running": return L("Running")
    case "waiting_approval": return L("Waiting for approval")
    case "waiting_input": return L("Waiting for input")
    case "failed": return L("Failed")
    case "cancelled": return L("Cancelled")
    default: return L("Completed")
    }
  }

  private func lastRun(_ installation: ChatValue) -> String {
    guard let run = lastRuns[installation.id] else { return L("Never run") }
    return String(
      format: L("Last run: %@ %@"), runStatus(run["status"].text), palette.relative(run["createdAt"].text))
  }

  @MainActor private func load() async {
    do {
      let list = try await api.get(
        "/api/v1/workflows/workflow-installations?channelId=" + channelID + "&limit=100", forceNetwork: true).items
      let templates = (try? await api.get("/api/v1/workflows?limit=100", forceNetwork: true).items) ?? []
      names = Dictionary(templates.map { ($0.id, $0.label) }, uniquingKeysWith: { first, _ in first })
      installations = list
      for installation in list {
        if let runs = try? await api.get(
          "/api/v1/workflows/workflow-installations/" + installation.id + "/runs",
          forceNetwork: true),
          let first = runs.items.first
        {
          lastRuns[installation.id] = first
        }
      }
      loaded = true
      problem = nil
    } catch where !Task.isCancelled {
      if chatAccessLost(error) { (installations, lastRuns) = ([], [:]) }
      problem = error.localizedDescription
    } catch {}
  }

  @MainActor private func change(_ installation: ChatValue, message: String, _ work: @escaping () async throws -> Void) {
    guard !busy.contains(installation.id) else { return }
    busy.insert(installation.id)
    Task {
      defer { busy.remove(installation.id) }
      do {
        try await work()
        notice = message
        problem = nil
        await load()
      } catch {
        notice = nil
        problem = error.localizedDescription
      }
    }
  }

  var body: some View {
    List {
      if let notice { Text(notice).foregroundStyle(palette.textMuted).listRowBackground(palette.surface) }
      ForEach(installations, id: \.self) { installation in
        let name = names[installation["workflowTemplateId"].text] ?? L("Workflow")
        VStack(alignment: .leading, spacing: 4) {
          HStack {
            Text(name).font(.headline)
            Text(status(installation["status"].text)).font(.caption).foregroundStyle(palette.textMuted)
          }
          Text(lastRun(installation)).font(.caption).foregroundStyle(palette.textMuted)
          HStack(spacing: 16) {
            Button(L("Run now")) {
              change(installation, message: String(format: L("%@ is running."), name)) {
                try await api.get("/api/v1/workflows/workflow-installations/" + installation.id + "/run", "POST", [:])
              }
            }.disabled(installation["status"].text != "active")
            if canPause {
              let paused = installation["status"].text == "paused"
              Button(L(paused ? "Resume" : "Pause")) {
                change(
                  installation,
                  message: String(format: L(paused ? "%@ is active again." : "%@ is paused."), name)
                ) {
                  try await api.get(
                    "/api/v1/workflows/workflow-installations/" + installation.id, "PATCH",
                    ["status": paused ? "active" : "paused"])
                }
              }
            }
            Button(L("Open")) {
              navigate("/admin/automations?tab=workflows&installation=" + installation.id)
            }
          }.buttonStyle(.borderless).disabled(busy.contains(installation.id))
        }.listRowBackground(palette.surface)
      }
      if let problem {
        PanelNotice(text: problem + " · " + L("Try again"), failed: true)
          .onTapGesture { Task { await load() } }
      } else if loaded && installations.isEmpty {
        PanelNotice(text: L("No automations on this channel"))
      }
    }
    .listStyle(.plain).scrollContentBackground(.hidden).background(palette.surface)
    .foregroundStyle(palette.text).tint(palette.link)
    .task(id: channelID) { await load() }.refreshable { await load() }
  }
}

/// The Agents shortcut uses the Members roster's agent group and the same access checks.
struct ConversationAgentsPanel: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let context: ConversationContext
  let navigate: (String) -> Void
  @State private var query = ""

  var body: some View {
    List {
      NessieSearchField(text: $query, placeholder: L("Search agents")).listRowBackground(palette.surface)
      ChannelInfoAgentsView(
        api: api, channel: context.channel, directory: context.directory, boundAgents: context.boundAgents,
        navigate: navigate, onChannelUpdated: { _ in
          NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        }, query: query)
      if context.readsExchanges {
        Button(L("Create agent")) { navigate("/admin/agents/new") }.listRowBackground(palette.surface)
      }
    }
    .scrollContentBackground(.hidden).background(palette.surface)
    .foregroundStyle(palette.text).tint(palette.link)
  }
}
