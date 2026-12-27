import NessieUI
import SwiftUI

/// What an agent's work on the ticket is doing, for everyone who reads the ticket
/// (docs/standards/ticket-work.md → "What the project sees"): which agent works it, where the work
/// stands and why, the reminder it set, and the way into its work thread. It names no machine.
struct TicketWorkSection: View {
  @ObservedObject var store: TicketStore

  @State private var historyOpen = false

  private var work: ChatValue { store.work ?? .null }
  private var records: [ChatValue] { work["records"].items }
  private var startable: [ChatValue] { work["startableAssignmentTriggers"].items }
  private var inactive: [ChatValue] { work["inactiveAssignmentTriggers"].items }
  private var history: [ChatValue] { work["history"].items }
  private var lastSkip: ChatValue? { work["lastSkip"] == .null ? nil : work["lastSkip"] }
  /// A refused move back is said on the parked work's own row, not twice.
  private var skipSaidOnRow: Bool {
    records.contains { TicketWorkWords.refusedReentry($0, lastSkip: lastSkip) != nil }
  }
  /// Nothing to learn: no record, no skip, no history, no rule and nothing to start.
  private var nothing: Bool {
    records.isEmpty && work["delegated"].items.isEmpty && lastSkip == nil && history.isEmpty
      && inactive.isEmpty && startable.isEmpty && !work["noAssignmentTrigger"].yes
  }

  /// Live work that runs without an explicit goal is read every ten seconds, as on the web.
  private var polling: Bool {
    !records.contains { $0["goalEnabled"].yes } && records.contains { TicketWorkWords.isLive($0["status"].text) }
  }

  var body: some View {
    content.task(id: polling) {
      while polling, !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(10)) } catch { return }
        await store.readWork()
      }
    }
  }

  @ViewBuilder private var content: some View {
    if store.work == nil {
      if store.readFailed("work") {
        NessieErrorState(ticketsText("triggers.ticket.workUi.ariaLabel"), layout: .inline) {
          Task { await store.readWork() }
        }
      }
    } else if !nothing {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        ForEach(startable, id: \.id) { trigger in
          TicketWorkStart(store: store, trigger: trigger)
        }
        ForEach(Array(work["delegated"].items.enumerated()), id: \.offset) { _, record in
          delegatedRow(record)
        }
        ForEach(records, id: \.id) { record in
          TicketWorkChip(store: store, record: record, lastSkip: lastSkip)
        }
        if !records.isEmpty { TicketWriters(store: store, workIDs: records.map(\.id)) }
        if work["noAssignmentTrigger"].yes {
          Text(ticketsText("triggers.detail.noAssignmentTrigger")).nessieText(.footnote, .inkMuted)
        }
        ForEach(inactive, id: \.id) { rule in
          HStack(spacing: NessieSpace.s8) {
            NessieIcon(.close, size: .sm, role: .dangerText)
            Text(rule["name"].text + " · " + TicketWorkWords.inactiveRuleLabel(rule))
              .nessieText(.footnote, .ink).fixedSize(horizontal: false, vertical: true)
          }
        }
        if let lastSkip, !skipSaidOnRow { skipNotice(lastSkip) }
        if !history.isEmpty {
          NessieDisclosure(
            ticketsText("triggers.ticket.workUi.workHistory", ["count": String(history.count)]),
            isExpanded: $historyOpen
          ) {
            ForEach(history, id: \.id) { entry in
              Text(TicketWorkWords.historyLine(entry)).nessieText(.footnote, .inkMuted)
            }
          }
        }
      }
    }
  }

  /// Somebody's own assistant: attributed to its owner, as every ticket surface does.
  private func delegatedRow(_ record: ChatValue) -> some View {
    let name = TicketWorkWords.delegatedName(record["owner"])
    return NessieCard {
      HStack(spacing: NessieSpace.s12) {
        NessieAvatar(name: name, size: .sm)
        Text(name + " · " + TicketWorkWords.status(record["status"].text)).nessieText(.body, .ink)
      }
    }
  }

  /// A move that started or resumed nothing is said here until work starts after it.
  private func skipNotice(_ skip: ChatValue) -> some View {
    NessieCard {
      let why = TicketWorkWords.skipSentence(skip["reason"].text, reentry: skip["reentry"].yes)
      Text(skip["agentName"].text + ": " + why)
        .nessieText(.footnote, .ink).fixedSize(horizontal: false, vertical: true)
      if store.editable, !skip["assignmentAgentId"].text.isEmpty {
        NessieButton(
          ticketsText("triggers.ticket.workUi.assignAgent", ["agent": skip["agentName"].text]),
          variant: .plain, size: .compact
        ) { Task { await store.assign(.agent(skip["assignmentAgentId"].text)) } }
      }
    }
  }
}

