import NessieUI
import SwiftUI

/// Whether this team has DeepWater research, and the switch an owner or admin turns it on, off or up to date with.
struct AdvancedResearch: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()
  @State private var turningOff = false
  @State private var conflict: ChatValue?
  @State private var refusals = 0

  static let base = "/api/v1/integrations/products/deep-water/"

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedRead(
        key: "readiness", version: refresh + actions.version,
        failure: adminText("deepWater.status.readiness.unreadMessage"),
        load: {
          try await session.get("/api/v1/integrations/products").items
            .first { $0["slug"].text == "deep-water" } ?? .null
        },
        content: { product in standing(product) })
      AdvancedOutcome(actions: actions)
      if let conflict {
        AdvancedOpenResearch(session: session, run: conflict, refusals: refusals).id(conflict.id)
      }
    }
    .nessieConfirm(
      adminText("deepWater.team.turnOffTitle"), isPresented: $turningOff,
      message: adminText("deepWater.team.turnOffBody"),
      confirmTitle: adminText("deepWater.team.control.turnOff"), cancelTitle: adminText("common.cancel"),
      destructive: true
    ) { change(false) }
  }

  @ViewBuilder private func standing(_ product: ChatValue) -> some View {
    let state = product["research"]["state"].text.advancedFilled ?? "unavailable"
    let enabled = product["teamEnablement"]["enabled"].yes
    AdvancedNotice(sentence(state, enabled: enabled), tone: state == "ready" ? .success : .info)
    if session.viewer.isOwnerOrAdmin {
      if !enabled || state == "contract_outdated" {
        AdvancedButton(
          actions.busy == "on" ? adminText("deepWater.team.working")
            : enabled ? adminText("deepWater.team.control.update") : adminText("deepWater.team.control.turnOn"),
          variant: .primary, loading: actions.busy == "on", disabled: actions.busy != nil
        ) { change(true) }
      }
      if enabled {
        AdvancedButton(
          actions.busy == "off"
            ? adminText("deepWater.team.turningOff") : adminText("deepWater.team.control.turnOff"),
          loading: actions.busy == "off", disabled: actions.busy != nil
        ) { turningOff = true }
      }
    }
  }

  private func sentence(_ state: String, enabled: Bool) -> String {
    let changes = session.viewer.isOwnerOrAdmin
    switch state {
    case "ready": return adminText("deepWater.status.teamOn")
    case "team_off":
      return changes ? adminText("deepWater.status.readiness.teamOffOwner")
        : adminText("deepWater.status.readiness.teamOffMember")
    case "contract_outdated":
      return changes ? adminText("deepWater.status.readiness.updateOwner")
        : adminText("deepWater.status.readiness.updateMember")
    case "account_not_linked":
      let message = adminText("deepWater.status.readiness.accountNotLinkedMessage")
      return enabled ? adminText("deepWater.status.notLinkedPrefix", ["message": message]) : message
    default: return adminText("deepWater.status.readiness.unavailableMessage")
    }
  }

  private func change(_ enabled: Bool) {
    actions.run(enabled ? "on" : "off", recover: { refused($0) }, work: {
      conflict = nil
      try await session.patch(Self.base + "team-enablement", ["enabled": enabled])
      actions.refresh()
    })
  }

  private func refused(_ error: Error) -> String? {
    guard let failure = error as? ChatFailure, let status = failure.status else {
      return adminText("deepWater.team.notAnswer")
    }
    if failure.code == "LEDGER_DEEPWATER_ACTIVE_RUNS" {
      guard !failure.details.id.isEmpty else { return adminText("deepWater.team.openResearch") }
      refusals += 1
      conflict = failure.details
      return ""
    }
    switch status {
    case 503: return adminText("deepWater.team.notConfigured")
    case 403: return adminText("deepWater.team.ownerOnly")
    default: return adminText("deepWater.team.changeFailed")
    }
  }
}

/// The research that keeps DeepWater as it is, and the way to stop it. Its topic is never shown here.
private struct AdvancedOpenResearch: View {
  let session: AdminSession
  let run: ChatValue
  let refusals: Int
  @StateObject private var actions = AdvancedActions()
  @State private var actionID = UUID().uuidString.lowercased()
  @State private var requester = ""
  @State private var watched: ChatValue = .null
  @State private var unreadable = false
  @State private var askedAt: Int?
  @State private var stopped = false

  private enum Standing { case offered, requested, failed, unconfirmed, stopped }

