import NessieUI
import SwiftUI

/// Where the ticket's delivery and its live checks stand (docs/standards/ticket-work.md): the merged
/// and deployed revisions, what each declared check found, and the ways to check again.
struct TicketLiveVerification: View {
  @ObservedObject var store: TicketStore
  @Environment(\.openURL) private var openURL

  private var verification: ChatValue { store.verification ?? .null }
  private var state: String { verification["state"].text }
  private var proof: ChatValue { verification["proof"] }
  private var observations: [ChatValue] { verification["observations"].items }
  private var canCheck: Bool { store.editable }

  var body: some View {
    if store.verification == nil {
      if store.readFailed("verification") {
        NessieErrorState(ticketsText("verification.checkError"), layout: .inline) {
          Task { await store.readVerification() }
        }
      }
    } else if !state.isEmpty {
      NessieCard {
        HStack(spacing: NessieSpace.s8) {
          Text(ticketsText("verification.title")).nessieText(.heading, .ink)
          Spacer(minLength: NessieSpace.s0)
          NessiePill(projectsText("verification.states." + state), tone: TicketLiveTone.of(state))
        }
        if state != "verified" {
          Text(projectsText("verification.help." + state)).nessieText(.footnote, .inkMuted)
            .fixedSize(horizontal: false, vertical: true)
        }
        if canCheck, verification["testingAgents"] != .null {
          TicketVerificationAuthority(store: store, verification: verification)
        }
        merged
        flows
        actions
      }
      .padding(.horizontal, NessieSpace.s16)
    }
  }

  /// Who recorded the merge, where it was deployed and which revisions that is.
  @ViewBuilder private var merged: some View {
    let authority = verification["authority"]
    if authority["merge"] != .null, proof == .null || !proof["mergeAttestationId"].text.isEmpty {
      let recorder = verification["mergeRecorder"].text
      let said = recorder.isEmpty
        ? ticketsText("verification.authority.recorded")
        : ticketsText("verification.authority.recordedBy", ["name": recorder])
      Text(said + " · " + ticketsText("verification.authority.hostUnconfirmed")).nessieText(.footnote, .inkMuted)
        .fixedSize(horizontal: false, vertical: true)
    }
    if verification["standaloneMergeAllowed"].yes, proof["deploymentIssue"].text == "revision_mismatch",
       !proof["mergeAttestationId"].text.isEmpty {
      Text(ticketsText("verification.authority.replacementHelp")).nessieText(.footnote, .ink)
        .fixedSize(horizontal: false, vertical: true)
    }
    let environment = verification["environment"].text
    if let url = URL(string: environment), ["https", "http"].contains(url.scheme ?? "") {
      NessieLink(ticketsText("verification.environment") + " · " + (url.host ?? environment)) { openURL(url) }
    }
    if !proof["mergedSha"].text.isEmpty {
      NessieValueRow(
        ticketsText("verification.merged"), value: String(proof["mergedSha"].text.prefix(12)), isMonospaced: true)
    }
    if !proof["deployedSha"].text.isEmpty {
      NessieValueRow(
        ticketsText("verification.deployed"), value: String(proof["deployedSha"].text.prefix(12)),
        isMonospaced: true)
    }
  }

