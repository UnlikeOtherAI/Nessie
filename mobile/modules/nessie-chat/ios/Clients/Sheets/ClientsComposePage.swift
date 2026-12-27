import SwiftUI

struct ClientsComposePage: View {
  let api: ChatAPI
  let route: ClientsRoute
  let action: ChatAction

  var body: some View {
    Group {
      switch route.part(1) {
      case "clients-contacts":
        AccountsLoad(load: loadImport, cancelLoading: { action("back", "") }) { data in
          if data["authority"] == .null {
            ThemedForm {
              Text(clientsComposeText("create.noCrm"))
              if data["canConfigure"].yes {
                Button(clientsComposeText("create.configure")) {
                  // The app page runs against the selected team; a team query is refused there.
                  action("navigate", ClientsLink.api("/admin/apps/deep-crm"))
                }
              } else {
                Text(clientsComposeText("create.askAdmin"))
              }
            }
            .toolbar { cancelButton }
          } else {
            ContactsImport(
              api: api, location: ContactsRoute(contactsPath), lists: data["lists"].items,
              authority: data["authority"]
            ) { path in
              if path == contactsPath {
                action("confirm", "")
              } else {
                action("navigate", path)
              }
            }
          }
        }
        .navigationTitle(route.defaultTitle)
      case "clients-list":
        ClientsComposeList(api: api, deleteID: route.query["delete"], action: action)
      case "clients-channel":
        AccountsLoad(load: { try await api.get("/api/v1/comms/endpoints") }, cancelLoading: { action("back", "") }) { data in
          AccountsAdd(
            api: api, mailboxes: data["availableMailboxes"].items.filter { $0["teamId"].text == api.teamID },
            navigate: { action("navigate", $0) }, cancel: { action("back", "") }
          )
        }
        .navigationTitle(route.defaultTitle)
      case "clients-intro":
        ClientsComposeIntro(action: action)
      default:
        ClientsUnavailableView()
      }
    }
    .id(api.generation + "|" + api.teamID + "|" + route.path)
  }

  private var cancelButton: some ToolbarContent {
    ToolbarItem(placement: .cancellationAction) {
      Button(L("Cancel")) { action("back", "") }
    }
  }

  private var contactsPath: String {
    contactsURL("/comms/customers", ["list": route.query["list"] ?? "", "view": "people"])
  }

  private func loadImport() async throws -> ChatValue {
    let authorities = try await api.get("/api/v1/comms/crm-authorities")
    let selected = authorities["authorities"].items.first { $0["teamId"].text == api.teamID }
    let team = authorities["teams"].items.first { $0.id == api.teamID }
    let lists = selected == nil ? .null : try await api.get("/api/v1/comms/contact-lists")["lists"]
    return .object([
      "authority": selected ?? .null, "canConfigure": team?["canConfigure"] ?? .null, "lists": lists,
    ])
  }
}

func clientsComposeText(_ key: String) -> String {
  LC(.compose, key)
}

func clientsComposeName(_ key: String, _ name: String) -> String {
  String(format: clientsComposeText(key), locale: chatLocale(), name)
}
