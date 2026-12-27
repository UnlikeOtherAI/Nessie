import Foundation

/// Clients section menu data fetcher matching `mobile/src/core/navigation/menus/clients-data.ts`.
@MainActor
public final class ClientsMenuSource: MenuSource {
  public let slot = MenuSlot.comms

  struct Account { let id, label, provider, mailbox: String; let personal: Bool }
  struct Mailbox { let id, source, label, address: String; let shared: Bool; let problem: String? }
  struct Named { let id, name: String }
  struct Stage { let key, label: String; let count: Int; let mark, icon, color: String? }
  struct ClientsData {
    var accounts: [Account] = []
    var teams: [Named] = []
    var hasCrm = false
    var counts: (all: Int, mine: Int, unassigned: Int) = (0, 0, 0)
    var teamCounts: [String: Int] = [:]
    var attention: [String: Int] = [:]
    var contacts: (unlinked: Int, suggestions: Int) = (0, 0)
    var lists: [(id: String, name: String, count: Int)] = []
    var mailboxes: [Mailbox] = []
    var calendars: (accounts: [Named], kept: [Named]) = ([], [])
    var numbers: [(endpointID: String, address: String)] = []
    var outboxCounts: [String: Int] = [:]
    var outboxStages: [Stage] = []
    var inboxStages: [Stage] = []
    var people: (teamID: String, stages: [Stage])?
  }

  static let shippedStages: [String: String] = [
    "uncontacted": "Uncontacted", "cold": "Contacted · Cold", "prospect": "Prospect",
    "client": "Client", "rejected": "Rejected", "cancelled": "Cancelled", "other": "Other",
  ]
  static let providerMarks: [String: String] = [
    "email": "envelope", "sms": "sms", "facebook": "messenger", "instagram": "instagram", "whatsapp": "whatsapp",
  ]
  static let stageFaces: [String: String] = [
    "cancelled": "annoyed", "client": "laugh", "cold": "meh", "other": "meh",
    "prospect": "smilePlus", "rejected": "frown", "uncontacted": "smile",
  ]
  static let stageMarks: [String: String] = [
    "archive": "archive", "bolt": "zap", "briefcase": "briefcase", "check": "check",
    "circle-check": "circleCheck", "clock": "clock", "flag": "flag", "handshake": "handshake",
    "heart": "heart", "seedling": "sprout", "star": "star", "tag": "pricing",
    "trophy": "trophy", "user": "person", "users": "users",
  ]

  public init() {}

  public func read(http: SessionHTTPClient, input: MenuBuildInput, previous: Any?) async throws -> Any {
    var data = (previous as? ClientsData) ?? ClientsData()
    var anySuccess = false
    var firstError: Error?

    async let epReq = tryRead(http, "/api/v1/comms/endpoints")
    async let auReq = tryRead(http, "/api/v1/comms/crm-authorities")
    async let ctReq = tryRead(http, "/api/v1/comms/conversations/counts")
    async let atReq = tryRead(http, "/api/v1/comms/conversations/account-attention")
    async let ccReq = tryRead(http, "/api/v1/comms/contacts/counts")
    async let lsReq = tryRead(http, "/api/v1/comms/contact-lists")
    async let mlReq = tryRead(http, "/api/v1/comms/mail/accounts")
    async let caReq = tryRead(http, "/api/v1/comms/calendars")
    async let smReq = tryRead(http, "/api/v1/comms/sms/numbers?audience=personal")
    async let obReq = tryRead(http, "/api/v1/comms/outbox/summary")
    let loadPeople = input.isExpanded("records", false)
    async let stReq = loadPeople ? tryRead(http, "/api/v1/comms/overview/stages") : nil
    async let lfReq = loadPeople ? tryRead(http, "/api/v1/comms/overview/lifecycle") : nil

    let (ep, au, ct, at, cc, ls, ml, ca, sm, ob, st, lf) = await (
      epReq, auReq, ctReq, atReq, ccReq, lsReq, mlReq, caReq, smReq, obReq, stReq, lfReq
    )

    func track<T>(_ result: Result<T, Error>) -> T? {
      switch result {
      case .success(let val): anySuccess = true; return val
      case .failure(let err): firstError = firstError ?? err; return nil
      }
    }

    if let endpoints = track(ep), let authorities = track(au) {
      await applyEndpoints(endpoints: endpoints, authorities: authorities, http: http, into: &data)
    }
    applyConversationResults(ct: track(ct), at: track(at), cc: track(cc), ls: track(ls), into: &data)
    applyChannelResults(ml: track(ml), ca: track(ca), sm: track(sm), ob: track(ob), into: &data)
    if let st, let lf, let stagesVal = track(st), let lifeVal = track(lf) {
      applyPeopleStages(stagesVal: stagesVal, lifeVal: lifeVal, into: &data)
    }
    if !anySuccess, let firstError { throw firstError }
    return data
  }