  private var path: String { AdvancedResearch.base + "research-runs/" + advancedSegment(run.id) }

  private var standing: Standing {
    if stopped || Self.over.contains(watched["status"].text) { return .stopped }
    if !watched["cancelFailure"].advancedIsNull { return .failed }
    if let askedAt { return unreadable && refusals > askedAt ? .unconfirmed : .requested }
    return .offered
  }

  private static let over = ["completed", "failed", "cancelled"]

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedNotice(sentence, tone: standing == .stopped ? .success : .warning)
      if standing == .failed { AdvancedNotice(cancelFailure, tone: .danger) }
      AdvancedOutcome(actions: actions)
      if [.offered, .failed, .unconfirmed].contains(standing) {
        AdvancedButton(
          actions.busy != nil ? adminText("deepWater.team.cancelling")
            : standing == .offered ? adminText("deepWater.team.cancel") : adminText("deepWater.team.cancelAgain"),
          destructive: true, loading: actions.busy != nil
        ) { cancel() }
      }
    }
    .task { await watch() }
  }

  private var sentence: String {
    let who = run["originKind"].text == "agent"
      ? adminText("deepWater.team.anAgent")
      : requester.advancedFilled ?? adminText("deepWater.team.someone")
    let values = ["who": who, "where": place]
    switch standing {
    case .offered: return adminText("deepWater.team.openCanCancel", values)
    case .requested: return adminText("deepWater.team.openCancelRequested", values)
    case .failed: return adminText("deepWater.team.openCancelFailed", values)
    case .unconfirmed: return adminText("deepWater.team.openCancelUnconfirmed", values)
    case .stopped: return adminText("deepWater.team.openStopped", values)
    }
  }

  private var place: String {
    switch run["status"].text {
    case "drafting": return adminText("deepWater.team.openStatus.drafting")
    case "needs_setup": return adminText("deepWater.team.openStatus.needsSetup")
    case "queued": return adminText("deepWater.team.openStatus.queued")
    case "running": return adminText("deepWater.team.openStatus.running")
    default: return adminText("deepWater.team.openStatus.open")
    }
  }

  private var cancelFailure: String {
    switch watched["cancelFailure"]["code"].text {
    case "unavailable": return adminText("deepWater.errors.cancelFailure.unavailable")
    case "identity_required": return adminText("deepWater.errors.cancelFailure.identityRequired")
    case "not_ready": return adminText("deepWater.errors.cancelFailure.notReady")
    case "forbidden": return adminText("deepWater.errors.cancelFailure.forbidden")
    default: return adminText("deepWater.errors.cancelFailure.other")
    }
  }

  private func watch() async {
    if let person = run["requestedByUserId"].text.advancedFilled {
      requester = await AdvancedActors.read(session).people[person] ?? ""
    }
    while !Task.isCancelled && standing != .stopped {
      do {
        watched = try await session.get(path)
        unreadable = false
      } catch {
        unreadable = (error as? ChatFailure)?.status == 404
      }
      try? await Task.sleep(for: .seconds(5))
    }
  }

  /// A cancel whose answer was lost keeps its id, so trying again is never a second cancel.
  private func cancel() {
    actions.run("cancel", recover: { refused($0) }, work: {
      let answer = try await session.post(path + "/cancel", ["actionId": actionID])
      actionID = UUID().uuidString.lowercased()
      askedAt = refusals
      if (Self.over + ["warning"]).contains(answer["status"].text) { stopped = true }
    })
  }

  private func refused(_ error: Error) -> String? {
    guard let failure = error as? ChatFailure, let status = failure.status else {
      return adminText("deepWater.brief.noAnswer")
    }
    if status >= 500 && failure.code != "DEEP_WATER_NOT_READY" { return adminText("deepWater.brief.tryAgain") }
    actionID = UUID().uuidString.lowercased()
    switch failure.code {
    case "DEEP_WATER_BRIEF_BUSY": return adminText("deepWater.brief.busyCancel")
    case "DEEP_WATER_TEAM_MISMATCH": return adminText("deepWater.brief.teamMismatch")
    case "DEEP_WATER_NOT_READY": return adminText("deepWater.brief.notReady")
    case "DEEP_WATER_RESEARCH_NOT_FOUND": return adminText("deepWater.brief.notAvailable")
    case "DEEP_WATER_RUN_NOT_CANCELLABLE": return adminText("deepWater.brief.cannotCancel")
    default: return adminText("deepWater.brief.couldNotDo")
    }
  }
}
