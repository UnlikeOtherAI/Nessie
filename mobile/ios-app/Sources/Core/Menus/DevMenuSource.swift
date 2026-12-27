import Foundation

/// Dev section menu: static pages, active/waiting tickets, T3 Code sessions with organize actions,
/// and optional Codex/Claude reported sessions.
@MainActor
public final class DevMenuSource: MenuSource {
  public let slot = MenuSlot.dev

  private struct Ticket { let id, key, title, stage, reason: String }
  private struct T3Session {
    let executorID, machine, id, title, status, section, updatedAt: String
    let pinned, settled, archived, running, canOrganize, supportsArchive: Bool
    let snoozedUntil: String?
    let groupName: String?
  }
  private struct ReportedSession { let executorID, sessionID, title, machine, agent: String }
  private struct DevData {
    var tickets: [Ticket] = []
    var t3: [T3Session] = []
    var t3HasMachines = false
    var reported: [ReportedSession] = []
  }

  public init() {}

  public func read(http: SessionHTTPClient, input: MenuBuildInput, previous: Any?) async throws -> Any {
    let prev = (previous as? DevData) ?? DevData()
    async let ticketsReq = try? http.readData("/api/v1/executors/dev/work?view=open")
    async let t3Req = try? http.readData("/api/v1/executors/dev/machines/t3-sessions")
    async let featReq = try? http.readData("/api/v1/executors/dev/features")
    let (ticketsVal, t3Val, featVal) = await (ticketsReq, t3Req, featReq)

    let tickets: [Ticket] = ticketsVal.map { val in
      val["items"].arrayValue.compactMap { row in
        let id = row["taskId"].text
        let title = row["title"].text
        guard !id.isEmpty, !title.isEmpty else { return nil }
        return Ticket(
          id: id, key: row["key"].text, title: title,
          stage: row["stage"].text, reason: row["stageReason"].text
        )
      }
    } ?? prev.tickets

    let parsedT3: ([T3Session], Bool) = t3Val.map(parseT3) ?? (prev.t3, prev.t3HasMachines)

    let reported: [ReportedSession]
    if featVal?["otherSessions"].yes == true,
       let cat = try? await http.readData("/api/v1/executors/executor-sessions/catalog?source=all&limit=100") {
      reported = cat["items"].arrayValue.compactMap { row in
        let exID = row["executorId"].text
        let sID = row["sessionId"].text
        guard !exID.isEmpty, !sID.isEmpty else { return nil }
        return ReportedSession(
          executorID: exID, sessionID: sID,
          title: row["title"].text, machine: row["executorLabel"].text, agent: row["agent"].text
        )
      }
    } else if featVal != nil {
      reported = []
    } else {
      reported = prev.reported
    }
    return DevData(tickets: tickets, t3: parsedT3.0, t3HasMachines: parsedT3.1, reported: reported)
  }

  public func act(command: String, data: Any?, input: MenuBuildInput, http: SessionHTTPClient) async -> MenuRefusal? {
    let parsed = JSONValue.decode(command).arrayValue.map(\.text)
    guard parsed.count >= 3 else { return nil }
    let (executorID, threadID, action) = (parsed[0], parsed[1], parsed[2])
    let extra = parsed.count > 3 ? parsed[3] : ""
    guard !executorID.isEmpty, !threadID.isEmpty, !action.isEmpty else { return nil }
    let session = (data as? DevData)?.t3.first(where: { $0.executorID == executorID && $0.id == threadID })
    let machine = session?.machine ?? ""
    let title = (session?.title.isEmpty == false ? session?.title : nil) ?? input.copy.nav("dev.untitled")
    let encExec = ScreenBarRoutes.encodePathSegment(executorID)
    let encThread = ScreenBarRoutes.encodePathSegment(threadID)
    let path = "/api/v1/executors/\(encExec)/t3-sessions/\(encThread)/organize"
    var body: [String: Any] = ["action": action]
    if action == "snooze", !extra.isEmpty { body["snoozedUntil"] = extra }
    do {
      let res = try await http.readData(path, method: "POST", body: body)
      if res["ok"].yes { return nil }
      let code = res["code"].text
      return refusal(code: code, machine: machine, title: title, hold: res["ticketHold"], copy: input.copy)
    } catch let failure as APIFailure {
      let code = [400, 401, 403, 404, 422].contains(failure.status) ? "not_sent" : "unknown"
      return refusal(code: code, machine: machine, title: title, hold: .null, copy: input.copy)
    } catch {
      return refusal(code: "unknown", machine: machine, title: title, hold: .null, copy: input.copy)
    }
  }

