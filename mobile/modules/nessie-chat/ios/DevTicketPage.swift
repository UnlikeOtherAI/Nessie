import NessieUI
import SwiftUI

/// One ticket's development: where it stands, the coding sessions working it, where it
/// may run, and what has happened. The ticket itself stays on its board; this screen
/// is how its code is getting written.
struct DevTicketPage: View {
  let api: ChatAPI
  let taskID: String
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var title = ""
  @State private var links: [DevTicketLink] = []
  @State private var stage = ""
  /// Only its live verification is read and shown here: the ticket is worked on from its board.
  @StateObject private var ticket: TicketStore

  init(api: ChatAPI, taskID: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.taskID = taskID
    self.navigate = navigate
    _ticket = StateObject(wrappedValue: TicketStore(
      api: api, projectID: "", board: nil, taskID: taskID, canWrite: false))
  }

  private struct VerificationRead: Equatable {
    let revision: Int
    let stage: String
  }

  var body: some View {
    List {
      DevRead(
        api: api, path: "/api/v1/executors/dev/work/" + ClientsLink.segment(taskID), loadingKey: "ticket.loading",
        errorKey: "ticket.loadError", revision: revision
      ) { data in
        DevTicketVerification(store: ticket)
        DevTicketStanding(data: data)
        DevTicketWaiting(sessions: data["sessions"].items, navigate: navigate)
        DevTicketSessions(
          api: api, taskID: taskID, sessions: data["sessions"].items, navigate: navigate, moved: { revision += 1 })
        DevTicketUsage(usage: data["usage"])
        DevTicketBuilds(data: data)
        DevPlacementSection(api: api, taskID: taskID)
        DevTicketEvents(events: data["events"].items, navigate: navigate)
          .onAppear { adopt(data) }
          .onChange(of: data) { _, next in adopt(next) }
      }
    }
    .refreshable { revision += 1 }
    .task(id: ClientsGrant(api)) {
      DevSnapshots.shared.prefetch(api, "/api/v1/executors/dev/placement/" + ClientsLink.segment(taskID))
    }
    .navigationTitle(title.isEmpty ? devText("ticket.title") : title)
    .toolbar {
      if !links.isEmpty {
        NessieBarItems {
          NessieMoreButton(items: links.map { link in
            NessieMenuItem(id: link.path, link.label, icon: link.icon) { navigate(link.path) }
          })
        }
      }
    }
    // A ticket that moves on may have been merged or deployed, so its checks are read again.
    .task(id: VerificationRead(revision: revision, stage: stage)) {
      guard !stage.isEmpty else { return }
      ticket.onOpenRoute = navigate
      await ticket.readVerification()
    }
  }

  /// The bar names the ticket and offers its board, its conversation and its workflow once they are known.
  private func adopt(_ data: ChatValue) {
    // The bar is one line; the ticket's full name is the screen's first row.
    title = DevWords.ticketKey(data) ?? ""
    stage = data["stage"].text
    links = [
      DevTicketLink(label: devText("ticket.openTicket"), icon: .ticket, path: data["ticketPath"].text),
      DevTicketLink(label: devText("ticket.openConversation"), icon: .conversations, path: data["threadPath"].text),
      DevTicketLink(
        label: devText("workflows.v2.ticket"), icon: .automations,
        path: "/admin/automations/workflows/designer?schema=2&view=ticket&ticket=" + ClientsLink.segment(taskID))
    ].filter { !$0.path.isEmpty }
  }
}

private struct DevTicketLink {
  let label: String
  let icon: NessieIconName
  let path: String
}

/// Where the ticket's delivery and its live checks stand, as its sheet shows them, to read only.
/// A ticket without live checks has no such part.
private struct DevTicketVerification: View {
  @ObservedObject var store: TicketStore

  var body: some View {
    if store.verification?["state"].text.isEmpty == false || store.readFailed("verification") {
      Section { TicketLiveVerification(store: store) }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
    }
  }
}

