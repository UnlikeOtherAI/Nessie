import SwiftUI

struct ClientsComposeList: View {
  let api: ChatAPI
  let deleteID: String?
  let action: ChatAction

  @State private var name = ""
  @State private var busy = false
  @State private var failed = false
  @State private var nameTaken = false

  private let endpoint = "/api/v1/comms/contact-lists"
  private var trimmedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    AccountsLoad(load: { try await api.get(endpoint) }) { data in
      let lists = data["lists"].items
      ThemedForm {
        if let deleteID {
          if let list = lists.first(where: { $0.id == deleteID }) {
            Section {
              Text(clientsComposeText("lists.delete.body"))
              Button(clientsComposeText("lists.delete.confirm"), role: .destructive) {
                submit(deleteID: list.id)
              }
            } header: {
              Text(clientsComposeName("lists.delete.title", list["name"].text))
            }
          } else {
            Text(clientsComposeText("lists.delete.failed"))
          }
        } else {
          let clash = lists.contains { $0["name"].text.caseInsensitiveCompare(trimmedName) == .orderedSame }
          Section {
            TextField(clientsComposeText("lists.new.name"), text: $name)
              .onChange(of: name) { _, _ in
                failed = false
                nameTaken = false
              }
            if clash || nameTaken {
              Text(clientsComposeName("lists.new.taken", trimmedName)).foregroundStyle(.red)
            }
            Button(clientsComposeText("lists.new.submit")) { submit(deleteID: nil) }
              .disabled(trimmedName.isEmpty || trimmedName.utf16.count > 120 || clash || nameTaken)
          } footer: {
            Text(clientsComposeText("lists.new.lead"))
          }
        }
        if busy { ProgressView() }
        if failed {
          Text(clientsComposeText(deleteID == nil ? "lists.new.failed" : "lists.delete.failed"))
            .foregroundStyle(.red)
        }
      }
      .disabled(busy)
    }
    .navigationTitle(clientsComposeText(deleteID == nil ? "lists.new.title" : "lists.delete.action"))
    .toolbar {
      ToolbarItem(placement: .cancellationAction) {
        Button(clientsComposeText("lists.new.cancel")) { action("back", "") }.disabled(busy)
      }
    }
    .interactiveDismissDisabled(busy)
  }

  private func submit(deleteID: String?) {
    guard !busy else { return }
    busy = true
    failed = false
    let submittedName = trimmedName
    Task {
      defer { busy = false }
      do {
        if let deleteID {
          _ = try await api.get(endpoint + "/" + ClientsLink.segment(deleteID), "DELETE", ["delete": true])
          if api.isActive { action("confirm", "") }
        } else {
          let list = try await api.get(endpoint, "POST", ["name": submittedName])
          guard !list.id.isEmpty else { throw URLError(.cannotParseResponse) }
          if api.isActive {
            action("navigate", contactsURL("/comms/customers", ["list": list.id, "view": "people"]))
          }
        }
      } catch let error as ChatFailure where error.code == "CONTACT_LIST_NAME_TAKEN" {
        nameTaken = true
      } catch {
        failed = true
      }
    }
  }
}
