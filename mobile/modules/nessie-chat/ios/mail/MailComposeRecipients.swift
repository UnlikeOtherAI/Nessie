import NessieUI
import SwiftUI

/// People an email can go to: the conversation's own, the team, and the contacts it keeps.
@MainActor
final class MailContacts: ObservableObject {
  @Published private(set) var found: [MailContactSuggestion] = []
  private var team: [MailContactSuggestion] = []
  private let api: ChatAPI

  init(api: ChatAPI) { self.api = api }

  func loadTeam() async {
    guard team.isEmpty, let users = try? await api.get("/api/v1/identity/users") else { return }
    team = users.items.compactMap {
      MailContactSuggestion(address: $0["email"].text.lowercased(), name: $0["displayName"].text)
    }
  }

  func search(_ text: String, among correspondents: [MailContactSuggestion], used: [String]) async {
    let query = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !query.isEmpty else {
      found = []
      return
    }
    show(correspondents + team, query, used)
    guard query.count >= 2, !api.teamID.isEmpty else { return }
    try? await Task.sleep(for: .milliseconds(200))
    let path = MailEndpoint.query("/api/v1/comms/contacts/search", [
      URLQueryItem(name: "teamId", value: api.teamID), URLQueryItem(name: "q", value: String(query.prefix(200)))
    ])
    guard !Task.isCancelled, let answer = try? await api.get(path), !Task.isCancelled else { return }
    let contacts = answer["contacts"].items.compactMap {
      MailContactSuggestion(address: $0["email"].text.lowercased(), name: $0["label"].text)
    }
    show(correspondents + team + contacts, query, used)
  }

  private func show(_ people: [MailContactSuggestion], _ query: String, _ used: [String]) {
    var seen = Set(used.map { $0.lowercased() })
    found = Array(people.filter { person in
      (person.email.contains(query) || person.name.lowercased().contains(query)) && seen.insert(person.email).inserted
    }.prefix(6))
  }
}

/// One line of the heading: its recipients, each removable, and the address being typed.
/// The design system has no field for several addresses, so this stands its chips in an inline field.
struct MailRecipientsField: View {
  let label: String
  @Binding var value: MailComposeContent.Recipients
  let correspondents: [MailContactSuggestion]
  let used: [String]
  @ObservedObject var contacts: MailContacts
  @FocusState private var focused: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      NessieInlineField(label) {
        VStack(alignment: .leading, spacing: NessieSpace.s6) {
          if !value.chips.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
              HStack(spacing: NessieSpace.s6) {
                ForEach(value.chips, id: \.self) { address in
                  NessieChip(
                    address, icon: MailAddressParser.isValidEmail(address) ? nil : .circleAlert,
                    onRemove: { value.chips.removeAll { $0 == address } })
                  .accessibilityElement(children: .ignore)
                  .accessibilityLabel(mailText("compose.removeRecipient", address))
                  .accessibilityAddTraits(.isButton)
                  .accessibilityAction { value.chips.removeAll { $0 == address } }
                }
              }
            }
          }
          TextField(L("Add recipient"), text: $value.typing)
            .focused($focused)
            .nessieText(.body, .ink)
            .keyboardType(.emailAddress)
            .textContentType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.next)
            .accessibilityLabel(label)
            .onSubmit {
              value.commit()
              focused = true
            }
        }
      }
      if focused, !contacts.found.isEmpty {
        NessieChipStrip {
          ForEach(contacts.found) { person in
            NessieChip(person.name.isEmpty ? person.email : person.name + " · " + person.email) {
              value.typing = ""
              value.chips.append(person.email)
            }
          }
        }
        .padding(.vertical, NessieSpace.s8)
      }
    }
    .onChange(of: value.typing) { _, typed in
      let ended = typed.contains { ",;\n".contains($0) } || typed.hasSuffix(" ") && typed.contains("@")
      if ended { value.commit() }
    }
    .onChange(of: focused) { _, now in if !now, !value.typing.isEmpty { value.commit() } }
    .task(id: focused ? value.typing : "") {
      guard focused else { return }
      await contacts.search(value.typing, among: correspondents, used: used)
    }
  }
}
