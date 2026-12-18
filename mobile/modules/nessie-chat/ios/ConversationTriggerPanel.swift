import NessieUI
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
  let rights: ConversationTriggerAccess
  let revision: Int
  let offersMove: Bool
  let moving: Bool
  let move: () -> Void
  let emailSetup: () -> Void
  let navigate: (String) -> Void
  @State private var triggers: [ChatValue] = []
  @State private var sources: [ChatValue] = []
  @State private var triggerError: String?
  @State private var sourceError: String?
  @State private var triggerRead = UUID()
  @State private var sourceRead = UUID()
  @State private var triggersReady = false
  @State private var sourcesReady = false
  private var settled: Bool { (rights.reader == nil || triggersReady) && (!rights.sources || sourcesReady) }
  @State private var problem: String?
  @State private var busy: Set<String> = []

  private var shown: [ChatValue] {
    ConversationTriggerAccess.live(triggers, thread: thread)
  }

  private var other: [ChatValue] {
    ConversationTriggerAccess.other(sources, thread: thread, live: shown)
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

  @MainActor private func readTriggers() async {
    guard let reader = rights.reader else { return }
    let token = UUID()
    triggerRead = token
    triggersReady = false
    defer { if api.isActive && !Task.isCancelled && triggerRead == token { triggersReady = true } }
    do {
      let path = "/api/v1/workflows/agents/" + agent.id + "/triggers?state=live"
      let rows = try await api.get(path)
      guard api.isActive, !Task.isCancelled, token == triggerRead else { return }
      triggers = rows.items
      triggerError = nil
    } catch where api.isActive && !Task.isCancelled && token == triggerRead {
      triggers = []
      let status = (error as? ChatFailure)?.status
      triggerError = reader == .dmPerson && (status == 403 || status == 404) ? nil : error.localizedDescription
    } catch {}
  }

  @MainActor private func readSources() async {
    guard rights.sources else { return }
    let token = UUID()
    sourceRead = token
    sourcesReady = false
    defer { if api.isActive && !Task.isCancelled && sourceRead == token { sourcesReady = true } }
    do {
      let rows = try await api.get("/api/v1/agents/threads/" + thread + "/sources")
      guard api.isActive, !Task.isCancelled, token == sourceRead else { return }
      sources = rows.items
      sourceError = nil
    } catch where api.isActive && !Task.isCancelled && token == sourceRead {
      sources = []
      // An older server has no sources route. Its trigger rows are still usable.
      sourceError = (error as? ChatFailure)?.status == 404 ? nil : error.localizedDescription
    } catch {}
  }

  @MainActor private func load() async {
    async let first: Void = readTriggers()
    await readSources()
    await first
  }

  @MainActor private func act(_ trigger: ChatValue, _ path: String, _ body: [String: Any] = [:]) {
    guard rights.reader == .manager, api.isActive, !busy.contains(trigger.id) else { return }
    busy.insert(trigger.id)
    Task {
      defer { busy.remove(trigger.id) }
      do {
        try await api.get(path, "POST", body)
        problem = nil
        await readTriggers()
      } catch { problem = error.localizedDescription }
    }
  }

  private func controls(_ trigger: ChatValue) -> some View {
    NessieButtonRow {
      if canRunNow(trigger) {
        NessieLink(L("Run now")) {
          act(trigger, "/api/v1/workflows/triggers/" + trigger.id + "/fire", [
            "dedupeKey": UUID().uuidString,
            "payload": ["agentId": agent.id, "triggerType": trigger["type"].text],
            "prompt": String(format: L("Run %@ from its schedule."), agent["name"].text),
          ])
        }
      }
      switch trigger["status"].text {
      case "active": NessieLink(L("Pause")) { act(trigger, "/api/v1/workflows/triggers/" + trigger.id + "/pause") }
      case "paused", "error": NessieLink(L("Resume")) { act(trigger, "/api/v1/workflows/triggers/" + trigger.id + "/resume") }
      case "needs_reauthorization": NessieLink(L("Reauthorise")) { navigate(page(trigger)) }
      default: EmptyView()
      }
    }.disabled(busy.contains(trigger.id)).nessiePageMargin()
  }

  @ViewBuilder private func row(_ trigger: ChatValue) -> some View {
    let opensPage = rights.reader == .manager || rights.reader == .dmPerson
    let open: (() -> Void)? = opensPage ? { navigate(page(trigger)) } : nil
    NessieListRow(
      title(trigger), subtitle: times(trigger), meta: state(trigger),
      accessory: opensPage ? .chevron : .none, action: open)
    if rights.reader == .manager {
      if ["error", "needs_reauthorization"].contains(trigger["status"].text),
        !trigger["healthDetail"].text.isEmpty {
        NessieNotice(trigger["healthDetail"].text, tone: .danger)
      }
      controls(trigger)
    }
  }

  private func source(_ value: ChatValue) -> some View {
    let name = value["name"].text
    let kind = value["kind"].text
    let label = ConversationRules.sourceLabel(kind) ?? L("Trigger")
    let leading = ConversationRules.icon(kind).map { NessieRowLeading.icon($0) } ?? .none
    return NessieListRow(name.isEmpty ? label : name, subtitle: name.isEmpty ? nil : label, leading: leading)
  }

  var body: some View {
    NessieList {
      NessieListSection {
        ForEach(shown, id: \.id) { trigger in row(trigger) }
        if let triggerError {
          NessieErrorState(triggerError, layout: .inline) { Task { await readTriggers() } }
        }
        if let problem {
          NessieNotice(problem, tone: .danger, onDismiss: { self.problem = nil })
        }
      }
      NessieListSection(other.isEmpty ? nil : L("Also posts here")) {
        ForEach(other, id: \.id) { value in source(value) }
        if let sourceError {
          NessieErrorState(sourceError, layout: .inline) { Task { await readSources() } }
        }
        if !settled {
          NessieSpinner(L("Loading…"))
        } else if shown.isEmpty && other.isEmpty && triggerError == nil && sourceError == nil {
          NessieEmptyState(String(format: L("%@ has no triggers in this conversation yet."), agent["name"].text))
        }
        if offersMove {
          NessieButton(
            L("Move updates to a new conversation"), icon: .arrowUpRight, variant: .plain,
            fullWidth: true, isLoading: moving, action: move)
            .disabled(moving)
        }
        if rights.emailSetup {
          NessieButton(L("Set up email triggers"), icon: .mail, variant: .plain, fullWidth: true, action: emailSetup)
        }
      }
    }
    .task(id: [api.owner, agent.id, thread, String(revision)]) { await load() }
    .refreshable { await load() }
    .onDisappear {
      triggerRead = UUID()
      sourceRead = UUID()
    }
  }
}