/// Where the ticket stands: its stage and why, its project and board, who works it, its pull request.
private struct DevTicketStanding: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.openURL) private var openURL
  let data: ChatValue

  var body: some View {
    Section {
      VStack(alignment: .leading, spacing: 6) {
        Text(data["title"].text).font(.headline).fixedSize(horizontal: false, vertical: true)
        HStack(spacing: 8) {
          DevWords.stagePill(data["stage"].text)
          if let reason = DevWords.stageReason(data) {
            Text(reason).font(.subheadline).foregroundStyle(palette.textMuted)
          }
        }
        let place = [data["project"]["name"].text, data["board"]["name"].text].filter { !$0.isEmpty }
        if !place.isEmpty {
          Text(place.joined(separator: " · ")).font(.subheadline).foregroundStyle(palette.textMuted)
        }
        let agent = data["agent"]["name"].text
        if !agent.isEmpty {
          Text(devText("ticket.workedBy", ["name": agent])).font(.subheadline).foregroundStyle(palette.textMuted)
        }
      }
      .padding(.vertical, 2)
      .accessibilityElement(children: .combine)
      let pull = data["pullRequest"]
      if pull != .null, let url = URL(string: pull["url"].text), url.scheme == "https" {
        Button { openURL(url) } label: {
          HStack {
            Text(devText("ticket.pullRequest", ["number": String(pull["number"].count)]) + " · " + DevWords.pull(pull))
            Spacer()
            Image(systemName: "arrow.up.right").accessibilityHidden(true)
          }
        }
      }
    }
  }
}

/// A session that waits on a person, and where that person answers it.
private struct DevTicketWaiting: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.openURL) private var openURL
  let sessions: [ChatValue]
  let navigate: (String) -> Void

  var body: some View {
    let waiting = sessions.filter { $0["waiting"] != .null }
    if !waiting.isEmpty {
      Section {
        ForEach(waiting, id: \.self) { session in
          VStack(alignment: .leading, spacing: 10) {
            Label {
              Text(devText("ticket.waiting." + session["waiting"]["kind"].text, ["title": session["title"].text]))
                .fixedSize(horizontal: false, vertical: true)
            } icon: {
              Image(systemName: "exclamationmark.circle.fill").foregroundStyle(palette.warning)
            }
            // A T3 Code thread is answered in T3 Code; Nessie Computer's own session on its own screen.
            if session["source"].text == "t3", let url = URL(string: session["openUrl"].text), url.scheme == "https" {
              Button { openURL(url) } label: {
                // A row gives a label's picture a column of its own; here it follows the words.
                HStack(spacing: 6) {
                  Text(devText("ticket.answerInT3"))
                  Image(systemName: "arrow.up.right").accessibilityHidden(true)
                }
              }
              .buttonStyle(.borderedProminent)
            } else if !session["watchPath"].text.isEmpty {
              Button(devText("ticket.answerHere")) { navigate(session["watchPath"].text) }
                .buttonStyle(.borderedProminent)
            }
          }
          .padding(.vertical, 4)
          .accessibilityIdentifier("nessie.native.dev.waiting")
        }
      }
      .listRowBackground(palette.warning.opacity(0.12))
    }
  }
}

private struct DevTicketSessions: View {
  @Environment(\.openURL) private var openURL
  let api: ChatAPI
  let taskID: String
  let sessions: [ChatValue]
  let navigate: (String) -> Void
  let moved: () -> Void

  /// Opening the thread in T3 Code and moving it on its shelves, under the row they are about.
  @ViewBuilder private func actions(_ session: ChatValue) -> some View {
    let link = URL(string: session["openUrl"].text).flatMap { $0.scheme == "https" ? $0 : nil }
    let organizes = session["source"].text == "t3" && session["organize"]["canOrganize"].yes
      && session["machine"] != .null
    if link != nil || organizes {
      HStack {
        if let link {
          NessieButton(devText("ticket.openInT3"), variant: .plain, size: .compact) { openURL(link) }
        }
        Spacer()
        if organizes {
          DevOrganizeMenu(
            api: api, subject: .session(session), ticketScope: true, navigate: navigate, moved: moved,
            label: { NessieIcon(.more).frame(minWidth: 44, minHeight: 44) })
        }
      }
    }
  }

  /// A helper started by another session sits under it.
  private var ordered: [(session: ChatValue, child: Bool)] {
    let ids = Set(sessions.map { $0["id"].text })
    let roots = sessions.filter { $0["parentId"].text.isEmpty || !ids.contains($0["parentId"].text) }
    return roots.flatMap { root in
      [(root, false)] + sessions.filter { $0["parentId"].text == root["id"].text }.map { ($0, true) }
    }
  }

  /// Where a session opens: its log for a T3 Code thread, Nessie's own screen otherwise.
  private func path(_ session: ChatValue) -> String {
    session["source"].text == "t3"
      ? DevRoute.sessionLog(taskID, session["id"].text) : session["watchPath"].text
  }

  var body: some View {
    Section {
      if sessions.isEmpty { Text(devText("ticket.noSessions")) }
      ForEach(ordered, id: \.session) { row in
        let target = path(row.session)
        DevSessionRow(session: row.session, child: row.child, open: target.isEmpty ? nil : { navigate(target) })
        actions(row.session)
      }
    } header: {
      Text(devText("ticket.sessions.title"))
    } footer: {
      Text(devText("ticket.sessions.description"))
    }
  }
}

