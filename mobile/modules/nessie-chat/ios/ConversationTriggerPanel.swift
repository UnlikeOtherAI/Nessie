import SwiftUI

/// What wakes the agent this conversation is with, as its Triggers section lists it: each live
/// trigger, when it runs next and last ran, and the controls a person runs it by. Creating and
/// editing stay on the trigger's own page, one press away.
struct AgentTriggersPanel: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let agent: ChatValue
  /// The conversation's thread: the web narrows the list to the triggers that post in it.
  let thread: String
  let navigate: (String) -> Void
  @State private var triggers: [ChatValue] = []
  @State private var loaded = false
  @State private var problem: String?
  @State private var busy: Set<String> = []

  private var shown: [ChatValue] {
    triggers.filter { $0["done"] != .flag(true) && (thread.isEmpty || $0["targetThreadId"].text == thread) }
  }

  private func page(_ trigger: ChatValue) -> String {
    "/admin/automations/triggers/" + trigger.id
  }

  private func title(_ trigger: ChatValue) -> String {
    [trigger["name"].text, trigger["description"].text].first { !$0.isEmpty } ?? L("Trigger")
  }

  private func state(_ trigger: ChatValue) -> String {
    switch trigger["status"].text {
    case "paused": return L("Paused")
    case "error": return L("Failed")
    case "needs_reauthorization": return L("Reauthorise")
    default: return L("Active")
    }
  }

  private func times(_ trigger: ChatValue) -> String {
    var parts: [String] = []
    if trigger["status"].text == "active", !trigger["nextRunAt"].text.isEmpty {
      parts.append(String(format: L("Next run: %@"), palette.relative(trigger["nextRunAt"].text)))
    }
    parts.append(
      trigger["lastFiredAt"].text.isEmpty
        ? L("It has not run yet.")
        : String(format: L("Last ran %@"), palette.relative(trigger["lastFiredAt"].text)))
    return parts.joined(separator: " · ")
  }

  /// Types that can be started by hand; a column, a document change and an event wait for theirs.
  private func canRunNow(_ trigger: ChatValue) -> Bool {
    guard trigger["status"].text == "active" else { return false }
    switch trigger["type"].text {
    case "scheduled", "interval", "manual": return true
    case "webhook": return trigger["config"]["sentry"] == .null
    default: return false
    }
  }

  @MainActor private func load() async {
    do {
      triggers = try await api.get("/api/v1/workflows/agents/" + agent.id + "/triggers?state=live").items
      loaded = true
      problem = nil
    } catch where !Task.isCancelled { problem = error.localizedDescription } catch {}
  }

  @MainActor private func act(_ trigger: ChatValue, _ path: String, _ body: [String: Any] = [:]) {
    guard !busy.contains(trigger.id) else { return }
    busy.insert(trigger.id)
    Task {
      defer { busy.remove(trigger.id) }
      do {
        try await api.get(path, "POST", body)
        problem = nil
        await load()
      } catch { problem = error.localizedDescription }
    }
  }

  private func controls(_ trigger: ChatValue) -> some View {
    HStack(spacing: 16) {
      if canRunNow(trigger) {
        Button(L("Run now")) {
          act(trigger, "/api/v1/workflows/triggers/" + trigger.id + "/fire", [
            "dedupeKey": UUID().uuidString,
            "payload": ["agentId": agent.id, "triggerType": trigger["type"].text],
            "prompt": String(format: L("Run %@ from its schedule."), agent["name"].text),
          ])
        }
      }
      switch trigger["status"].text {
      case "active": Button(L("Pause")) { act(trigger, "/api/v1/workflows/triggers/" + trigger.id + "/pause") }
      case "paused", "error": Button(L("Resume")) { act(trigger, "/api/v1/workflows/triggers/" + trigger.id + "/resume") }
      case "needs_reauthorization": Button(L("Reauthorise")) { navigate(page(trigger)) }
      default: EmptyView()
      }
    }.buttonStyle(.borderless).disabled(busy.contains(trigger.id))
  }

  var body: some View {
    List {
      ForEach(shown, id: \.self) { trigger in
        VStack(alignment: .leading, spacing: 4) {
          Button { navigate(page(trigger)) } label: {
            HStack {
              Text(title(trigger)).font(.headline).foregroundStyle(palette.text)
              Text(state(trigger)).font(.caption).foregroundStyle(palette.textMuted)
              Spacer()
              Image(systemName: "chevron.right").font(.caption).foregroundStyle(palette.textMuted)
                .accessibilityHidden(true)
            }.contentShape(Rectangle())
          }.buttonStyle(.plain)
          if ["error", "needs_reauthorization"].contains(trigger["status"].text),
            !trigger["healthDetail"].text.isEmpty
          {
            Text(trigger["healthDetail"].text).font(.caption).foregroundStyle(palette.danger)
          }
          Text(times(trigger)).font(.caption).foregroundStyle(palette.textMuted)
          controls(trigger)
        }.listRowBackground(palette.surface)
      }
      if let problem {
        PanelNotice(text: problem + " · " + L("Try again"), failed: true)
          .onTapGesture { Task { await load() } }
      } else if loaded && shown.isEmpty {
        PanelNotice(text: String(format: L("%@ has no triggers in this conversation yet."), agent["name"].text))
      }
    }
    .listStyle(.plain).scrollContentBackground(.hidden).background(palette.surface)
    .foregroundStyle(palette.text).tint(palette.link)
    .task(id: agent.id) { await load() }.refreshable { await load() }
  }
}