  public func draw(data raw: Any?, input: MenuBuildInput) -> MenuColumnModel {
    let data = (raw as? DevData) ?? DevData()
    var entries: [MenuEntryModel] = [
      MenuWire.row(
        id: "dev-work", title: input.copy.nav("dev.work"),
        address: input.besideList ? "/dev" : "/dev/work", icon: "code"
      ),
      MenuWire.row(
        id: "dev-machines", title: input.copy.nav("dev.machines"), address: "/dev/machines", icon: "computer"
      ),
      MenuWire.row(
        id: "dev-builderella", title: input.copy.nav("dev.builderella"), address: "/dev/builderella", icon: "code"
      ),
      MenuWire.row(id: "dev-failing-ci", title: input.copy.nav("dev.ci"), address: "/dev/failing-ci", icon: "list"),
      MenuWire.row(
        id: "dev-deeptest", title: input.copy.nav("dev.deepTest"), address: "/dev/deeptest", icon: "shieldAlert"
      ),
      MenuWire.row(
        id: "dev-model-preferences", title: input.copy.nav("dev.modelPreferences"),
        address: "/dev/model-preferences", icon: "listOrdered"
      ),
    ]
    let waiting = data.tickets.filter { $0.stage == "needs_you" }
    let rest = data.tickets.filter { $0.stage != "needs_you" }
    if !waiting.isEmpty {
      entries += fold(
        "dev-needs-you", title: input.copy.nav("dev.needsYou"),
        rows: waiting.map { ticketRow($0, input) }, input: input
      )
    }
    if !rest.isEmpty {
      entries += fold(
        "dev-tickets", title: input.copy.nav("dev.tickets"),
        rows: rest.map { ticketRow($0, input) }, input: input
      )
    }
    if data.t3HasMachines || !data.t3.isEmpty {
      entries += t3Section(data.t3, input: input)
    }
    if !data.reported.isEmpty {
      let repRows = data.reported.map { item in
        let encExec = ScreenBarRoutes.encodePathSegment(item.executorID)
        let encSess = ScreenBarRoutes.encodePathSegment(item.sessionID)
        let hint = [item.machine, input.copy.nav("dev.sources.\(item.agent)")]
          .filter { !$0.isEmpty }.joined(separator: " · ")
        return MenuWire.row(
          id: "dev-rep-\(item.executorID)-\(item.sessionID)",
          title: item.title.isEmpty ? input.copy.nav("dev.untitled") : item.title,
          address: "/dev/\(encExec)/\(encSess)", depth: 1, icon: "code", hint: hint
        )
      }
      entries += fold(
        "dev-reported", title: input.copy.nav("dev.sources.codex"), rows: repRows, input: input, startsOpen: false
      )
    }
    return MenuColumnModel(
      id: "dev", label: input.copy.nav("dev.title"),
      entries: MenuWire.markCurrent(entries, current: input.current)
    )
  }

  private func ticketRow(_ ticket: Ticket, _ input: MenuBuildInput) -> MenuEntryModel {
    let reason = input.copy.nav("dev.reasons.\(ticket.reason)")
    let stage = input.copy.nav("dev.stages.\(ticket.stage)")
    let hint = [ticket.key, reason.isEmpty ? stage : reason].filter { !$0.isEmpty }.joined(separator: " · ")
    return MenuWire.row(
      id: "dev-ticket-\(ticket.id)", title: ticket.title, address: "/dev/work/\(ticket.id)", icon: "code", hint: hint
    )
  }

  private func t3Section(_ sessions: [T3Session], input: MenuBuildInput) -> [MenuEntryModel] {
    let active = sessions.filter { !$0.archived && !$0.settled }
    let settled = sessions.filter { !$0.archived && $0.settled }
    let needsYou = active.filter { ["approval", "input", "action", "request"].contains($0.status) }.count
    var rows: [MenuEntryModel] = active.map { sessionRow($0, input: input, depth: 1) }
    if !settled.isEmpty {
      let settledRows = settled.prefix(15).map { sessionRow($0, input: input, depth: 2) }
      rows += MenuWire.fold(
        id: "dev-t3-settled", title: input.copy.nav("dev.t3.settled"), rows: Array(settledRows),
        expanded: input.isExpanded("dev-t3-settled", false),
        expandLabel: input.copy.nav("clients.expand", ["name": input.copy.nav("dev.t3.settled")]),
        collapseLabel: input.copy.nav("clients.collapse", ["name": input.copy.nav("dev.t3.settled")]),
        kind: "fold", depth: 1, count: (settled.count, String(settled.count))
      )
    }
    if rows.isEmpty {
      rows = [MenuEntryModel(
        id: "dev-t3-empty", kind: "note", depth: 1, title: input.copy.nav("dev.t3.empty"), commands: []
      )]
    }
    return MenuWire.fold(
      id: "dev-t3", title: input.copy.nav("dev.t3Sessions"), rows: rows,
      expanded: input.isExpanded("dev-t3", false),
      expandLabel: input.copy.nav("clients.expand", ["name": input.copy.nav("dev.t3Sessions")]),
      collapseLabel: input.copy.nav("clients.collapse", ["name": input.copy.nav("dev.t3Sessions")]),
      count: (active.count, String(active.count)),
      badge: needsYou > 0 ? (needsYou, input.copy.navCount("dev.t3.needsYou", count: needsYou)) : nil
    )
  }

