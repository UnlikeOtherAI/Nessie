import NessieUI
import SwiftUI

/// One of the family's people, named as a family names them: a team admin is a parent, a
/// supervised member a child, anyone else a grown-up (`admin/src/family/parents/useFamilyMembers.ts`).
struct FamilyMember: Identifiable, Equatable {
  enum Role: String { case parent, grownUp, child }

  /// Stable per row: the provider's subject on a bound family, the local id otherwise.
  let id: String
  let userID: String
  let uoaSub: String
  let name: String
  let email: String
  let role: Role
  /// The age band a parent recorded (`under-6` … `16-17`); empty when none.
  let ageBand: String
  let isSelf: Bool

  var firstName: String { FamilyWeek.firstName(name) }
  var avatar: NessieAvatar { NessieAvatar(name: name) }

  /// "8–9", or that no age is recorded.
  var age: String {
    ageBand.isEmpty
      ? familyText("parents.people.ageUnknown")
      : familyText("parents.people.age", ["band": familyText("shell.supervision.ageBands." + ageBand)])
  }
}

/// The family's people from one read of the team's roster, with supervision read per person.
/// Nothing of it is stored: every read is one the work interface already makes.
struct FamilyRoster: Equatable {
  let members: [FamilyMember]
  /// `provider` when the identity provider keeps the roster, and with it invitations.
  let source: String

  var children: [FamilyMember] { members.filter { $0.role == .child } }
  var adults: [FamilyMember] { members.filter { $0.role != .child } }

  static func load(_ api: ChatAPI) async throws -> FamilyRoster {
    let page = try await api.get(
      "/api/v1/identity/people?team=" + ClientsLink.segment(api.teamID) + "&status=ACTIVE&limit=100")
    let rows = page["items"].items
    var marks: [String: ChatValue] = [:]
    await withTaskGroup(of: (String, ChatValue?).self) { group in
      for id in Set(rows.map { $0["userId"].text }) where !id.isEmpty {
        group.addTask {
          (id, try? await api.get("/api/v1/identity/people/" + ClientsLink.segment(id) + "/supervision"))
        }
      }
      for await (id, mark) in group { marks[id] = mark }
    }
    let members = rows.map { row -> FamilyMember in
      let user = row["userId"].text
      let role = row["teamRole"].text.isEmpty ? row["orgRole"].text : row["teamRole"].text
      let mark = marks[user] ?? .null
      let name = row["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      return FamilyMember(
        id: !row["uoaSub"].text.isEmpty ? row["uoaSub"].text : !user.isEmpty ? user : row["email"].text,
        userID: user, uoaSub: row["uoaSub"].text, name: name.isEmpty ? familyText("chat.someone") : name,
        email: row["email"].text,
        role: ["owner", "admin"].contains(role) ? .parent : mark["supervised"].yes ? .child : .grownUp,
        ageBand: mark["ageBand"].text, isSelf: !user.isEmpty && user == api.userID)
    }
    return FamilyRoster(members: members, source: page["source"].text)
  }
}

/// Who may open the Safe: parents, and any other grown-up a parent has let in. A grown-up who is
/// not a parent lists the parents' project only when they are its member, so finding it there is
/// the answer (`admin/src/facades/projects/safe-keeper.ts`).
enum FamilySafeAccess {
  /// The parents' project behind the Safe: the oldest live protected project that is not the
  /// family's own (`findTeamAdminProject`).
  static func project(_ api: ChatAPI) async throws -> ChatValue? {
    async let home = FamilyHousehold.projectID(api)
    let projects = try await api.get("/api/v1/tasks/projects").items
    guard let family = try await home else { return nil }
    return projects.filter {
      $0["archivedAt"].text.isEmpty && $0["deletedAt"].text.isEmpty && $0["visibility"].text == "protected"
        && $0.id != family
    }.min { ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id) }
  }

  static func keeps(_ api: ChatAPI, viewer: FamilyViewer) async -> Bool {
    if viewer.supervised { return false }
    if viewer.parent { return true }
    return ((try? await project(api)) ?? nil) != nil
  }
}

/// A personal setting of the signed-in person (`/api/v1/workflows/settings/scoped`, scope `user`).
enum FamilySettings {
  static func read(_ api: ChatAPI, _ keys: [String]) async throws -> [String: ChatValue] {
    let found = try await api.get(
      "/api/v1/workflows/settings/scoped?keys=" + keys.joined(separator: ",") + "&scope=user")
    var values: [String: ChatValue] = [:]
    for setting in found["settings"].items { values[setting["key"].text] = setting["value"] }
    return values
  }

  static func write(_ api: ChatAPI, _ key: String, _ value: Any) async throws {
    try await api.get(
      "/api/v1/workflows/settings/scoped/" + key, "PUT", ["scope": "user", "value": value, "locked": false])
  }
}

extension Optional where Wrapped == String {
  /// The text as JSON: itself, or null when there is none.
  var orNull: Any { map { $0 as Any } ?? NSNull() }
}

extension ChatValue {
  var isNull: Bool { self == .null }

  /// What was read with the fields a write answered laid over it; the answer alone when either
  /// is not a record.
  func merging(_ answer: ChatValue) -> ChatValue {
    guard case .object(let kept) = self, case .object(let fresh) = answer else { return answer }
    return .object(kept.merging(fresh) { _, new in new })
  }

  /// The value as plain JSON, to send back what was read.
  var plain: Any {
    switch self {
    case .object(let fields): return fields.mapValues(\.plain)
    case .array(let items): return items.map(\.plain)
    case .string(let text): return text
    case .number(let number): return number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }
}