  @ViewBuilder private var flows: some View {
    ForEach(proof["flows"].items, id: \.self) { flow in
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        HStack(spacing: NessieSpace.s8) {
          Text(flow["title"].text).nessieText(.bodyStrong, .ink).fixedSize(horizontal: false, vertical: true)
          NessiePill(
            projectsText("verification.outcomes." + flow["outcome"].text),
            tone: TicketLiveTone.outcome(flow["outcome"].text))
        }
        if !flow["reason"].text.isEmpty {
          Text(projectsText("verification.reasons." + flow["reason"].text)).nessieText(.footnote, .ink)
        }
        Text(flow["detail"].text).nessieText(.footnote, .inkMuted).fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  /// Check again, or set the target up when there is none.
  @ViewBuilder private var actions: some View {
    if state == "target_required" {
      if !verification["projectId"].text.isEmpty, store.onOpenRoute != nil {
        NessieLink(ticketsText("verification.openSettings")) {
          store.onOpenRoute?(
            ProjectsRoute.project(verification["projectId"].text, tab: "settings") + "?section=verification")
        }
      }
    } else if canCheck, verification["canRecheck"] != .flag(false) {
      let deployed = proof["deployedSha"].text
      if verification["testingAgents"] != .null, !observations.isEmpty, !deployed.isEmpty,
         proof["deploymentIssue"].text.isEmpty, state != "verified" {
        TicketLiveObservations(flows: observations, busy: store.writing) { seen in
          Task { _ = await store.checkLive(observations: seen, expectedSha: deployed) }
        }
        .id(deployed)
      }
      NessieButton(
        ticketsText("verification.check"), variant: .secondary, size: .compact, isLoading: store.writing
      ) { Task { _ = await store.checkLive(observations: nil, expectedSha: deployed) } }
      .disabled(store.writing)
      .accessibilityIdentifier("nessie.native.ticket.liveVerification.check")
    }
  }
}

/// The tones the live states and outcomes wear.
enum TicketLiveTone {
  static func of(_ state: String) -> NessieTone {
    switch state {
    case "target_required", "blocked": return .warning
    case "awaiting_deployment", "awaiting_verification": return .info
    case "failed": return .danger
    case "verified": return .success
    default: return .neutral
    }
  }

  static func outcome(_ outcome: String) -> NessieTone {
    switch outcome {
    case "passed": return .success
    case "failed": return .danger
    default: return .warning
    }
  }
}

/// What a person saw of the flows only a person can perform, recorded flow by flow.
private struct TicketLiveObservations: View {
  let flows: [ChatValue]
  let busy: Bool
  /// The observations, once every flow has what was seen.
  let record: ([[String: Any]]) -> Void

  @State private var outcomes: [String: String] = [:]
  @State private var details: [String: String] = [:]

  private var observations: [[String: Any]] {
    flows.compactMap { flow in
      let detail = (details[flow.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      guard !detail.isEmpty else { return nil }
      let outcome = outcomes[flow.id] ?? "passed"
      var seen: [String: Any] = ["evalId": flow.id, "outcome": outcome, "detail": String(detail.prefix(4_000))]
      if outcome == "blocked" { seen["reason"] = flow["possibleBlock"].text }
      return seen
    }
  }

  private func options(_ flow: ChatValue) -> [NessieOption<String>] {
    var choices = ["passed", "failed"].map { NessieOption($0, projectsText("verification.outcomes." + $0)) }
    let block = flow["possibleBlock"].text
    if !block.isEmpty { choices.append(NessieOption("blocked", projectsText("verification.reasons." + block))) }
    return choices
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      ForEach(flows, id: \.id) { flow in
        NessieFormField(flow["title"].text) {
          NessieSelect(
            flow["title"].text,
            selection: Binding(get: { outcomes[flow.id] ?? "passed" }, set: { outcomes[flow.id] = $0 }),
            options: options(flow))
        }
        NessieFormField(ticketsText("verification.observedResult")) {
          NessieTextArea(
            ticketsText("verification.observedResult"),
            text: Binding(get: { details[flow.id] ?? "" }, set: { details[flow.id] = $0 }),
            minLines: 2, maxLines: 6)
        }
      }
      NessieButton(ticketsText("verification.recordResult"), size: .compact, isLoading: busy) {
        record(observations)
      }
      .disabled(busy || observations.count != flows.count)
    }
  }
}

/// Who may vouch for this delivery: a merge recorded by hand, and the agent that tests it.
private struct TicketVerificationAuthority: View {
  @ObservedObject var store: TicketStore
  let verification: ChatValue

  @State private var expanded = false
  @State private var pullRequest = ""
  @State private var mergedSha = ""
  @State private var writer = ""
  @State private var tester = ""
  @State private var adopted = false
  @State private var saved = false

  private var authority: ChatValue { verification["authority"] }
  private var agents: [ChatValue] { verification["testingAgents"].items }
  private var trimmedSha: String { mergedSha.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
  /// A full commit id, the one form the server takes.
  private var shaValid: Bool { trimmedSha.count == 40 && trimmedSha.allSatisfy(\.isHexDigit) }

  var body: some View {
    NessieDisclosure(ticketsText("verification.authority.title"), isExpanded: $expanded) {
      VStack(alignment: .leading, spacing: NessieSpace.s12) {
        if verification["standaloneMergeAllowed"].yes { mergeForm }
        testerForm
        if saved { Text(projectsText("boardSettings.saved")).nessieText(.footnote, .successText) }
      }
    }
    .onAppear(perform: adopt)
  }

  @ViewBuilder private var mergeForm: some View {
    Text(ticketsText("verification.authority.hostUnconfirmed")).nessieText(.footnote, .inkMuted)
    NessieFormField(ticketsText("verification.authority.pullRequest"), isRequired: true) {
      NessieTextField("https://", text: $pullRequest)
        .keyboardType(.URL)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
    NessieFormField(ticketsText("verification.merged"), isRequired: true) {
      NessieTextField(ticketsText("verification.merged"), text: $mergedSha)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
    NessieButton(
      ticketsText(authority["merge"] == .null
        ? "verification.authority.recordMerge" : "verification.authority.recordReplacement"),
      size: .compact, isLoading: store.writing
    ) {
      save(["action": "record_merge", "pullRequestUrl": pullRequest, "mergedSha": trimmedSha])
    }
    .disabled(pullRequest.isEmpty || !shaValid || store.writing)
  }

  @ViewBuilder private var testerForm: some View {
    NessieFormField(ticketsText("verification.authority.writer")) {
      NessieSelect(
        ticketsText("verification.authority.writer"), selection: $writer,
        options: [NessieOption("", ticketsText("verification.authority.externalWriter"))]
          + agents.map { NessieOption($0.id, $0["name"].text) })
    }
    NessieFormField(ticketsText("verification.authority.tester"), isRequired: true) {
      NessieSelect(
        ticketsText("verification.authority.tester"), selection: $tester,
        options: [NessieOption("", ticketsText("verification.none"))]
          + agents.filter { $0.id != writer }.map { NessieOption($0.id, $0["name"].text) })
    }
    NessieButtonRow {
      NessieButton(ticketsText("verification.authority.assign"), size: .compact, isLoading: store.writing) {
        save(["action": "assign_tester", "agentId": tester, "writerAgentId": writer.isEmpty ? NSNull() : writer])
      }
      .disabled(tester.isEmpty || tester == writer || store.writing)
      if authority["tester"] != .null {
        NessieButton(ticketsText("verification.authority.remove"), size: .compact, isLoading: store.writing) {
          save(["action": "remove_tester"])
          tester = ""
        }
        .disabled(store.writing)
      }
    }
  }

  private func adopt() {
    guard !adopted else { return }
    adopted = true
    pullRequest = authority["merge"]["pullRequestUrl"].text
    mergedSha = authority["merge"]["mergedSha"].text
    writer = authority["tester"]["writerAgentId"].text
    tester = authority["tester"]["agentId"].text
  }

  private func save(_ change: [String: Any]) {
    saved = false
    Task { saved = await store.changeVerificationAuthority(change) }
  }
}