  private func applyEndpoints(
    endpoints: JSONValue, authorities: JSONValue, http: SessionHTTPClient, into data: inout ClientsData
  ) async {
    let rows = endpoints["endpoints"].arrayValue
    let owning = Set(rows.map { $0["teamId"].text })
    data.teams = authorities["teams"].arrayValue
      .filter { owning.contains($0["id"].text) }
      .map { Named(id: $0["id"].text, name: $0["name"].text) }
    data.hasCrm = !authorities["authorities"].arrayValue.isEmpty
    data.accounts = rows.compactMap { row in
      let waitingWeb = row["provider"].text == "web"
        && row["activatedAt"].isNull && row["status"].text != "disconnected"
      guard row["canRead"].yes, !waitingWeb else { return nil }
      return Account(
        id: row["id"].text, label: row["label"].text, provider: row["provider"].text,
        mailbox: row["mailboxConnectionId"].text, personal: row["audience"].text == "personal"
      )
    }
    if data.teams.count >= 2 {
      for team in data.teams {
        let encoded = ScreenBarRoutes.encodePathSegment(team.id)
        if let ans = try? await http.readData("/api/v1/comms/conversations/counts?teamId=\(encoded)") {
          data.teamCounts[team.id] = ans["all"].intValue
        }
      }
    }
  }

  private func applyConversationResults(
    ct: JSONValue?, at: JSONValue?, cc: JSONValue?, ls: JSONValue?, into data: inout ClientsData
  ) {
    if let val = ct {
      data.counts = (val["all"].intValue, val["mine"].intValue, val["unassigned"].intValue)
    }
    if let val = at {
      let pairs = val.arrayValue.map { ($0["endpointId"].text, $0["count"].intValue) }
      data.attention = Dictionary(uniqueKeysWithValues: pairs)
    }
    if let val = cc {
      data.contacts = (val["unlinked"].intValue, val["suggestions"].intValue)
    }
    if let val = ls {
      data.lists = val["lists"].arrayValue.map { ($0["id"].text, $0["name"].text, $0["count"].intValue) }
    }
  }

  private func applyChannelResults(
    ml: JSONValue?, ca: JSONValue?, sm: JSONValue?, ob: JSONValue?, into data: inout ClientsData
  ) {
    if let val = ml {
      data.mailboxes = val.arrayValue.map { row in
        let status = row["status"].text
        let problem: String? = row["canRead"].yes ? nil
          : (status == "needs_reauthorization" ? "reconnect" : (status == "disabled" ? "off" : "no-access"))
        let addr = row["address"].text
        let label = row["label"].text
        return Mailbox(
          id: row["id"].text, source: row["source"].text, label: label.isEmpty ? addr : label,
          address: addr, shared: row["scope"].text == "shared", problem: problem
        )
      }
    }
    if let val = ca {
      let accounts = val["accounts"].arrayValue.map { Named(id: $0["id"].text, name: $0["account"].text) }
      let kept = val["calendars"].arrayValue
        .filter { !$0["schedule"].yes }
        .map { Named(id: $0["id"].text, name: $0["name"].text) }
      data.calendars = (accounts, kept)
    }
    if let val = sm {
      data.numbers = val.arrayValue.compactMap { row in
        let id = row["endpointId"].text
        return id.isEmpty ? nil : (id, row["address"].text)
      }
    }
    if let val = ob {
      data.outboxCounts = val["counts"].objectValue.mapValues(\.intValue)
      data.outboxStages = parseStages(val["lifecycle"])
      data.inboxStages = parseStages(val["inboxLifecycle"])
    }
  }

  private func applyPeopleStages(stagesVal: JSONValue, lifeVal: JSONValue, into data: inout ClientsData) {
    let counts = Dictionary(uniqueKeysWithValues: parseStages(lifeVal["stages"]).map { ($0.key, $0.count) })
    if stagesVal["state"].text == "ready" {
      let mapped = parseStages(stagesVal["stages"]).map {
        Stage(key: $0.key, label: $0.label, count: counts[$0.key] ?? 0, mark: $0.mark, icon: $0.icon, color: $0.color)
      }
      data.people = (stagesVal["teamId"].text, mapped)
    } else {
      data.people = nil
    }
  }

  private func parseStages(_ val: JSONValue) -> [Stage] {
    val.arrayValue.compactMap { row in
      let key = row["key"].text
      guard !key.isEmpty else { return nil }
      return Stage(
        key: key, label: row["label"].text, count: row["count"].intValue,
        mark: row["mark"].stringValue, icon: row["icon"].stringValue, color: row["color"].stringValue
      )
    }
  }

  private func tryRead(_ http: SessionHTTPClient, _ path: String) async -> Result<JSONValue, Error> {
    do { return .success(try await http.readData(path)) } catch { return .failure(error) }
  }
}
