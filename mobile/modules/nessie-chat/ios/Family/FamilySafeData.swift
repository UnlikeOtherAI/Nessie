import Foundation

/// A login in the Safe is one secret of the parents' project: the password is its value, and the
/// rest are its own fields (`admin/src/family/safe/safe-model.ts`). No read returns a value.
struct FamilySafeLogin: Identifiable, Equatable {
  let reference: String
  let purpose: String
  let userName: String
  let webAddress: String
  let note: String
  let mayManage: Bool
  var id: String { reference }

  init(_ secret: ChatValue) {
    reference = secret["reference"].text
    let described = secret["description"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    let provider = secret["provider"].text
    purpose = !described.isEmpty ? described : !provider.isEmpty ? provider : secret["name"].text
    userName = secret["userName"].text
    webAddress = secret["webAddress"].text
    note = secret["note"].text
    mayManage = secret["viewerMayManage"].yes
  }

  /// Live secrets of the parents' project, by what they are for.
  static func list(_ secrets: [ChatValue], projectID: String) -> [FamilySafeLogin] {
    secrets.filter {
      $0["scopeType"].text == "project" && $0["scopeId"].text == projectID && $0["status"].text == "active"
    }
    .map(FamilySafeLogin.init)
    .sorted { $0.purpose.localizedStandardCompare($1.purpose) == .orderedAscending }
  }

  /// The secret's key: `LOGIN_`, what it is for in capitals and a random tail. A family never sees it.
  static func secretName(_ purpose: String) -> String {
    let plain = purpose.folding(options: .diacriticInsensitive, locale: Locale(identifier: "en_US_POSIX"))
      .uppercased()
    let stem = plain.unicodeScalars
      .map { ($0.isASCII && CharacterSet.alphanumerics.contains($0)) ? String($0) : " " }
      .joined().split(separator: " ").joined(separator: "_")
    let tail = UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(6)
    return ["LOGIN", String(stem.prefix(60)), String(tail)].filter { !$0.isEmpty }.joined(separator: "_")
  }

  /// A typed address without a scheme is a web address (`normalizeWebAddress`).
  static func normalized(_ address: String) -> String {
    let trimmed = address.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return "" }
    let schemed = trimmed.range(of: #"^[a-zA-Z][a-zA-Z0-9+.\-]*:"#, options: .regularExpression) != nil
    return schemed ? trimmed : "https://" + trimmed
  }

  /// The link to open, only for an http or https address.
  static func link(_ address: String) -> URL? {
    guard !address.isEmpty, !address.contains(where: \.isWhitespace), let url = URL(string: address),
      url.scheme?.lowercased() == "http" || url.scheme?.lowercased() == "https",
      url.host?.isEmpty == false
    else { return nil }
    return url
  }
}

/// A grown-up or parent of the family, as "Who can open it" lists them.
struct FamilySafePerson: Identifiable, Equatable {
  let id: String
  let name: String
  let parent: Bool
}

struct FamilySafeKeeperList: Equatable {
  let parents: [FamilySafePerson]
  /// Grown-ups who are no parents and are not supervised: the only ones a parent may let in.
  let grownUps: [FamilySafePerson]
  var members: Set<String>
}

struct FamilySafeFiles {
  let spaceID: String
  let writable: Bool
  let pages: [DocsPage]
}

struct FamilySafeHome: Equatable {
  let viewer: FamilyViewer
  /// Nil when this person has no Safe: a child, or a grown-up no parent has let in.
  let projectID: String?
}

enum FamilySafeTab: String, Hashable {
  case logins, documents, people
}

enum FamilySafeAPI {
  /// The parents' project: the oldest live protected project other than the family's own
  /// (`findTeamAdminProject`), among the projects this person may open.
  static func home(_ api: ChatAPI, force: Bool) async throws -> FamilySafeHome {
    let viewer = try await FamilyViewer.load(api)
    guard !viewer.supervised else { return FamilySafeHome(viewer: viewer, projectID: nil) }
    let channels = try await api.get("/api/v1/messaging/channels", forceNetwork: force).items
    let family = FamilyHousehold.mainChat(channels)?["projectId"].text ?? ""
    guard !family.isEmpty else { return FamilySafeHome(viewer: viewer, projectID: nil) }
    let projects = try await api.get("/api/v1/tasks/projects", forceNetwork: force).items
    let admin = projects.filter {
      $0["archivedAt"].text.isEmpty && $0["deletedAt"].text.isEmpty
        && $0["visibility"].text == "protected" && $0.id != family
    }.min { ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id) }
    return FamilySafeHome(viewer: viewer, projectID: admin?.id)
  }

  static func logins(_ api: ChatAPI, projectID: String) async throws -> [FamilySafeLogin] {
    FamilySafeLogin.list(
      try await api.get("/api/v1/workflows/secrets", forceNetwork: true).items, projectID: projectID)
  }

  /// The parents' documents. Read as plain bytes, so nothing of the Safe is kept on the device.
  static func files(_ api: ChatAPI, projectID: String) async throws -> FamilySafeFiles {
    let project = ClientsLink.segment(projectID)
    let space = try await api.get("/api/v1/knowledge/projects/" + project + "/documents", "POST", [:])
    guard !space.id.isEmpty else { throw ChatFailure(message: familyHouseText("safe.documents.error")) }
    let path = "/api/v1/knowledge/spaces/" + ClientsLink.segment(space.id) + "/page-summaries"
    let read = try JSONDecoder().decode(ChatValue.self, from: try await api.bytes(path))
    let pages = read["data"].items.compactMap { DocsPage($0) }
      .filter { $0.kind != "folder" && $0.status != "archived" && $0.value["deletedAt"].text.isEmpty }
      .sorted { $0.updatedAt > $1.updatedAt }
    return FamilySafeFiles(spaceID: space.id, writable: space["canWrite"] != .flag(false), pages: pages)
  }

  static func keepers(_ api: ChatAPI, projectID: String) async throws -> FamilySafeKeeperList {
    var rows: [ChatValue] = []
    var cursor = ""
    repeat {
      let path = docsQuery(
        "/api/v1/identity/people",
        ["team": api.teamID, "status": "ACTIVE", "limit": "100", "cursor": cursor])
      let page = try await api.page(path, forceNetwork: true)
      rows += page["data"]["items"].items
      cursor = page["meta"]["nextCursor"].text
    } while !cursor.isEmpty && api.isActive
    let members = try await api.get(
      "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/members", forceNetwork: true)
    let people = rows.filter { !$0["userId"].text.isEmpty }.map { row in
      FamilySafePerson(
        id: row["userId"].text, name: familyHouseName(row["displayName"].text),
        parent: [row["orgRole"].text, row["teamRole"].text].contains { $0 == "owner" || $0 == "admin" })
    }
    .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    var grownUps: [FamilySafePerson] = []
    for person in people where !person.parent && person.id != api.userID {
      let supervision = try await api.get(
        "/api/v1/identity/people/" + ClientsLink.segment(person.id) + "/supervision", forceNetwork: true)
      if supervision["supervised"] == .flag(false) { grownUps.append(person) }
    }
    return FamilySafeKeeperList(
      parents: people.filter(\.parent), grownUps: grownUps,
      members: Set(members.items.map { $0["userId"].text }))
  }
}