/// What the ticket's T3 Code sessions used, by role, model and effort, so a costly model,
/// a review or a run of retries stands out. A count nobody reported says so.
private struct DevTicketUsage: View {
  let usage: ChatValue

  var body: some View {
    if usage != .null {
      Section {
        if usage["rows"].items.isEmpty { Text(devText("ticket.usage.none")) }
        ForEach(usage["rows"].items, id: \.self) { row in
          NessieListRow(title(row), subtitle: details(row), titleLines: 3, subtitleLines: 6)
        }
        if usage["missingRuns"].count > 0 {
          DevNote(text: devText("ticket.usage.missing", ["amount": String(usage["missingRuns"].count)]))
        }
      } header: {
        Text(devText("ticket.usage.title"))
      } footer: {
        Text(devText("ticket.usage.description"))
      }
    }
  }

  private func title(_ row: ChatValue) -> String {
    let models = row["models"].items.map(\.text).joined(separator: ", ")
    let effort = row["effort"].text
    return [models.isEmpty ? devText("ticket.usage.unknownModel") : models, effort]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func details(_ row: ChatValue) -> String {
    let runs = ["failed": row["failedRuns"].count, "restarts": row["restarts"].count]
    let work = [
      devWord("sessionRole", row["role"].text),
      devText("ticket.usage.runs", ["amount": String(row["runs"].count)]),
    ] + ["failed", "restarts"].compactMap { key in
      guard let count = runs[key], count > 0 else { return nil }
      return devText("ticket.usage." + key, ["amount": String(count)])
    }
    let tokens = [("input", "inputTokens"), ("cached", "cacheReadTokens"), ("output", "outputTokens")].map { line in
      devText("ticket.usage.line." + line.0, ["amount": amount(row, row[line.1])])
    }
    return work.joined(separator: " · ") + "\n" + tokens.joined(separator: " · ")
  }

  private func amount(_ row: ChatValue, _ value: ChatValue) -> String {
    guard value != .null else { return devText("ticket.usage.notReported") }
    let compact = value.count.formatted(
      .number.notation(.compactName).precision(.fractionLength(0...1)).locale(chatLocale()))
    return row["incompleteRuns"].count > 0 ? devText("ticket.usage.atLeast", ["amount": compact]) : compact
  }
}

private struct DevTicketEvents: View {
  @EnvironmentObject private var palette: ChatPalette
  let events: [ChatValue]
  let navigate: (String) -> Void

  var body: some View {
    Section(devText("ticket.events.title")) {
      if events.isEmpty { Text(devText("ticket.events.none")) }
      ForEach(events, id: \.self) { event in
        VStack(alignment: .leading, spacing: 2) {
          Text(DevTime.dateTime(event["at"].text)).font(.caption).foregroundStyle(palette.textMuted)
          Text(line(event)).fixedSize(horizontal: false, vertical: true)
          if !event["repositoryTriggerId"].text.isEmpty {
            Button(devText("triggers.facts.recentDeliveries")) {
              navigate("/admin/automations/triggers/" + ClientsLink.segment(event["repositoryTriggerId"].text))
            }.buttonStyle(.borderless).font(.caption)
          }
        }
        .accessibilityElement(children: .combine)
      }
    }
  }

  /// An event kind the app has words for, then its own detail; any other kind shows only its detail.
  private func line(_ event: ChatValue) -> String {
    if event["kind"].text.hasPrefix("repository_feedback") {
      let status = event["repositoryFeedbackStatus"].text.isEmpty
        ? (event["kind"].text == "repository_feedback_sent" ? "sent"
          : event["kind"].text == "repository_feedback_unverified" ? "unverified" : "observed")
        : event["repositoryFeedbackStatus"].text
      let word = devText("triggers.repository.feedback." + status)
      return [event["detail"].text, word].filter { !$0.isEmpty }.joined(separator: " · ")
    }
    let key = "ticket.events.kind." + event["kind"].text
    let kind = devText(key)
    return [kind == key ? nil : kind, event["detail"].text.isEmpty ? nil : event["detail"].text]
      .compactMap { $0 }.joined(separator: ": ")
  }
}

/// The builds the ticket's revision ran: coverage of the current head and each job with its phase.
private struct DevTicketBuilds: View {
  @EnvironmentObject private var palette: ChatPalette
  let data: ChatValue

  var body: some View {
    let builds = data["builds"]
    if !builds["jobs"].items.isEmpty || builds["coverage"] != .null { section(builds) }
  }

