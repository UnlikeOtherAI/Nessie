import NessieUI
import SwiftUI

/// Who is in the family so far and the two ways to add somebody. The people, the forms and the
/// invitations are the Parents screens' own.
struct FamilySetupPeople: View {
  let api: ChatAPI

  @StateObject private var store: FamilyParentsStore
  @State private var invite: FamilyInviteKind?
  @State private var revision = 0

  init(api: ChatAPI) {
    self.api = api
    _store = StateObject(wrappedValue: FamilyParentsStore(api: api, invitations: true))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieLoadState(store.roster, skeleton: .list, retry: { revision += 1 }, content: { roster in
        NessieSection(familyHouseText("setup.people.slotTitle")) {
          ForEach(roster.members) { member in
            FamilyColourMarked([member.colour]) {
              NessieListRow(
                member.isSelf ? familyHouseText("parents.people.you", ["name": member.name]) : member.name,
                subtitle: familyHouseText("setup.people.roles." + member.role.key),
                leading: .avatar(store.avatar(member)))
            }
          }
          ForEach(roster.invitations) { invitation in
            // No colour yet; the room for one keeps the names in line.
            FamilyColourMarked([]) {
              NessieListRow(
                invitation.name.isEmpty ? familyHouseText("parents.people.someone") : invitation.name,
                subtitle: familyHouseText("parents.people.invitedAs." + invitation.role.key))
            }
          }
        }
      })
      NessieButtonRow {
        NessieButton(familyHouseText("parents.people.inviteGrownUp"), icon: .plus) { invite = .grownUp }
        NessieButton(familyHouseText("parents.people.addChild"), variant: .secondary) { invite = .child }
      }
      .nessiePageMargin()
      Text(familyHouseText("setup.people.supervision")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
    .task(id: revision) { await store.load(force: revision > 0) }
    .modifier(FamilyInviteSheet(
      api: api, kind: $invite,
      grownUps: (store.loaded?.grownUps ?? 0) + (store.loaded?.invitedGrownUps ?? 0),
      initialParent: true
    ) {
      revision += 1
    })
  }
}
