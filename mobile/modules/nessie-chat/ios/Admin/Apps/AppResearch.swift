import NessieUI
import SwiftUI

/// Where DeepWater stands for this team, and the owner's switch for it.
struct AppResearchBlock: View {
  let session: AdminSession

  @State private var product = ChatValue.null
  @State private var state = ""
  @State private var unread = false
  @State private var turn = 0
  @State private var confirming = false
  @State private var conflict: ChatValue?
  @State private var cancelRequested: [String: Int] = [:]
  @State private var refusals = 0
  @StateObject private var write = AppsWrite()

  private var owner: Bool { session.viewer.isOwnerOrAdmin }
  private var enabled: Bool { product["teamEnablement"]["enabled"].yes }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      LoadStandIn()
      if unread {
        NessieErrorState(
          adminText("deepWater.status.readiness.unreadMessage"),
          title: adminText("deepWater.status.readiness.unreadTitle"), layout: .inline
        ) { turn += 1 }
      } else if !state.isEmpty {
        NessieNotice(status).nessiePageMargin()
        controls
        AppsFailure(message: write.failure)
        if let conflict {
          AppResearchConflict(
            session: session, run: conflict,
            canCancel: product["research"]["viewerCanChangeTeam"].yes,
            requestedAt: cancelRequested[conflict.id], refusals: refusals
          ) { cancelRequested[conflict.id] = refusals }
          .id("\(conflict.id):\(refusals)")
        }
      } else {
        NessieSpinner()
      }
    }
    .task(id: turn) {
      do {
        let list = try await session.get("/api/v1/integrations/products").items
        product = list.first { $0["slug"].text == "deep-water" } ?? .null
        state = product["research"]["state"].text
        unread = state.isEmpty
      } catch is CancellationError {
        return
      } catch {
        unread = true
      }
    }
    .nessieConfirm(
      adminText("deepWater.team.turnOffTitle"), isPresented: $confirming,
      message: adminText("deepWater.team.turnOffBody"),
      confirmTitle: adminText("deepWater.team.control.turnOff"), cancelTitle: adminText("common.cancel"),
      destructive: true
    ) { change(false) }
  }

  private var status: String {
    switch state {
    case "ready": return adminText("deepWater.status.teamOn")
    case "team_off":
      return owner
        ? adminText("deepWater.status.readiness.teamOffOwner")
        : adminText("deepWater.status.readiness.teamOffMember")
    case "contract_outdated":
      return owner
        ? adminText("deepWater.status.readiness.updateOwner")
        : adminText("deepWater.status.readiness.updateMember")
    case "account_not_linked":
      let message = adminText("deepWater.status.readiness.accountNotLinkedMessage")
      return enabled ? adminText("deepWater.status.notLinkedPrefix", ["message": message]) : message
    default: return adminText("deepWater.status.readiness.unavailableMessage")
    }
  }

  @ViewBuilder private var controls: some View {
    if owner {
      if !enabled {
        AppsAction(
          title: adminText("deepWater.team.control.turnOn"), variant: .primary, loading: write.busy
        ) { change(true) }
      } else {
        if state == "contract_outdated" {
          AppsAction(
            title: adminText("deepWater.team.control.update"), variant: .primary, loading: write.busy
          ) { change(true) }
        }
        AppsAction(title: adminText("deepWater.team.control.turnOff"), disabled: write.busy) { confirming = true }
      }
    }
  }

  private func change(_ value: Bool) {
    write.run(session, fallback: adminText("deepWater.team.changeFailed")) {
      do {
        try await session.patch(
          "/api/v1/integrations/products/deep-water/team-enablement", ["enabled": value])
        conflict = nil
        turn += 1
      } catch let failure as ChatFailure {
        if failure.code == "LEDGER_DEEPWATER_ACTIVE_RUNS" && !failure.details.id.isEmpty {
          refusals += 1
          conflict = failure.details
          return
        }
        throw ChatFailure(message: message(failure))
      }
    }
  }

  private func message(_ failure: ChatFailure) -> String {
    if failure.code == "LEDGER_DEEPWATER_ACTIVE_RUNS" { return adminText("deepWater.team.openResearch") }
    switch failure.status {
    case nil: return adminText("deepWater.team.notAnswer")
    case 503: return adminText("deepWater.team.notConfigured")
    case 403: return adminText("deepWater.team.ownerOnly")
    default: return adminText("deepWater.team.changeFailed")
    }
  }
}