  private func sessionRow(_ session: T3Session, input: MenuBuildInput, depth: Int) -> MenuEntryModel {
    let statusText = input.copy.nav("dev.t3.status.\(session.status)")
    let warn = ["approval", "input", "action", "request", "failed", "limited"].contains(session.status)
    let acc: [MenuAccessoryModel] = statusText.isEmpty ? [] : [
      MenuAccessoryModel(
        icon: warn ? "circleAlert" : nil, label: statusText, text: statusText, warning: warn ? true : nil
      ),
    ]
    let hint = [session.machine, session.groupName ?? "", session.pinned ? input.copy.nav("dev.t3.pinned") : ""]
      .filter { !$0.isEmpty }.joined(separator: " · ")
    var actions: [MenuActionModel] = []
    if session.canOrganize {
      let cmd: (String) -> String = {
        MenuWire.actCommand(JSONStringify.encode([session.executorID, session.id, $0, ""]))
      }
      if !session.settled {
        actions.append(MenuActionModel(
          id: cmd(session.pinned ? "unpin" : "pin"),
          label: input.copy.nav(session.pinned ? "dev.t3.organize.unpin" : "dev.t3.organize.pin"),
          icon: session.pinned ? "pinOff" : "pin", disabled: false
        ))
      }
      actions.append(MenuActionModel(
        id: cmd(session.settled ? "unsettle" : "settle"),
        label: input.copy.nav(session.settled ? "dev.t3.organize.unsettle" : "dev.t3.organize.settle"),
        icon: "check", disabled: session.running && !session.settled
      ))
      if session.supportsArchive {
        actions.append(MenuActionModel(
          id: cmd("archive"), label: input.copy.nav("dev.t3.organize.archive"),
          icon: "archive", disabled: session.running
        ))
      }
    }
    return MenuWire.row(
      id: "dev-t3-\(session.executorID)/\(session.id)",
      title: session.title.isEmpty ? input.copy.nav("dev.untitled") : session.title,
      address: "/dev/t3/\(session.executorID)/\(session.id)",
      depth: depth, icon: "code", hint: hint, accessories: acc, context: actions
    )
  }

  private func fold(
    _ id: String, title: String, rows: [MenuEntryModel], input: MenuBuildInput, startsOpen: Bool = true
  ) -> [MenuEntryModel] {
    MenuWire.fold(
      id: id, title: title, rows: rows, expanded: input.isExpanded(id, startsOpen),
      expandLabel: input.copy.nav("clients.expand", ["name": title]),
      collapseLabel: input.copy.nav("clients.collapse", ["name": title])
    )
  }

  private func parseT3(_ value: JSONValue) -> ([T3Session], Bool) {
    let items = value["items"].arrayValue
    var sessions: [T3Session] = []
    for machine in items {
      let exID = machine["executorId"].text
      let label = machine["label"].text
      guard !exID.isEmpty else { continue }
      for row in machine["snapshot"]["rows"].arrayValue {
        let id = row["id"].text
        guard !id.isEmpty else { continue }
        sessions.append(T3Session(
          executorID: exID, machine: label, id: id, title: row["title"].text,
          status: row["status"].text, section: row["section"].text, updatedAt: row["updatedAt"].text,
          pinned: row["pinned"].yes || row["section"].text == "pinned",
          settled: row["settled"].yes || !row["settledAt"].isNull,
          archived: row["archived"].yes || !row["archivedAt"].isNull,
          running: row["running"].yes || row["section"].text == "working",
          canOrganize: row["canOrganize"].yes,
          supportsArchive: row["supportsArchive"].yes,
          snoozedUntil: row["snoozedUntil"].stringValue,
          groupName: row["group"]["name"].stringValue
        ))
      }
    }
    return (sessions, !items.isEmpty)
  }

  private func refusal(code: String, machine: String, title: String, hold: JSONValue, copy: CopyStore) -> MenuRefusal {
    let vals = ["computer": machine, "ticket": hold["key"].text, "title": title]
    if code == "unknown" {
      return MenuRefusal(
        title: copy.nav("dev.t3.unknownTitle", vals), body: copy.nav("dev.t3.unknownBody"), address: nil
      )
    }
    let keyMap: [String: String] = [
      "busy": "busy", "offline": "offline", "denied": "denied", "gone": "gone",
      "ticket_hold": "ticketHold", "approval": "approval", "not_sent": "notSent",
    ]
    let bodyKey = keyMap[code] ?? "other"
    let taskID = hold["taskId"].text
    return MenuRefusal(
      title: copy.nav("dev.t3.errors.title", vals),
      body: copy.nav("dev.t3.errors.\(bodyKey)", vals),
      address: taskID.isEmpty ? nil : "/dev/work/\(ScreenBarRoutes.encodePathSegment(taskID))"
    )
  }
}
