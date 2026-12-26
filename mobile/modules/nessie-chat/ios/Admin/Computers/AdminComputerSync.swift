import NessieUI
import SwiftUI

private enum AdminComputerSyncConfirm {
  case turnOff, deleteHeld
}

/// The Sync tab: whether this computer keeps a copy of the owner's documents, and what that copy is doing.
struct AdminComputerSync: View {
  let session: AdminSession
  let data: AdminComputerData
  @ObservedObject var actions: AdminComputerActions
  @State private var confirming: AdminComputerSyncConfirm?

  private var sync: ChatValue { data.sync ?? .null }
  private var name: [String: String] { ["name": data.name] }
  private var owner: Bool { sync["canManage"].yes }
  private var status: String { sync["status"].text }
  private var folder: String {
    sync["rootLabel"].text.isEmpty ? adminText("computerPage.sync.folderUnknown") : sync["rootLabel"].text
  }

  private var rows: [ChatValue] { sync["conflicts"]["items"].items }
  private var applying: Bool { rows.contains { $0["state"].text == "resolving" } }
  private var pending: Int {
    let counts = sync["report"]["counts"]
    return counts["pendingUploads"].count + counts["pendingDownloads"].count + counts["waiting"].count
  }

  private var state: String {
    if status != "live" { return status == "not_private" ? "disabled" : status }
    let report = sync["report"]
    if report == .null { return "starting" }
    let word = report["state"].text
    if ["root_missing", "disk_full", "offline", "paused", "needs_reauthorization"].contains(word) { return word }
    let counts = report["counts"]
    if counts["openConflicts"].count > 0 || counts["heldDeletes"].count > 0 || counts["errors"].count > 0 {
      return "needs_attention"
    }
    if applying || pending > 0 { return "syncing" }
    if word == "up_to_date" { return "up_to_date" }
    return word == "syncing" || word == "needs_attention" ? "syncing" : "starting"
  }

  private var line: String {
    guard state == "syncing" else {
      return adminText("computerPage.sync.state.\(state).line", ["folder": folder, "name": data.name])
    }
    if applying { return adminText("computerPage.sync.conflicts.applying", name) }
    if pending > 0 {
      return adminText(
        "computerPage.sync.syncingLine_\(adminComputerForm(pending))", ["count": "\(pending)"])
    }
    return adminText("computerPage.sync.checkingLine")
  }

  private var tone: NessieTone {
    switch state {
    case "up_to_date": return .success
    case "needs_attention", "requested": return .warning
    case "disk_full", "error", "needs_reauthorization", "root_missing": return .danger
    case "starting", "syncing": return .info
    default: return .neutral
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      summary
      controls
      let deciding = !["not_requested", "requested", "disabled"].contains(status)
      if owner && deciding && sync["heldDeletes"] != .null { held(sync["heldDeletes"]) }
      if owner && deciding { decisions }
    }
    .nessieConfirm(
      confirmTitle,
      isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
      message: confirming == .deleteHeld
        ? adminText("computerPage.sync.held.confirmBody", name)
        : adminText("computerPage.sync.controls.turnOffBody", name),
      confirmTitle: confirming == .deleteHeld
        ? adminText("computerPage.sync.held.delete") : adminText("computerPage.sync.controls.turnOff"),
      cancelTitle: adminText("computerPage.sync.cancel")
    ) {
      if confirming == .deleteHeld {
        send("/held-deletes/confirm", ["batchId": sync["heldDeletes"]["batchId"].text])
      } else {
        send("/disable", [:])
      }
      confirming = nil
    }
  }

  private var confirmTitle: String {
    guard confirming == .deleteHeld else {
      return adminText("computerPage.sync.controls.turnOffTitle", name)
    }
    let count = sync["heldDeletes"]["count"].count
    return adminText("computerPage.sync.held.confirmTitle_\(adminComputerForm(count))", ["count": "\(count)"])
  }

