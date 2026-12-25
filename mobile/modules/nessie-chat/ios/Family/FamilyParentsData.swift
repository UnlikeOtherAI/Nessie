import NessieUI
import SwiftUI
import UIKit

/// How a family names a member: a team admin is a parent, a supervised member a child, anyone else
/// a grown-up (`useFamilyMembers.ts`).
enum FamilyMemberRole: String, CaseIterable {
  case parent, grownUp, child

  /// The web's word for the group (`people.groups.*`, `people.invitedAs.*`).
  var key: String { self == .grownUp ? "grown-up" : rawValue }
}

/// Every family plan includes this many grown-ups; children are free.
let familyIncludedGrownUps = 2

struct FamilyMember: Identifiable, Equatable {
  /// Stable per row: the sign-in provider's subject, the local id otherwise.
  let id: String
  let userID: String
  let subject: String
  let name: String
  let email: String
  let attachment: String
  let role: FamilyMemberRole
  let ageBand: String
  let isSelf: Bool
  let colour: String

  var ageLine: String {
    ageBand.isEmpty
      ? familyHouseText("parents.people.ageUnknown")
      : familyHouseText("parents.people.age", ["band": familyAgeBandName(ageBand)])
  }
}

func familyAgeBandName(_ band: String) -> String { familyHomeText("shell.supervision.ageBands." + band) }

let familyAgeBands = ["under-6", "6-7", "8-9", "10-12", "13-15", "16-17"]

/// An invitation nobody has answered or withdrawn yet.
struct FamilyInvitation: Identifiable, Equatable {
  let id: String
  let name: String
  let role: FamilyMemberRole
  let sent: Date?

  init?(_ value: ChatValue) {
    let status = value["status"].text
    guard status.isEmpty || status == "pending" else { return nil }
    id = value["inviteId"].text
    let named = value["name"].text
    name = named.isEmpty ? value["email"].text : named
    let admin = ["owner", "admin"].contains(value["teamRole"].text)
    role = value["supervision"] != .null ? .child : admin ? .parent : .grownUp
    sent = FamilyDay.instant(value["lastSentAt"].text)
  }
}

struct FamilyRoster: Equatable {
  var members: [FamilyMember]
  /// The roster is the sign-in provider's, which is the one that sends invitations.
  let provider: Bool
  var invitations: [FamilyInvitation]

  var children: [FamilyMember] { members.filter { $0.role == .child } }
  /// The grown-ups already in the family, and those invited: what the seat notices count.
  var grownUps: Int { members.filter { $0.role != .child }.count }
  var invitedGrownUps: Int { invitations.filter { $0.role != .child }.count }
}

enum FamilyParentsAPI {
  static let roles = ["owner", "admin"]

  static func person(_ userID: String) -> String {
    "/api/v1/identity/people/" + ClientsLink.segment(userID)
  }

  static func invitationsPath(_ api: ChatAPI) -> String {
    "/api/v1/identity/team/invitations?team=" + ClientsLink.segment(api.teamID)
  }

  /// Everyone in the family. Supervision is the server's answer for each of them, never kept.
  static func roster(_ api: ChatAPI, invitations: Bool, force: Bool) async throws -> FamilyRoster {
    let path = "/api/v1/identity/people?team=" + ClientsLink.segment(api.teamID) + "&status=ACTIVE&limit=100"
    let read = try await api.get(path, forceNetwork: force)
    let assignees = (try? await api.get("/api/v1/tasks/assignees", forceNetwork: force))?.items ?? []
    let colours = FamilyColour.ofRoster(read["items"].items, assignees: assignees)
    var members: [FamilyMember] = []
    for row in read["items"].items {
      let userID = row["userId"].text
      let subject = row["uoaSub"].text
      let role = row["teamRole"].text.isEmpty ? row["orgRole"].text : row["teamRole"].text
      var supervised = false
      var band = ""
      if !userID.isEmpty {
        let mark = try await Self.mark(api, userID)
        supervised = mark["supervised"].yes
        band = mark["ageBand"].text
      }
      let email = row["email"].text
      members.append(FamilyMember(
        id: subject.isEmpty ? (userID.isEmpty ? email : userID) : subject, userID: userID, subject: subject,
        name: familyHouseName(row["displayName"].text), email: email,
        attachment: row["avatarAttachmentId"].text,
        role: roles.contains(role) ? .parent : supervised ? .child : .grownUp, ageBand: band,
        isSelf: !userID.isEmpty && userID == api.userID, colour: colours[FamilyColour.rosterKey(row)] ?? ""))
    }
    let provider = read["source"].text == "provider"
    let waiting = invitations && provider ? try await Self.invitations(api) : []
    return FamilyRoster(members: members, provider: provider, invitations: waiting)
  }

  /// Empty when the server says they are no member of this team, so there is no mark to have.
  private static func mark(_ api: ChatAPI, _ userID: String) async throws -> ChatValue {
    do {
      return try await api.get(person(userID) + "/supervision", forceNetwork: true)
    } catch let failure as ChatFailure where failure.status == 404 {
      return .null
    }
  }

  private static func invitations(_ api: ChatAPI) async throws -> [FamilyInvitation] {
    var found: [FamilyInvitation] = []
    var cursor = ""
    repeat {
      var path = invitationsPath(api) + "&limit=100"
      if !cursor.isEmpty { path += "&cursor=" + ClientsLink.segment(cursor) }
      let page = try await api.page(path, forceNetwork: true)
      found += page["data"]["items"].items.compactMap(FamilyInvitation.init)
      cursor = page["meta"]["nextCursor"].text
    } while !cursor.isEmpty && api.isActive
    return found
  }

  /// The members' own photos, where they have one. A missing picture is drawn as initials.
  @MainActor static func photos(_ api: ChatAPI, members: [FamilyMember]) async -> [String: UIImage] {
    var found: [String: UIImage] = [:]
    for member in members {
      guard let photo = ChatAvatarSpec.person(
        id: member.userID, uoaSub: member.subject, attachment: member.attachment),
        let spec = ChatAvatarSpec(decoding: photo),
        let image = await ChatAvatarStore.shared.image(api, paths: spec.paths)
      else { continue }
      found[member.id] = image
    }
    return found
  }
}

/// The family's people as the Parents screens hold them, in memory only.
@MainActor final class FamilyParentsStore: ObservableObject {
  let api: ChatAPI
  private let invitations: Bool
  @Published private(set) var roster: NessieLoadPhase<FamilyRoster> = .loading
  @Published private(set) var photos: [String: UIImage] = [:]

  init(api: ChatAPI, invitations: Bool = false) {
    self.api = api
    self.invitations = invitations
  }

  var loaded: FamilyRoster? {
    if case .loaded(let value) = roster { return value }
    return nil
  }

  /// A refusal clears what was drawn; any other failure keeps it.
  func load(force: Bool = false) async {
    do {
      let value = try await FamilyParentsAPI.roster(api, invitations: invitations, force: force)
      guard !Task.isCancelled, api.isActive else { return }
      roster = .loaded(value)
      photos = await FamilyParentsAPI.photos(api, members: value.members)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = roster, !DocsAPI.withdrawn(error) { return }
      roster = .failed(familyHouseText("parents.error"))
    }
  }

  func avatar(_ member: FamilyMember, size: NessieAvatarSize = .md) -> NessieAvatar {
    NessieAvatar(
      name: member.name, image: photos[member.id].map { Image(uiImage: $0) }, size: size)
  }
}
