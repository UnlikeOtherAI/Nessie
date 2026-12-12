import SwiftUI

/// The conversation's pending follow-up reminders: what the agent promised to come back to,
/// with the person's own way to cancel each one.
struct ConversationRemindersSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let thread: String
  let changed: (Bool) -> Void
  @State private var rows: [ChatValue] = []
  @State private var cursor: String?
  @State private var loaded = false
  @State private var loading = false
  @State private var problem: String?
  @State private var cancelling: Set<String> = []

  private func due(_ reminder: ChatValue) -> String {
    guard let date = chatDate(reminder["dueAt"].text) else { return "" }
    let style = Date.FormatStyle(date: .abbreviated, time: .shortened).locale(palette.contentLocale)
    return String(format: L("Due %@"), date.formatted(style))
  }

  @MainActor private func load(append: Bool = false) async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    var path = "/api/v1/messaging/threads/" + thread + "/reminders"
    if append, let cursor { path += "?cursor=" + cursor }
    do {
      let page = try await api.get(path)
      rows = (append ? rows : []) + page["reminders"].items
      cursor = page["nextCursor"].text.isEmpty ? nil : page["nextCursor"].text
      loaded = true
      problem = nil
      changed(!rows.isEmpty || cursor != nil)
    } catch where !Task.isCancelled { problem = L("Reminders could not be loaded. Try opening this conversation again.") } catch {}
  }

  @MainActor private func cancel(_ reminder: ChatValue) {
    guard !cancelling.contains(reminder.id) else { return }
    cancelling.insert(reminder.id)
    Task {
      defer { cancelling.remove(reminder.id) }
      do {
        try await api.get("/api/v1/messaging/threads/" + thread + "/reminders/" + reminder.id, "DELETE")
        rows.removeAll { $0.id == reminder.id }
        problem = nil
        changed(!rows.isEmpty || cursor != nil)
      } catch {
        problem = L("This reminder could not be cancelled. It may have already started.")
        await load()
      }
    }
  }

  var body: some View {
    NavigationStack {
      List {
        if let problem {
          Text(problem).foregroundStyle(palette.danger).listRowBackground(palette.surface)
        }
        ForEach(rows, id: \.self) { reminder in
          HStack {
            VStack(alignment: .leading, spacing: 2) {
              Text(reminder["note"].text)
              Text(due(reminder)).font(.caption).foregroundStyle(palette.textMuted)
            }
            Spacer()
            Button(L("Cancel")) { cancel(reminder) }
              .buttonStyle(.borderless).disabled(cancelling.contains(reminder.id))
          }.listRowBackground(palette.surface)
        }
        if cursor != nil {
          Button(L("Load more")) { Task { await load(append: true) } }.listRowBackground(palette.surface)
        }
      }
      .scrollContentBackground(.hidden).background(palette.surface)
      .foregroundStyle(palette.text).tint(palette.link)
      .navigationTitle(L("Follow-up reminders")).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(L("Done")) { dismiss() } }
      .task { await load() }
    }
    .background(NativeChatStatusInkObserver())
  }
}

/// Who the conversation is with: its name, what it is doing and, for an agent on a local model,
/// whether that model is reachable. The agent's own page is one press away for everything else.
struct ConversationAgentSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let agent: ChatValue
  let openPage: (String) -> Void
  @State private var availability: ChatValue?

  private var provider: String { agent["provider"].text }
  private var isLocal: Bool {
    ["local/ollama", "executor/chatgpt"].contains(provider) || !agent["localInferenceBindingId"].text.isEmpty
  }
  private var systemManaged: Bool { agent["systemManaged"].yes }

  @MainActor private func load() async {
    guard isLocal || systemManaged else { return }
    availability = try? await api.get("/api/v1/agents/" + agent.id + "/availability")
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          VStack(alignment: .leading, spacing: 2) {
            Text(agent["name"].text).font(.headline)
            if !agent["role"].text.isEmpty { Text(agent["role"].text).foregroundStyle(palette.textMuted) }
          }
          HStack {
            Circle().fill(statusColor).frame(width: 10, height: 10).accessibilityHidden(true)
            Text(statusLabel)
          }
          if let line = availabilityLine { Text(line).foregroundStyle(palette.textMuted) }
        }.listRowBackground(palette.surface)
        Section {
          Button(L("Open agent page")) { openPage("/admin/agents/" + agent.id) }
        }.listRowBackground(palette.surface)
      }
      .scrollContentBackground(.hidden).background(palette.surface)
      .foregroundStyle(palette.text).tint(palette.link)
      .navigationTitle(L("Agent")).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(L("Done")) { dismiss() } }
      .task { await load() }
    }
    .background(NativeChatStatusInkObserver())
  }

  private var statusColor: Color {
    switch agent["status"].text {
    case "error": return palette.danger
    case "executing", "thinking": return palette.link
    case "waiting_approval", "waiting_input": return palette.warning
    default: return palette.textMuted
    }
  }

  private var statusLabel: String {
    switch agent["status"].text {
    case "error": return L("Failed")
    case "executing": return L("Running")
    case "thinking": return L("Thinking…")
    case "waiting_approval", "waiting_input": return L("Waiting for an answer")
    case "offline": return L("Offline")
    default: return L("Idle")
    }
  }

  /// The web's availability sentence for a local model, from the same reading of the same record.
  private var availabilityLine: String? {
    guard let value = availability, isLocal || value["inference"] != .null else { return nil }
    let expires = chatDate(value["validUntil"].text)
    let state = expires.map { $0 > Date() } == true ? value["availability"].text : "unknown"
    let chatgpt = (value["inference"]["provider"].text.isEmpty ? provider : value["inference"]["provider"].text)
      == "executor/chatgpt"
    let reason = value["reason"].text
    if state == "offline" && reason == "needs_reauthorization" {
      return L(chatgpt ? "ChatGPT needs choosing again" : "Local model needs choosing again")
    }
    if chatgpt {
      switch state {
      case "online": return L("ChatGPT ready")
      case "offline": return L("ChatGPT computer offline")
      default: return L("ChatGPT availability unknown")
      }
    }
    if state == "offline" && reason == "not_shared" { return L("Local model not shared with your team") }
    if state == "online" && reason == "busy" { return L("Local model busy — new messages wait their turn") }
    if state == "online" && value["inference"]["sharedWithTeam"].yes {
      return String(format: L("Runs on %@, shared with your team"), value["inference"]["computerLabel"].text)
    }
    switch state {
    case "online": return L("Local model online")
    case "offline": return L("Local model offline")
    default: return L("Local model availability unknown")
    }
  }
}