  @ViewBuilder private var summary: some View {
    NessieSection {
      NessieListRow(
        adminText("computerPage.sync.title"),
        subtitle: adminText("computerPage.sync.description", name), subtitleLines: 12)
      NessieListRow(
        adminText("computerPage.sync.state.\(state).label"), subtitle: line, leading: .dot(tone),
        subtitleLines: 8)
    }
    let health = sync["health"]["reason"].text
    if !health.isEmpty && health != "held_deletes" {
      NessieNotice(adminText("computerPage.sync.health.\(health)", name), tone: .danger).nessiePageMargin()
    }
    if state == "requested" && owner {
      NessieNotice(
        adminText("computerPage.sync.allow.disclosure", ["folder": folder, "name": data.name]), tone: .warning)
      .nessiePageMargin()
    }
    if state != "not_requested" && state != "requested" { facts }
    let skipped = sync["report"]["counts"]["notSynced"].count
    if skipped > 0 {
      AdminComputerNote(
        adminText("computerPage.sync.notSynced_\(adminComputerForm(skipped))", ["count": "\(skipped)"]))
    }
  }

  private var facts: some View {
    let entries = sync["report"]["counts"]["entries"]
    let reported = sync["lastReportAt"].text
    return NessieSection {
      NessieValueRow(adminText("computerPage.sync.facts.folder"), value: folder, isMonospaced: true)
      if entries != .null {
        NessieValueRow(adminText("computerPage.sync.facts.files"), value: "\(entries.count)")
      }
      NessieValueRow(
        adminText("computerPage.sync.facts.lastReport"),
        value: reported.isEmpty
          ? adminText("computerPage.sync.facts.never") : AdminComputerWords.ago(reported))
    }
  }

  @ViewBuilder private var controls: some View {
    let busy = actions.busy != nil
    if state == "requested" && owner {
      AdminComputerButton(title: adminText("computerPage.sync.allow.button"), busy: busy) {
        send("/confirm", [:])
      }
    }
    if owner && status == "needs_reauthorization" {
      AdminComputerButton(title: adminText("computerPage.sync.controls.reauthorize"), busy: busy) {
        send("/reauthorize", [:])
      }
    }
    if owner && status == "live" {
      AdminComputerButton(
        title: adminText("computerPage.sync.controls.pause"), variant: .secondary, busy: busy
      ) { send("/pause", [:]) }
    }
    if owner && status == "paused" {
      AdminComputerButton(
        title: adminText("computerPage.sync.controls.resume"), variant: .secondary, busy: busy
      ) { send("/resume", [:]) }
    }
    if sync["canDisable"].yes && !["disabled", "not_requested"].contains(status) {
      AdminComputerButton(
        title: status == "requested"
          ? adminText("computerPage.sync.controls.decline")
          : adminText("computerPage.sync.controls.turnOff"),
        variant: .secondary
      ) { confirming = .turnOff }
    }
    if !owner { AdminComputerNote(adminText("computerPage.sync.ownerOnly", name)) }
  }

  @ViewBuilder private func held(_ held: ChatValue) -> some View {
    let count = held["count"].count
    let reason = held["reason"].text
    let values = ["count": "\(count)", "name": data.name]
    NessieNotice(
      reason == "mass_delete"
        ? adminText("computerPage.sync.held.reason.mass_delete_\(adminComputerForm(count))", values)
        : adminText("computerPage.sync.held.reason.\(reason)", values),
      title: adminText("computerPage.sync.held.title"), tone: .warning)
    .nessiePageMargin()
    let sample = held["sample"].items.map(\.text)
    if !sample.isEmpty { NessieCodeBlock(sample.joined(separator: "\n")).nessiePageMargin() }
    AdminComputerButton(title: adminText("computerPage.sync.held.restore")) {
      send("/held-deletes/restore", ["batchId": held["batchId"].text])
    }
    AdminComputerButton(
      title: adminText("computerPage.sync.held.delete"), variant: .secondary, destructive: true
    ) { confirming = .deleteHeld }
  }

