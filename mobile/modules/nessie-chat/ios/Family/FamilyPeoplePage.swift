import NessieUI
import SwiftUI

/// `/family/parents/people` — everyone in the family, and the invitations waiting.
struct FamilyPeoplePage: View {
  let screen: FamilyScreen
  @Environment(\.horizontalSizeClass) private var sizeClass
  @StateObject private var store: FamilyParentsStore
  @State private var invite: FamilyInviteKind?
  @State private var removing: FamilyMember?
  @State private var problem: String?
  @State private var busy = false
  @State private var revision = 0

  init(screen: FamilyScreen) {
    self.screen = screen
    _store = StateObject(wrappedValue: FamilyParentsStore(api: screen.api, invitations: true))
  }

  private var api: ChatAPI { screen.api }

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    familyHouseText("parents.people." + key, values)
  }

  var body: some View {
    NessieScreen(
      surface: .grouped, width: sizeClass == .regular ? .full : .readable, onRefresh: { await store.load(force: true) },
      content: {
      NessieNotice(word("subtitle")).nessiePageMargin()
      NessieButtonRow {
        NessieButton(word("inviteGrownUp"), icon: .plus) { invite = .grownUp }
        NessieButton(word("addChild"), variant: .secondary) { invite = .child }
      }
      .nessiePageMargin()
      if let problem { FamilyRefusalLine(text: problem) }
      NessieLoadState(store.roster, skeleton: .list, retry: { revision += 1 }, content: { roster in
        FamilyColumns {
          group(.parent, roster)
          group(.grownUp, roster)
        } right: {
          group(.child, roster)
          if roster.provider { waiting(roster) }
        }
        Text(seatSummary(roster)).nessieText(.footnote, .inkMuted).nessiePageMargin()
      })
    })
    .navigationTitle(word("title"))
    .modifier(FamilyInviteSheet(
      api: api, kind: $invite,
      grownUps: (store.loaded?.grownUps ?? 0) + (store.loaded?.invitedGrownUps ?? 0)
    ) {
      revision += 1
    })
    .nessieConfirm(
      word("removeTitle", ["name": removing?.name ?? ""]),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      message: word("removeBody", ["name": removing?.name ?? ""]),
      confirmTitle: word("removeConfirm"), cancelTitle: familyHouseText("parents.invite.cancel"),
      destructive: true
    ) {
      if let member = removing { Task { await remove(member) } }
    }
    .task(id: revision) { await store.load(force: revision > 0) }
  }

  private func group(_ role: FamilyMemberRole, _ roster: FamilyRoster) -> some View {
    let members = roster.members.filter { $0.role == role }
    return NessieSection(word("groups." + role.key)) {
      if members.isEmpty { NessieListRow(word("none." + role.key)) }
      ForEach(members) { row($0, roster) }
    }
  }

  private func row(_ member: FamilyMember, _ roster: FamilyRoster) -> some View {
    let adults = roster.members.filter { $0.role != .child }
    let paid = member.role != .child
      && (adults.firstIndex(of: member) ?? 0) >= familyIncludedGrownUps
    let line = member.role == .child ? member.ageLine : member.email
    return HStack(spacing: NessieSpace.s4) {
      FamilyColourMarked([member.colour]) {
        NessieListRow(
          member.isSelf ? word("you", ["name": member.name]) : member.name,
          subtitle: line.isEmpty ? nil : line, meta: paid ? word("paidSeat") : nil,
          leading: .avatar(store.avatar(member)))
      }
      if !member.isSelf {
        NessieMoreButton(items: [
          NessieMenuItem(word("remove"), icon: .trash, destructive: true) { removing = member }
        ])
        .padding(.trailing, NessieSpace.s8)
      }
    }
  }

  private func waiting(_ roster: FamilyRoster) -> some View {
    NessieSection(word("waiting")) {
      if roster.invitations.isEmpty { NessieListRow(word("noneWaiting")) }
      ForEach(roster.invitations) { invitation in
        let sent = invitation.sent.map {
          word("sent", ["date": $0.formatted(
            Date.FormatStyle(date: .abbreviated, time: .omitted, locale: chatLocale()))])
        }
        HStack(spacing: NessieSpace.s4) {
          NessieListRow(
            invitation.name.isEmpty ? word("someone") : invitation.name,
            subtitle: familyDetails(word("invitedAs." + invitation.role.key), sent))
          NessieMoreButton(items: [
            NessieMenuItem(word("resend"), icon: .send) {
              Task { await act("resend", invitation, "resendFailed") }
            },
            NessieMenuItem(word("revoke"), icon: .trash, destructive: true) {
              Task { await act("revoke", invitation, "revokeFailed") }
            }
          ])
          .padding(.trailing, NessieSpace.s8)
        }
      }
    }
  }

  private func seatSummary(_ roster: FamilyRoster) -> String {
    let extra = max(0, roster.grownUps - familyIncludedGrownUps)
    let later = max(0, roster.grownUps + roster.invitedGrownUps - familyIncludedGrownUps) - extra
    var sentences = [word("plan")]
    if extra > 0 { sentences.append(familyHouseCount("parents.people.extra", extra)) }
    if later > 0 { sentences.append(familyHouseCount("parents.people.extraLater", later)) }
    return sentences.joined(separator: " ")
  }

  @MainActor private func remove(_ member: FamilyMember) async {
    removing = nil
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      if !member.subject.isEmpty {
        try await api.get(
          "/api/v1/identity/team/members/" + ClientsLink.segment(member.subject)
            + "?team=" + ClientsLink.segment(api.teamID), "DELETE")
      } else if !member.userID.isEmpty {
        // An install with no sign-in provider takes somebody out by switching them off.
        try await api.get(
          "/api/v1/identity/users/" + ClientsLink.segment(member.userID) + "/deactivate", "POST", [:])
      }
    } catch {
      guard api.isActive else { return }
      problem = familyRefusalText(error, word("removeFailed", ["name": member.name]))
    }
    guard api.isActive else { return }
    revision += 1
  }

  @MainActor private func act(_ action: String, _ invitation: FamilyInvitation, _ failure: String) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      try await api.get(
        "/api/v1/identity/team/invitations/" + ClientsLink.segment(invitation.id) + "/" + action
          + "?team=" + ClientsLink.segment(api.teamID), "POST", [:])
    } catch {
      guard api.isActive else { return }
      problem = familyRefusalText(error, word(failure))
    }
    guard api.isActive else { return }
    revision += 1
  }
}
