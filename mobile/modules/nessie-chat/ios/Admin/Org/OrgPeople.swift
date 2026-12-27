import NessieUI
import SwiftUI

/// The team a roster is of.
struct OrgTeamRef: Hashable {
  let id: String
  let name: String
}

/// People: the team's roster, and the whole organisation's for whoever administers it.
/// The organisation's binding decides whose rows these are, never the session.
struct OrgPeople: View {
  let session: AdminSession

  var body: some View {
    OrgScreen(session: session, title: adminText("operations.adminPages.people")) {
      OrgLoaded(
        session: session, path: "/api/v1/identity/organizations/current",
        failure: adminText("settings.organization.accessLoadFailed")
      ) { answer, _ in
        if session.viewer.teamID.isEmpty {
          roster(answer["data"], nil)
        } else {
          OrgLoaded(
            session: session, path: "/api/v1/identity/teams",
            failure: adminText("settings.organization.teamsLoadFailed")
          ) { teams, _ in
            roster(answer["data"], teams["data"].items.first { $0["id"].text == session.viewer.teamID })
          }
        }
      }
    }
  }

  @ViewBuilder private func roster(_ organization: ChatValue, _ record: ChatValue?) -> some View {
    let bound = organization["nameManagedExternally"].yes
    let whole = bound
      ? organization["administration"]["status"].text == "allowed" : session.viewer.isOwnerOrAdmin
    let wide = record?["organizationWide"].yes == true
    let team = wide ? nil : record.map { OrgTeamRef(id: $0["id"].text, name: $0["name"].text) }
    if team == nil, !whole {
      if wide, let record {
        let name = organization["name"].text
        NessieSection {
          NessieListRow(
            record["name"].text,
            subtitle: adminText(
              "operations.adminPages.organizationWidePeople",
              ["organization": name.isEmpty ? adminText("operations.adminPages.organisation") : name]),
            leading: .icon(.users), subtitleLines: 5)
        }
      } else {
        NessieEmptyState(adminText("operations.adminPages.peopleRefusal"), icon: .lock)
      }
    } else if bound {
      OrgRoster(session: session, organisation: whole, team: team)
    } else {
      OrgLocalPeople(session: session, organisation: whole, team: team)
    }
  }
}

/// How somebody is named and drawn in a roster.
enum OrgPerson {
  /// What they call themselves, unless that is only their address; then the address made readable.
  static func name(_ displayName: String, _ email: String) -> String? {
    let asserted = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
    if !asserted.isEmpty, !isAddress(asserted) { return asserted }
    return readable(email.isEmpty ? asserted : email)
  }

  static func name(_ person: ChatValue) -> String {
    name(person["displayName"].text, person["email"].text) ?? adminText("settings.members.unnamed")
  }

  private static func readable(_ email: String) -> String? {
    let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
    let local = address.lastIndex(of: "@").map { address[..<$0] } ?? address[...]
    let named = local.split(separator: "+", omittingEmptySubsequences: false).first ?? ""
    let words = named.split { "._- ".contains($0) }.map { $0.prefix(1).uppercased() + $0.dropFirst() }
    return words.isEmpty ? nil : words.joined(separator: " ")
  }

  private static func isAddress(_ value: String) -> Bool {
    let parts = value.split(separator: "@", omittingEmptySubsequences: false)
    return parts.count == 2 && !parts.contains(where: \.isEmpty) && !value.contains(where: \.isWhitespace)
  }

  /// Whether an invitation can be sent there.
  static func reachable(_ email: String) -> Bool {
    guard isAddress(email), let domain = email.split(separator: "@").last else { return false }
    return domain.contains(".") && !domain.hasPrefix(".") && !domain.hasSuffix(".")
  }

  static func isAdministrator(_ role: String) -> Bool { role == "owner" || role == "admin" }

  static func role(_ role: String) -> String {
    let key = "settings.members.roles." + role
    return OrgWords.optional(key, adminText("settings.members.roles.\(role)")) ?? role
  }

  /// The picture relays that may answer. The one by subject only serves the working team's roster.
  static func pictures(_ person: ChatValue, team: Bool) -> [String] {
    let user = person["userId"].text
    if !user.isEmpty { return ["/api/v1/identity/users/\(orgQuery(user))/avatar"] }
    let subject = person["uoaSub"].text
    return team && !subject.isEmpty ? ["/api/v1/identity/team/members/\(orgQuery(subject))/avatar"] : []
  }

  static func teams(_ person: ChatValue, none: String) -> String {
    let names = person["teams"].items.map { $0["name"].text }
    return names.isEmpty ? none : names.joined(separator: ", ")
  }
}

/// Supervision copy, which a family reads in its own words.
struct OrgCopy {
  let family: Bool

  init(_ session: AdminSession) { family = session.viewer.teamInterface == "family" }

  func supervision(_ key: String, _ values: [String: String] = [:]) -> String {
    family ? adminText("family-shell.supervision.\(key)", values) : adminText("settings.supervision.\(key)", values)
  }

  func rules(_ key: String, _ values: [String: String] = [:]) -> String {
    family ? adminText("family-shell.memberRules.\(key)", values) : adminText("settings.memberRules.\(key)", values)
  }

