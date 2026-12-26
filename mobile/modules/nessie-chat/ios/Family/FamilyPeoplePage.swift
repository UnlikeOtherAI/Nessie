import NessieUI
import SwiftUI

/// The family's invitations nobody has answered yet (`GET /api/v1/identity/team/invitations`).
struct FamilyInvitation: Identifiable, Equatable {
  let record: ChatValue
  var id: String { record["inviteId"].text }
  var name: String {
    let said = record["name"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    return !said.isEmpty ? said : !record["email"].text.isEmpty ? record["email"].text
      : familyText("parents.people.someone")
  }
  /// Who it will make: a child when it was sent with supervision, a parent when it asks for an admin.
  var role: String {
    !record["supervision"].isNull ? "child"
      : ["owner", "admin"].contains(record["teamRole"].text) ? "parent" : "grown-up"
  }
  var pending: Bool { record["status"].text.isEmpty || record["status"].text == "pending" }

  /// The invitations still waiting; none when the family's roster is not the provider's.
  static func waiting(_ api: ChatAPI) async -> [FamilyInvitation] {
    let answer = (try? await api.get(
      "/api/v1/identity/team/invitations?team=" + ClientsLink.segment(api.teamID))) ?? .null
    let rows = answer["items"].items.isEmpty ? answer.items : answer["items"].items
    return rows.map(FamilyInvitation.init).filter(\.pending)
  }
}

/// The plan includes this many grown-ups; each one more is a paid seat.
enum FamilySeats {
  static let included = 2
}

/// `/family/parents/people` — everyone in the family and the invitations waiting. A parent
/// invites a grown-up, adds a child, sends an invitation again or withdraws it, and removes
/// somebody. The roster and the invitations are the identity provider's own.
struct FamilyPeoplePage: View {
  let api: ChatAPI

  private struct Loaded {
    let roster: FamilyRoster
    let waiting: [FamilyInvitation]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var inviting: FamilyInviteSheet.Kind?
  @State private var removing: FamilyMember?
  @State private var managing: FamilyInvitation?
  @State private var refusal: String?
  @State private var toast: NessieToast?

