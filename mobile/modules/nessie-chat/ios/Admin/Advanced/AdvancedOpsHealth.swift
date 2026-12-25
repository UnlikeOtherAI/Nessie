import NessieUI
import SwiftUI

/// How the parts that work behind Nessie are doing. The numbers are read again every ten seconds.
struct AdvancedOpsHealthScreen: View {
  let session: AdminSession
  @StateObject private var actions = AdvancedActions()

  var body: some View {
    AdminScreen(
      title: adminText("operations.health.title"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      AdvancedText(adminText("operations.health.description"))
      AdvancedButton(adminText("operations.health.refresh"), icon: .refresh) { actions.refresh() }
      AdvancedRead(
        key: "health", version: actions.version, failure: adminText("operations.health.loadFailed"), every: 10,
        load: { try await session.get("/api/v1/billing-platform/ops/health") },
        content: { health in
          worker(health["worker"])
          queue(health["queue"])
          failed(health["deadJobs"].items, health["deadLetters"])
          limits(health["rateLimit"])
        })
      AdvancedPortraits(session: session, refresh: actions.version)
    }
  }

  private func count(_ value: ChatValue) -> String { AdvancedCopy.number(value.advancedNumber ?? 0) }

  private func worker(_ worker: ChatValue) -> some View {
    let state = worker["status"].text
    let beat = worker["heartbeatAgeSeconds"].advancedNumber
    return NessieSection(adminText("operations.health.worker")) {
      NessieListRow(
        adminText("operations.health.status"),
        accessory: state == "up" ? .pill(adminText("operations.health.workerStatus.up"), tone: .success)
          : state == "stale" ? .pill(adminText("operations.health.workerStatus.stale"), tone: .warning)
          : .pill(adminText("operations.health.workerStatus.down"), tone: .danger))
      NessieValueRow(adminText("operations.health.activeRunners"), value: count(worker["activeRunners"]))
      NessieValueRow(
        adminText("operations.health.lastHeartbeat"),
        value: beat.map { adminText("operations.health.seconds", ["count": AdvancedCopy.number($0)]) } ?? "—")
    }
  }

  private func queue(_ queue: ChatValue) -> some View {
    NessieSection(adminText("operations.health.queue")) {
      NessieValueRow(adminText("operations.health.pending"), value: count(queue["pending"]))
      NessieValueRow(adminText("operations.health.processing"), value: count(queue["processing"]))
      NessieValueRow(adminText("operations.health.done"), value: count(queue["done"]))
      NessieValueRow(adminText("operations.health.dead"), value: count(queue["dead"]))
    }
  }

  @ViewBuilder private func failed(_ jobs: [ChatValue], _ letters: ChatValue) -> some View {
    let recent = letters["recent"].items
    NessieSection(adminText("operations.health.deadJobs", ["count": AdvancedCopy.number(Double(jobs.count))])) {
      if jobs.isEmpty { NessieListRow(adminText("operations.health.noDeadJobs")) }
      ForEach(jobs, id: \.id) { job in
        NessieListRow(
          job["topic"].text,
          subtitle: [
            adminText("operations.health.attempt", [
              "attempt": count(job["attempt"]), "max": count(job["maxAttempts"])
            ]),
            AdvancedCopy.dateTime(job["enqueuedAt"].text), job["errorMessage"].text
          ].filter { !$0.isEmpty }.joined(separator: "\n"), subtitleLines: 8)
      }
    }
    NessieSection(adminText("operations.health.deadMessages", ["count": count(letters["count"])])) {
      if recent.isEmpty { NessieListRow(adminText("operations.health.noDeadMessages")) }
      ForEach(recent, id: \.id) { message in
        NessieListRow(
          message["subject"].text.advancedFilled ?? adminText("operations.health.noSubject"),
          subtitle: adminText("operations.health.attempts", ["count": count(message["attempts"])]) + " · "
            + AdvancedCopy.dateTime(message["createdAt"].text))
      }
    }
  }

  @ViewBuilder private func limits(_ limits: ChatValue) -> some View {
    let everywhere = limits["deploymentWide"]
    let buckets = everywhere["buckets"].items
    let here = limits["thisInstance"]
    NessieSection(
      adminText("operations.health.rateLimitDeployment"),
      footer: adminText("operations.health.rateLimitDeploymentDescription")
    ) {
      if !everywhere["available"].yes {
        NessieListRow(adminText("operations.health.rateLimitUnavailable"), titleLines: 4)
      } else if buckets.isEmpty {
        NessieListRow(adminText("operations.health.noLimiter"), titleLines: 4)
      }
      ForEach(everywhere["available"].yes ? buckets : [], id: \.self) { bucket in
        NessieListRow(bucket["bucket"].text, subtitle: window(bucket), subtitleLines: 4)
      }
    }
    NessieSection(
      adminText("operations.health.rateLimitInstance"),
      footer: adminText("operations.health.rateLimitInstanceDescription")
    ) {
      NessieValueRow(adminText("operations.health.checks"), value: count(here["checks"]))
      NessieValueRow(adminText("operations.health.limited"), value: count(here["limited"]))
      NessieValueRow(adminText("operations.health.storeErrors"), value: count(here["storeErrors"]))
    }
  }

  private func window(_ bucket: ChatValue) -> String {
    let open = adminText("operations.health.limiterWindow", [
      "identities": count(bucket["identities"]), "busiest": count(bucket["maxCount"]),
      "limit": count(bucket["limit"])
    ])
    guard (bucket["limitedIdentities"].advancedNumber ?? 0) > 0 else { return open }
    return open + "\n" + adminText("operations.health.lockedOut", ["count": count(bucket["limitedIdentities"])])
  }
}

/// Draws every agent's portrait again, once, after saying how many and who pays.
private struct AdvancedPortraits: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()
  @State private var confirming = false

  private let path = "/api/v1/agents/super/agent-portraits/redraw"

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("operations.health.portraits.title"))
      AdvancedText(adminText("operations.health.portraits.description"))
      AdvancedOutcome(actions: actions)
      AdvancedRead(
        key: "portraits", version: refresh + actions.version,
        failure: adminText("operations.health.loadFailed"), load: { try await session.get(path) },
        content: { plan in portraits(plan) })
    }
  }

  private func portraits(_ plan: ChatValue) -> some View {
    let agents = plan["agents"].advancedNumber ?? 0
    let listings = plan["listingPortraits"].advancedNumber ?? 0
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieValueRow(adminText("operations.health.portraits.agents"), value: AdvancedCopy.number(agents))
        NessieValueRow(adminText("operations.health.portraits.listings"), value: AdvancedCopy.number(listings))
        NessieValueRow(
          adminText("operations.health.portraits.kept"),
          value: AdvancedCopy.number(plan["kept"].advancedNumber ?? 0))
      }
      AdvancedButton(
        adminText("operations.health.portraits.redraw"), loading: actions.busy != nil,
        disabled: agents + listings < 1
      ) { confirming = true }
    }
    .nessieConfirm(
      adminText("operations.health.portraits.confirmTitle"), isPresented: $confirming,
      message: adminText("operations.health.portraits.confirmBody", [
        "agents": AdvancedCopy.number(agents), "listings": AdvancedCopy.number(listings)
      ]),
      confirmTitle: adminText("operations.health.portraits.redraw"), cancelTitle: adminText("common.cancel"),
      destructive: false
    ) {
      actions.run("redraw", saying: adminText("operations.health.portraits.failed"), exactly: true) {
        try await session.post(path)
        actions.notice = adminText("operations.health.portraits.started")
        actions.refresh()
      }
    }
  }
}