  private func section(_ builds: ChatValue) -> some View {
    Section(devText("machines.columns.builds")) {
      let coverage = builds["coverage"]
      if coverage != .null {
        VStack(alignment: .leading, spacing: 2) {
          Text(devWord("build.revision", coverage["status"].text)).font(.caption)
          let head = coverage["head"].text
          Text(devText("build.revision.current") + " · "
            + (head.isEmpty ? devText("sessionState.unknown") : String(head.prefix(12))))
          .font(.caption.monospaced()).foregroundStyle(palette.textMuted)
        }
      }
      ForEach(builds["jobs"].items, id: \.id) { job in
        NessieListRow(
          job["name"].text.isEmpty ? devText("machines.columns.builds") : job["name"].text,
          subtitle: job["project"].text,
          meta: devDetails(devWord("build.phase", job["phase"].text), job["sign"].text.isEmpty
            ? "" : devWord("build.sign", job["sign"].text)))
      }
    }
  }
}

/// Where a ticket's work may run: the platform it needs and, when a person wants one in
/// particular, the machine. Every machine is listed with whether it can take the work
/// now and, if not, the one reason why. A choice is saved when it is made.
struct DevPlacementSection: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let taskID: String
  @State private var saved: ChatValue?
  @State private var pending = false
  @State private var failed = false

  private var path: String { "/api/v1/executors/dev/placement/" + ClientsLink.segment(taskID) }

  var body: some View {
    DevRead(
      api: api, path: path, loadingKey: "placement.loading", errorKey: "placement.loadError",
      every: { _ in nil }, content: { read in
      let view = saved ?? read
      let placement = view["placement"]
      let options = view["options"].items
      let disabled = !view["canEdit"].yes || pending
      Section {
        Picker(devText("placement.platform"), selection: Binding(
          get: { placement["platform"].text },
          set: { save(platform: $0, machine: placement["pinnedMachineId"].text) }
        )) {
          Text(devText("placement.anyPlatform")).tag("")
          ForEach(["macos", "windows", "linux"], id: \.self) { Text(devWord("platform", $0)).tag($0) }
        }
        // A chosen machine overrides the platform, so the platform has nothing left to say.
        .disabled(disabled || !placement["pinnedMachineId"].text.isEmpty)
        Picker(devText("placement.machine"), selection: Binding(
          get: { placement["pinnedMachineId"].text },
          set: { save(platform: placement["platform"].text, machine: $0) }
        )) {
          Text(devText("placement.agentChooses")).tag("")
          ForEach(options, id: \.self) { Text($0["label"].text).tag($0["machineId"].text) }
        }
        .disabled(disabled)
        if !view["canEdit"].yes { DevNote(text: devText("placement.readOnly")) }
        if failed { DevNote(text: devText("placement.saveError"), tone: .danger) }
        if options.isEmpty { Text(devText("placement.noMachines")) }
        ForEach(options, id: \.self) { option in
          DevPlacementRow(option: option, chosen: placement["pinnedMachineId"].text == option["machineId"].text)
        }
      } header: {
        Text(devText("placement.title"))
      } footer: {
        Text(devText("placement.description"))
      }
    })
  }

  private func save(platform: String, machine: String) {
    guard !pending else { return }
    pending = true
    failed = false
    let body: [String: Any] = [
      "platform": platform.isEmpty ? NSNull() : platform,
      "pinnedMachineId": machine.isEmpty ? NSNull() : machine
    ]
    Task { @MainActor in
      defer { pending = false }
      do {
        let next = try await api.get(path, "PUT", body)
        if api.isActive { saved = next }
      } catch {
        if api.isActive { failed = true }
      }
    }
  }
}

private struct DevPlacementRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let option: ChatValue
  let chosen: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(spacing: 8) {
        Text(option["label"].text).font(.headline)
        if chosen { DevPill(text: devText("placement.chosen"), tone: .accent) }
      }
      Text([
        devWord("machineKind", option["kind"].text),
        option["os"].text.isEmpty ? nil : devWord("platform", option["os"].text),
        DevWords.inUse(option["sessions"])
      ].compactMap { $0 }.joined(separator: " · "))
        .font(.caption).foregroundStyle(palette.textMuted)
      HStack(spacing: 8) {
        DevPill(
          text: devText(option["eligible"].yes ? "placement.yes" : "placement.no"),
          tone: option["eligible"].yes ? .success : .muted)
        Text(DevWords.availability(option, open: devText("placement.free")))
          .font(.caption).foregroundStyle(palette.textMuted)
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
  }
}