/// One record of an agent working the ticket: the chip under the ticket's fields.
struct TicketWorkChip: View {
  @ObservedObject var store: TicketStore
  let record: ChatValue
  let lastSkip: ChatValue?

  private var canEditBoard: Bool { (store.work ?? .null)["viewerCanEditBoard"].yes }

  var body: some View {
    NessieCard {
      HStack(spacing: NessieSpace.s8) {
        NessieAvatar(name: record["agent"]["name"].text, icon: .bot, size: .sm, shape: .tile)
        NessieDot(TicketWorkWords.tone(record["status"].text))
        Text(TicketWorkWords.headline(record)).nessieText(.bodyStrong, .ink)
          .fixedSize(horizontal: false, vertical: true)
      }
      if !record["startedByName"].text.isEmpty {
        Text(ticketsText("triggers.ticket.workUi.startedBy", ["name": record["startedByName"].text]))
          .nessieText(.footnote, .inkSubtle)
      }
      if let wake = TicketWorkWords.wakeLine(record) { Text(wake).nessieText(.footnote, .inkMuted) }
      if let refusal = TicketWorkWords.machineRefusal(record) {
        Text(refusal).nessieText(.footnote, .inkMuted).fixedSize(horizontal: false, vertical: true)
      }
      TicketWorkGoal(store: store, record: record, canEdit: canEditBoard)
      reminder
      if let question = TicketWorkWords.questionLine(record) { Text(question).nessieText(.footnote, .inkMuted) }
      if let state = TicketWorkWords.stateLine(record, lastSkip: lastSkip) {
        Text(state).nessieText(.footnote, record["status"].text == "failed" ? .dangerText : .inkMuted)
          .fixedSize(horizontal: false, vertical: true)
      }
      if record["thread"] != .null {
        NessieLink(ticketsText("triggers.ticket.workUi.openThread")) {
          store.onOpenRoute?(
            "/channels/" + ClientsLink.segment(record["thread"]["channelId"].text)
              + "/threads/" + ClientsLink.segment(record["thread"]["id"].text))
        }
      }
    }
  }

  /// The agent's pending check-back, with Cancel for whoever can edit the board.
  @ViewBuilder private var reminder: some View {
    if let line = TicketWorkWords.reminderLine(record), record["pendingReminder"] != .null {
      Text(line).nessieText(.footnote, .inkMuted).fixedSize(horizontal: false, vertical: true)
      if canEditBoard {
        NessieButton(ticketsText("triggers.ticket.workUi.cancel"), variant: .plain, size: .compact,
                     isLoading: store.writing) {
          Task { await store.cancelReminder(record["pendingReminder"]["id"].text) }
        }
        .disabled(store.writing)
      }
    }
  }
}

/// The goal a record of work runs by, for whoever may steer it.
private struct TicketWorkGoal: View {
  @ObservedObject var store: TicketStore
  let record: ChatValue
  let canEdit: Bool

  @State private var goal: ChatValue?
  @State private var failed = false

  private var enabled: Bool { record["goalEnabled"].yes }

  var body: some View {
    // May draw nothing: without a goal there is none to read.
    Group {
      if enabled {
        goalBody
      } else if canEdit {
        NessieButton(ticketsText("specialistTeams.goal.runTicket"), variant: .plain, size: .compact,
                     isLoading: store.writing) { Task { await activate() } }
          .disabled(store.writing)
      }
    }
    .task(id: enabled) { await load() }
  }

  @ViewBuilder private var goalBody: some View {
    if let goal {
      TicketGoalControls(goal: goal, canEdit: canEdit) { action in
        Task {
          guard !store.writing else { return }
          if let next = await store.controlGoal(record.id, revision: goal["revision"].count, action: action) {
            self.goal = next
          } else if store.api.isActive, !Task.isCancelled {
            self.goal = nil
            await load()
          }
        }
      }
      .disabled(store.writing)
    } else if failed {
      NessieErrorState(ticketsText("specialistTeams.goal.loadFailed"), layout: .inline) {
        Task { await load() }
      }
    } else {
      NessieSpinner()
    }
  }

  /// The goal as it stands; a read that fails is said, not hidden.
  private func load() async {
    guard enabled, goal == nil else { return }
    failed = false
    do {
      goal = try await store.readGoal(record.id)
    } catch {
      guard store.api.isActive, !(error is CancellationError) else { return }
      failed = true
    }
  }