/// The research that stands in the way of a change: what it is doing and, for those who may, its cancel.
struct AppResearchConflict: View {
  let session: AdminSession
  let run: ChatValue
  let canCancel: Bool
  let requestedAt: Int?
  let refusals: Int
  let onRequested: () -> Void

  @State private var view: ChatValue?
  @State private var unreadable = false
  @State private var stopped = false
  @State private var requester = ""
  @State private var actionID = UUID().uuidString.lowercased()
  @StateObject private var write = AppsWrite()

  private var path: String {
    "/api/v1/integrations/products/deep-water/research-runs/\(adminSegment(run.id))"
  }

  private var standing: String {
    if stopped || ["completed", "failed", "cancelled"].contains(view?["status"].text ?? "") { return "stopped" }
    if view?["cancelFailure"].appsMissing == false { return canCancel ? "cancelFailed" : "cannotCancel" }
    if let requestedAt {
      return unreadable && refusals > requestedAt && canCancel ? "cancelUnconfirmed" : "cancelRequested"
    }
    return canCancel ? "canCancel" : "cannotCancel"
  }

  private var who: String {
    if run["originKind"].text == "agent" { return adminText("deepWater.team.anAgent") }
    return requester.isEmpty ? adminText("deepWater.team.someone") : requester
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

  private var sentence: String {
    let values = ["who": who, "where": place]
    switch standing {
    case "canCancel": return adminText("deepWater.team.openCanCancel", values)
    case "cancelRequested": return adminText("deepWater.team.openCancelRequested", values)
    case "cancelFailed": return adminText("deepWater.team.openCancelFailed", values)
    case "cancelUnconfirmed": return adminText("deepWater.team.openCancelUnconfirmed", values)
    case "stopped": return adminText("deepWater.team.openStopped", values)
    default: return adminText("deepWater.team.openCannotCancel", values)
    }
  }

  private var cancelFailure: String {
    switch view?["cancelFailure"]["code"].text {
    case "unavailable": return adminText("deepWater.errors.cancelFailure.unavailable")
    case "identity_required": return adminText("deepWater.errors.cancelFailure.identityRequired")
    case "not_ready": return adminText("deepWater.errors.cancelFailure.notReady")
    case "forbidden": return adminText("deepWater.errors.cancelFailure.forbidden")
    default: return adminText("deepWater.errors.cancelFailure.other")
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieNotice(sentence, tone: .warning).nessiePageMargin()
      if standing == "cancelFailed" { NessieNotice(cancelFailure, tone: .danger).nessiePageMargin() }
      if ["canCancel", "cancelFailed", "cancelUnconfirmed"].contains(standing) {
        AppsAction(
          title: write.busy
            ? adminText("deepWater.team.cancelling")
            : standing == "canCancel" ? adminText("deepWater.team.cancel") : adminText("deepWater.team.cancelAgain"),
          destructive: true, disabled: write.busy, action: cancel)
      }
      AppsFailure(message: write.failure)
    }
    .task {
      do {
        view = try await session.get(path)
      } catch is CancellationError {
        return
      } catch {
        unreadable = (error as? ChatFailure)?.status == 404
      }
      let userID = run["requestedByUserId"].text
      if !userID.isEmpty, let users = try? await session.get("/api/v1/identity/users") {
        requester = users.items.first { $0.id == userID }?.label ?? ""
      }
    }
  }

  private func cancel() {
    write.run(session, fallback: adminText("deepWater.errors.cancelFailure.other")) {
      let answer = try await session.post("\(path)/cancel", ["actionId": actionID])
      actionID = UUID().uuidString.lowercased()
      onRequested()
      if ["cancelled", "completed", "failed", "warning"].contains(answer["status"].text) { stopped = true }
    }
  }
}