  @ViewBuilder private var decisions: some View {
    let waiting = rows.filter { ["open", "resolving"].contains($0["state"].text) }
    let choices = waiting.filter { $0["kind"].text == "conflicted_copy" }
    let notes = waiting.filter { $0["kind"].text != "conflicted_copy" }
    NessieSection {
      NessieListRow(
        adminText("computerPage.sync.conflicts.title"),
        subtitle: adminText("computerPage.sync.conflicts.description", name), subtitleLines: 8)
      if choices.isEmpty { NessieListRow(adminText("computerPage.sync.conflicts.none")) }
    }
    ForEach(choices, id: \.id) { row in conflict(row) }
    if !sync["conflicts"]["nextCursor"].text.isEmpty {
      AdminComputerNote(adminText("computerPage.sync.conflicts.more"))
    }
    if !notes.isEmpty {
      NessieSection {
        NessieListRow(
          adminText("computerPage.sync.notes.title"),
          subtitle: adminText("computerPage.sync.notes.description", name), subtitleLines: 8)
      }
      ForEach(notes, id: \.id) { row in conflict(row) }
    }
  }

  @ViewBuilder private func conflict(_ row: ChatValue) -> some View {
    let reason = row["reason"].text
    let resolving = row["state"].text == "resolving"
    NessieSection {
      NessieListRow(
        row["relPath"].text,
        subtitle: adminText("computerPage.sync.reason.\(reason)", name) + "\n"
          + AdminComputerWords.ago(row["occurredAt"].text),
        titleLines: 6, subtitleLines: 10)
      if resolving { NessieListRow(adminText("computerPage.sync.conflicts.applying", name), titleLines: 4) }
    }
    if !resolving {
      NessieButtonRow {
        if row["kind"].text == "conflicted_copy" {
          NessieButton(adminText("computerPage.sync.conflicts.keepMine"), size: .compact) {
            resolve(row, "keep_mine")
          }
          NessieButton(adminText("computerPage.sync.conflicts.keepNessie"), size: .compact) {
            resolve(row, "keep_nessie")
          }
        } else {
          NessieButton(adminText("computerPage.sync.conflicts.dismiss"), size: .compact) {
            resolve(row, "dismiss")
          }
        }
        if !row["pageId"].text.isEmpty {
          NessieButton(adminText("computerPage.sync.conflicts.open"), variant: .plain, size: .compact) {
            openDocument(row["pageId"].text)
          }
        }
      }
      .nessiePageMargin()
    }
  }

  private func resolve(_ row: ChatValue, _ resolution: String) {
    send(
      "/conflicts/" + adminSegment(row.id) + "/resolve",
      ["expectedOccurredAt": row["occurredAt"].text, "resolution": resolution])
  }

  private func openDocument(_ pageID: String) {
    Task {
      let page = try? await session.get("/api/v1/knowledge/pages/" + adminSegment(pageID))
      let space = page?["spaceId"].text ?? ""
      let query = space.isEmpty ? "" : "spaceId=" + adminQuery(space) + "&"
      session.open("/knowledge-base?" + query + "pageId=" + adminQuery(pageID))
    }
  }

  /// One write to this computer's sync. A screen that fell behind reads again and says so.
  private func send(_ tail: String, _ body: [String: Any]) {
    guard actions.busy == nil else { return }
    let path = adminComputerPath(data.id, "/folder-sync" + tail)
    let stale = ["EXECUTOR_FOLDER_SYNC_STATE_INVALID", "EXECUTOR_FOLDER_SYNC_HELD_DELETES_CHANGED"]
    actions.run("sync", session, failure: adminText("computerPage.sync.errors.change")) {
      do {
        try await session.post(path, body)
      } catch let error as ChatFailure where stale.contains(error.code) {
        actions.error = adminText("computerPage.sync.errors.stale")
      }
    }
  }
}