  private func activate() async {
    if let next = await store.activateGoal(record.id) { goal = next }
  }
}

/// A goal on a ticket's work: what it is after, how it stands, and the ways to steer it.
struct TicketGoalControls: View {
  let goal: ChatValue
  let canEdit: Bool
  /// Pauses, resumes or stops it.
  let press: (String) -> Void

  private var criteria: [ChatValue] { goal["criteria"].items }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if !goal["objective"].text.isEmpty { Text(goal["objective"].text).nessieText(.body, .ink) }
      Text(ticketsText("specialistTeams.goal.state." + goal["state"].text)).nessieText(.labelStrong, .ink)
      if !goal["blocker"].text.isEmpty { Text(goal["blocker"].text).nessieText(.footnote, .inkMuted) }
      ForEach(criteria, id: \.id) { criterion in
        Text("• " + criterion["requirement"].text).nessieText(.footnote, .ink)
          .fixedSize(horizontal: false, vertical: true)
      }
      if canEdit {
        NessieButtonRow {
          if goal["canPause"].yes {
            NessieButton(ticketsText("specialistTeams.goal.pause"), size: .compact) { press("pause") }
          }
          if goal["canResume"].yes {
            NessieButton(ticketsText("specialistTeams.goal.resume"), size: .compact) { press("resume") }
          }
          if goal["canStop"].yes {
            NessieButton(ticketsText("specialistTeams.goal.stop"), size: .compact) { press("stop") }
          }
        }
      }
    }
  }
}

/// Starting a ticket with an agent: first the exact preview of what a start would do, then its
/// confirmation. What a person approved cannot be replaced by an edit made in between.
struct TicketWorkStart: View {
  @ObservedObject var store: TicketStore
  let trigger: ChatValue

  @State private var offer: ChatValue?
  @State private var queued = false

  private var preview: ChatValue { offer?["preview"] ?? .null }

  var body: some View {
    NessieCard {
      if queued {
        Text(ticketsText("triggers.detail.ticketStartQueued")).nessieText(.body, .ink)
      } else if let offer {
        Text(ticketsText("triggers.ticket.confirmStart", ["agent": preview["agent"].text]))
          .nessieText(.bodyStrong, .ink).fixedSize(horizontal: false, vertical: true)
        previewLines
        NessieButtonRow {
          NessieButton(projectsText("common.cancel"), size: .compact) { self.offer = nil }
          NessieButton(ticketsText("triggers.ticket.startOne"), variant: .primary, size: .compact,
                       isLoading: store.writing) { Task { await start(offer) } }
            .disabled(store.writing)
        }
      } else {
        HStack(spacing: NessieSpace.s12) {
          Text(trigger["name"].text).nessieText(.body, .ink).fixedSize(horizontal: false, vertical: true)
          Spacer(minLength: NessieSpace.s0)
          NessieButton(ticketsText("triggers.detail.runNow"), variant: .secondary, size: .compact,
                       isLoading: store.writing) { Task { await review() } }
            .disabled(store.writing)
            .accessibilityIdentifier("nessie.native.ticket.work.review")
        }
      }
    }
  }

  /// What the agent would be told: the ticket and the evals it is judged by.
  @ViewBuilder private var previewLines: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(preview["title"].text).nessieText(.bodyStrong, .ink).fixedSize(horizontal: false, vertical: true)
      if !preview["purpose"].text.isEmpty {
        Text(preview["purpose"].text).nessieText(.body, .ink).fixedSize(horizontal: false, vertical: true)
      }
      if !preview["detail"].text.isEmpty {
        Text(preview["detail"].text).nessieText(.body, .ink).fixedSize(horizontal: false, vertical: true)
      }
      ForEach(preview["evals"].items, id: \.id) { eval in
        Text(eval["title"].text).nessieText(.bodyStrong, .ink)
        if !eval["description"].text.isEmpty { Text(eval["description"].text).nessieText(.footnote, .inkMuted) }
        ForEach(eval["links"].items, id: \.self) { link in
          Text(link["label"].text.isEmpty ? link["url"].text : link["label"].text + " · " + link["url"].text)
            .nessieText(.footnote, .inkMuted)
        }
      }
    }
    .accessibilityIdentifier("nessie.native.ticket.work.preview")
  }

  private func review() async {
    offer = await store.reviewStart(triggerID: trigger.id)
  }

  private func start(_ offer: ChatValue) async {
    if await store.startWork(triggerID: trigger.id, confirmation: offer["confirmation"]) {
      queued = true
    } else {
      self.offer = nil
    }
  }
}