  private var team: String { "?team=" + ClientsLink.segment(api.teamID) }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
        Text(familyText("parents.people.subtitle")).nessieText(.label, .inkMuted).nessiePageMargin()
        NessieButtonRow {
          NessieButton(familyText("parents.people.inviteGrownUp"), icon: .personAdd, variant: .primary) {
            inviting = .grownUp
          }
          NessieButton(familyText("parents.people.addChild"), icon: .plus) { inviting = .child }
        }
        .nessiePageMargin()
        if let refusal { FamilyRefusalLine(text: refusal) }
        group("parent", loaded.roster.members.filter { $0.role == .parent })
        group("grown-up", loaded.roster.members.filter { $0.role == .grownUp })
        group("child", loaded.roster.children)
        waiting(loaded.waiting)
        Text(seats(loaded)).nessieText(.footnote, .inkMuted).nessiePageMargin()
      })
    })
    .navigationTitle(familyText("parents.people.title"))
    .sheet(item: $inviting) { kind in
      FamilyInviteSheet(api: api, kind: kind, seats: grownUps) { sent in
        inviting = nil
        if sent { revision += 1 }
      }
    }
    .nessieConfirm(
      familyText("parents.people.removeTitle", ["name": removing?.name ?? ""]),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      message: familyText("parents.people.removeBody", ["name": removing?.name ?? ""]),
      confirmTitle: familyText("parents.people.removeConfirm"), cancelTitle: familyText("parents.invite.cancel")
    ) {
      if let member = removing { Task { await remove(member) } }
    }
    .nessieToast($toast)
    .task(id: revision) { await load() }
  }

  /// Grown-ups in the family and invited: what a new invitation is counted against.
  private var grownUps: Int {
    guard case .loaded(let loaded) = phase else { return 0 }
    return loaded.roster.adults.count + loaded.waiting.filter { $0.role != "child" }.count
  }

  private func seats(_ loaded: Loaded) -> String {
    let joined = max(0, loaded.roster.adults.count - FamilySeats.included)
    let later = max(0, grownUps - FamilySeats.included) - joined
    return [
      familyText("parents.people.plan"), joined > 0 ? familyCount("parents.people.extra", joined) : nil,
      later > 0 ? familyCount("parents.people.extraLater", later) : nil
    ].compactMap { $0 }.joined(separator: " ")
  }

  private func group(_ role: String, _ people: [FamilyMember]) -> some View {
    NessieSection(familyText("parents.people.groups." + role)) {
      if people.isEmpty {
        Text(familyText("parents.people.none." + role)).nessieText(.body, .inkMuted).familyCardBlock()
      }
      ForEach(Array(people.enumerated()), id: \.element.id) { index, person in
        NessieRowLayout {
          person.avatar
        } content: {
          VStack(alignment: .leading, spacing: NessieSpace.s2) {
            Text(person.isSelf ? familyText("parents.people.you", ["name": person.name]) : person.name)
              .nessieText(.body, .ink)
            Text(person.role == .child ? person.age : person.email).nessieText(.footnote, .inkMuted)
            if person.role != .child, role == "grown-up", index + parents >= FamilySeats.included {
              NessiePill(familyText("parents.people.paidSeat"), tone: .info)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        } trailing: {
          if !person.isSelf {
            NessieIconButton(
              .userMinus, label: familyDetails(familyText("parents.people.remove"), person.name) ?? person.name,
              variant: .plain, size: .compact
            ) { removing = person }
          }
        }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.people." + role)
  }

  private var parents: Int {
    guard case .loaded(let loaded) = phase else { return 0 }
    return loaded.roster.members.filter { $0.role == .parent }.count
  }

  private func waiting(_ invitations: [FamilyInvitation]) -> some View {
    NessieSection(familyText("parents.people.waiting")) {
      if invitations.isEmpty {
        Text(familyText("parents.people.noneWaiting")).nessieText(.body, .inkMuted).familyCardBlock()
      }
      ForEach(invitations) { invitation in
        let sent = FamilyDay.instant(invitation.record["createdAt"].text).map {
          familyText("parents.people.sent", ["date": FamilyDay.dayAndMonth($0)])
        }
        NessieListRow(
          invitation.name,
          subtitle: familyDetails(familyText("parents.people.invitedAs." + invitation.role), sent),
          leading: .icon(.mail, tone: .neutral), accessory: .chevron
        ) { managing = invitation }
          // On a tablet the choices point at the row they are about.
          .nessieActions(
            invitation.name,
            isPresented: Binding(get: { managing?.id == invitation.id }, set: { if !$0 { managing = nil } }),
            items: [
              NessieMenuItem(familyText("parents.people.resend"), icon: .paperPlane) { act("resend", invitation) },
              NessieMenuItem(familyText("parents.people.revoke"), icon: .trash, destructive: true) {
                act("revoke", invitation)
              }
            ],
            cancelTitle: familyText("parents.invite.cancel"))
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.people.waiting")
  }

  private func act(_ action: String, _ invitation: FamilyInvitation) {
    refusal = nil
    Task { @MainActor in
      let path = "/api/v1/identity/team/invitations/" + ClientsLink.segment(invitation.id) + "/" + action + team
      let done = (try? await api.page(path, "POST", [:])) != nil
      guard api.isActive else { return }
      if done {
        revision += 1
      } else {
        refusal = familyText(action == "resend" ? "parents.people.resendFailed" : "parents.people.revokeFailed")
      }
    }
  }

  /// Somebody the identity provider keeps is removed there; one known only here is switched off.
  @MainActor private func remove(_ member: FamilyMember) async {
    refusal = nil
    var done = false
    if !member.uoaSub.isEmpty {
      let path = "/api/v1/identity/team/members/" + ClientsLink.segment(member.uoaSub) + team
      done = (try? await api.page(path, "DELETE")) != nil
    } else if !member.userID.isEmpty {
      let path = "/api/v1/identity/users/" + ClientsLink.segment(member.userID) + "/deactivate"
      done = (try? await api.page(path, "POST", [:])) != nil
    }
    guard api.isActive else { return }
    if done { revision += 1 } else { refusal = familyText("parents.people.removeFailed", ["name": member.name]) }
  }

  @MainActor private func load() async {
    do {
      async let waiting = FamilyInvitation.waiting(api)
      let roster = try await FamilyRoster.load(api)
      let invited = await waiting
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(roster: roster, waiting: invited))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("parents.error"))
    }
  }
}

/// Invite a grown-up, or add a child. The invitation goes to the address typed; what it will
/// cost, and what a child's parents will be able to read, is said before it is sent.
struct FamilyInviteSheet: View {
  enum Kind: String, Identifiable {
    case grownUp, child
    var id: String { rawValue }
  }

  let api: ChatAPI
  let kind: Kind
  /// Grown-ups already in the family or invited.
  let seats: Int
  /// A new family's first grown-up is usually the other parent.
  var opensOnParent = false
  /// Closed: true when an invitation was sent.
  let close: (Bool) -> Void

  @State private var chosenParent: Bool?
  @State private var email = ""
  @State private var name = ""
  @State private var ageBand: String?
  @State private var errors: [String: String] = [:]
  @State private var sending = false

  private static let ageBands = ["under-6", "6-7", "8-9", "10-12", "13-15", "16-17"]

  private var parent: Bool { chosenParent ?? opensOnParent }

  var body: some View {
    NessieSheetScaffold(
      familyText(kind == .child ? "parents.child.title" : "parents.invite.title"),
      confirm: NessieSheetAction(
        familyText(sending ? "parents.invite.sending" : kind == .child ? "parents.child.send" : "parents.invite.send"),
        disabled: sending, isLoading: sending
      ) { Task { await send() } },
      onClose: { close(false) },
      content: {
        if kind == .grownUp {
          NessieSection(familyText("parents.invite.who")) {
            NessieChoiceRow(
              familyText("parents.invite.roles.parent.label"),
              detail: familyText("parents.invite.roles.parent.hint"), isSelected: parent
            ) { chosenParent = true }
            NessieChoiceRow(
              familyText("parents.invite.roles.grown-up.label"),
              detail: familyText("parents.invite.roles.grown-up.hint"), isSelected: !parent
            ) { chosenParent = false }
          }
        }
        Group {
          if kind == .child {
            NessieFormField(familyText("parents.child.name"), isRequired: true, error: errors["name"]) {
              NessieTextField("", text: $name, hasError: errors["name"] != nil)
            }
          }
          NessieFormField(
            familyText("parents.invite.email"), isRequired: true,
            help: kind == .child ? familyText("parents.child.emailHint") : nil, error: errors["email"]
          ) {
            NessieTextField("", text: $email, icon: .mail, hasError: errors["email"] != nil)
              .keyboardType(.emailAddress)
              .textContentType(.emailAddress)
              .autocorrectionDisabled()
              .textInputAutocapitalization(.never)
          }
          if kind == .grownUp {
            NessieFormField(familyText("parents.invite.nameOptional")) {
              NessieTextField("", text: $name)
            }
          } else {
            NessieFormField(
              familyText("shell.supervision.ageBand"), help: familyText("shell.supervision.ageBandHint")
            ) {
              NessieSelect(
                familyText("shell.supervision.ageBandNone"), selection: $ageBand,
                options: Self.ageBands.map { NessieOption($0, familyText("shell.supervision.ageBands." + $0)) })
            }
          }
        }
        .nessiePageMargin()
        Text(notice).nessieText(.footnote, .inkMuted).nessiePageMargin()
        if let failure = errors["form"] { FamilyRefusalLine(text: failure) }
      })
  }

  private var notice: String {
    if kind == .child {
      let who = name.trimmingCharacters(in: .whitespacesAndNewlines)
      return familyText("parents.child.notice", ["name": who.isEmpty ? familyText("parents.child.them") : who])
    }
    return familyText(seats < FamilySeats.included ? "parents.seat.included" : "parents.seat.paid")
  }

  @MainActor private func send() async {
    let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
    let who = name.trimmingCharacters(in: .whitespacesAndNewlines)
    var found: [String: String] = [:]
    if kind == .child, who.isEmpty { found["name"] = familyText("parents.child.nameRequired") }
    if address.isEmpty {
      found["email"] = familyText("parents.invite.emailRequired")
    } else if address.range(of: #"^[^@\s]+@[^@\s]+\.[^@\s]+$"#, options: .regularExpression) == nil {
      found["email"] = familyText("parents.invite.emailInvalid")
    }
    errors = found
    guard found.isEmpty else { return }
    var body: [String: Any] = ["email": address]
    if !who.isEmpty { body["name"] = who }
    if kind == .child {
      body["supervision"] = ["ageBand": ageBand.orNull]
    } else if parent {
      body["teamRole"] = "admin"
    }
    sending = true
    defer { sending = false }
    do {
      try await api.get(
        "/api/v1/identity/team/invitations?team=" + ClientsLink.segment(api.teamID), "POST", body)
      guard api.isActive else { return }
      close(true)
    } catch {
      guard api.isActive else { return }
      let said = (error as? ChatFailure)?.message ?? ""
      errors = ["form": said.isEmpty ? familyText("parents.error") : said]
    }
  }
}
