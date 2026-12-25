import NessieUI
import SwiftUI

/// Who a new or an existing group chat can be given (`admin/src/family/chat/new-chat.ts`).
enum FamilyChatChoices {
  /// Everyone else in the family who still is.
  static func people(_ users: [ChatValue], viewer: String) -> [ChatValue] {
    users.filter { $0.id != viewer && $0["deactivatedAt"].text.isEmpty }
  }

  /// The helpers this person may already address: every helper for a parent, and for everybody
  /// their own Nessie and the helpers opened to the family. The app's own work agents are not
  /// family helpers.
  static func helpers(_ agents: [ChatValue], parent: Bool) -> [ChatValue] {
    agents.filter { agent in
      let addressable = agent["dmAddressable"].yes || agent["memberConversations"].yes
        || (parent && !agent["systemManaged"].yes)
      return addressable && (agent["agentKind"].text == "personal_assistant" || !agent["systemManaged"].yes)
    }
  }

  static func name(helper: ChatValue) -> String {
    helper["agentKind"].text == "personal_assistant" ? familyText("chat.nessie") : helper["name"].text
  }

  static func name(person: ChatValue) -> String {
    person["displayName"].text.isEmpty ? person["email"].text : person["displayName"].text
  }
}

/// The people and the helpers to choose from, any number of each.
struct FamilyChoiceList: View {
  let people: [ChatValue]
  let helpers: [ChatValue]
  @Binding var chosenPeople: Set<String>
  @Binding var chosenHelpers: Set<String>

  var body: some View {
    if !people.isEmpty {
      NessieSection(familyText("chat.new.who")) {
        ForEach(people, id: \.id) { person in
          row(FamilyChatChoices.name(person: person), id: person.id, in: $chosenPeople)
        }
      }
    }
    if !helpers.isEmpty {
      NessieSection(familyText("chat.new.helpers")) {
        ForEach(helpers, id: \.id) { helper in
          row(FamilyChatChoices.name(helper: helper), id: helper.id, in: $chosenHelpers)
        }
      }
    }
  }

  private func row(_ title: String, id: String, in chosen: Binding<Set<String>>) -> some View {
    NessieChoiceRow(title, kind: .multiple, isSelected: chosen.wrappedValue.contains(id)) {
      if chosen.wrappedValue.remove(id) == nil { chosen.wrappedValue.insert(id) }
    }
  }
}