  func allowed(_ count: Int) -> String {
    family
      ? OrgWords.adminPlural("family-shell.memberRules.allowed.some", count)
      : OrgWords.adminPlural("settings.memberRules.allowed.some", count)
  }

  /// A family knows its assistant by one name.
  func agent(_ agent: ChatValue) -> String {
    let assistant = agent["agentKind"].text == "personal_assistant" || agent["personalAssistant"].yes
    return family && assistant ? adminText("family-shell.helpers.nessie") : agent["name"].text
  }
}

extension Binding where Value == Bool {
  /// True while `item` holds something; closing lets go of it.
  static func orgPresent<Item>(_ item: Binding<Item?>) -> Binding<Bool> {
    Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })
  }
}

/// A list the server pages by cursor. `path` carries the filters; another path starts at the first page.
struct OrgCursorPages<Content: View>: View {
  let session: AdminSession
  let path: String
  var failure: String?
  var refusal: (ChatFailure) -> String? = { _ in nil }
  @ViewBuilder let content: (ChatValue, @escaping () -> Void) -> Content

  var body: some View {
    OrgCursorWalk(session: session, path: path, failure: failure, refusal: refusal, content: content).id(path)
  }
}

private struct OrgCursorWalk<Content: View>: View {
  let session: AdminSession
  let path: String
  let failure: String?
  let refusal: (ChatFailure) -> String?
  let content: (ChatValue, @escaping () -> Void) -> Content
  @State private var cursor = ""
  @State private var backward = false
  @State private var page = 0
  @State private var size = 25

  var body: some View {
    OrgLoaded(session: session, path: address, failure: failure, refusal: refusal) { answer, reload in
      content(answer, reload)
      pager(answer["meta"])
    }
  }

  private var address: String {
    path + (path.contains("?") ? "&" : "?") + "direction=" + (backward ? "backward" : "forward")
      + "&limit=\(size)" + (cursor.isEmpty ? "" : "&cursor=" + orgQuery(cursor))
  }

  private func pager(_ meta: ChatValue) -> some View {
    let total = meta["total"].orgNumber.map { Int($0) }
    let more = meta["hasMore"].yes
    let count = total.map { max(1, ($0 + size - 1) / size) } ?? page + (more ? 2 : 1)
    return AdminPager(
      page: page + 1, pageCount: max(count, page + 1), total: total, pageSize: size,
      onPage: { turn($0 - 1, meta) },
      onPageSize: {
        size = $0
        first()
      })
  }

  private func turn(_ next: Int, _ meta: ChatValue) {
    let target = next > page ? meta["nextCursor"].text : meta["prevCursor"].text
    if target.isEmpty {
      // The row a page began at may be gone. The first page is always there.
      if next < page { first() }
      return
    }
    backward = next < page
    cursor = target
    page = max(0, next)
  }

  private func first() {
    cursor = ""
    backward = false
    page = 0
  }
}

/// Why a seat could not be given, and who can settle it. The App Store build sells nothing, so it names support.
struct OrgSeatNotice: View {
  let session: AdminSession
  let failure: ChatFailure
  @State private var managesBilling: Bool?

  static func explains(_ failure: ChatFailure?) -> Bool {
    guard let failure else { return false }
    switch (failure.code, failure.status) {
    case ("SEAT_CAPACITY_EXCEEDED", 409), ("BILLING_SETUP_REQUIRED", 402), ("MEMBER_BILLING_REQUIRED", 402),
      ("SEAT_PAYMENT_REQUIRED", 402), ("SEAT_PAYMENT_REQUIRED", 409):
      return true
    default: return false
    }
  }

  var body: some View {
    NessieNotice(recovery, title: title, tone: .warning) {
      if managesBilling == true {
        NessieButton(adminText("billing.recovery.contactSupport"), size: .compact) {
          session.openExternal("mailto:support@nessie.works")
        }
      }
    }
    .nessiePageMargin()
    .task {
      let path = "/api/v1/billing-platform/billing/capability?locale=" + orgBillingLocale()
      let answer = try? await session.get(path)
      guard !Task.isCancelled else { return }
      managesBilling = answer?["canManageBilling"].yes ?? false
    }
  }

  private var title: String {
    guard managesBilling == true else { return adminText("settings.members.invite.accessProblem") }
    switch failure.code {
    case "BILLING_SETUP_REQUIRED": return adminText("settings.members.invite.setupRequired")
    case "MEMBER_BILLING_REQUIRED": return adminText("settings.members.invite.billingReviewRequired")
    case "SEAT_PAYMENT_REQUIRED": return adminText("settings.members.invite.paymentRequired")
    default: return adminText("settings.members.invite.seatsFull")
    }
  }

  private var recovery: String {
    switch managesBilling {
    case nil: return adminText("common.loading")
    case true?: return adminText("settings.members.invite.supportRecovery")
    case false?: return adminText("settings.members.invite.contactAdministrator")
    }
  }
}

/// A refused write: a seat problem explains itself, anything else says what the server said.
struct OrgSeatProblem: View {
  let session: AdminSession
  @ObservedObject var action: OrgAction

  var body: some View {
    if let failure = action.failure, OrgSeatNotice.explains(failure) {
      OrgSeatNotice(session: session, failure: failure)
    } else {
      OrgProblem(action: action)
    }
  }
}
