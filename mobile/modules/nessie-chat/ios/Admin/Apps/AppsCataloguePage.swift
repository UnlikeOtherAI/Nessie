import NessieUI
import SwiftUI

/// `/admin/apps`: the apps Nessie verifies, and the public store with its search, filters and shelves.
struct AppsCataloguePage: View {
  let session: AdminSession
  @State private var tier = ""
  @State private var search = ""
  @State private var query = ""
  @State private var turn = 0
  @State private var adding = false

  private var current: String {
    tier.isEmpty ? (session.query["tier"] == "all" ? "all" : "integrations") : tier
  }

  var body: some View {
    AdminScreen(title: adminText("apps.catalogue.title"), path: session.route.path, onRefresh: refresh) {
      NessieTabStrip(
        selection: Binding(get: { current }, set: { tier = $0 }),
        tabs: [
          NessieTab("integrations", adminText("apps.page.integrations")),
          NessieTab("all", adminText("apps.page.allApps")),
        ])
      NessieSearchField(text: $search, placeholder: adminText("apps.catalogue.searchPlaceholder"))
        .nessiePageMargin()
      if current == "integrations" {
        AppsVerifiedList(session: session, query: query) { tier = "all" }
          .id(turn)
      } else {
        AppsStoreList(session: session, query: query, search: $search) { adding = true }
          .id(turn)
      }
    }
    .task(id: search) {
      let typed = search.trimmingCharacters(in: .whitespacesAndNewlines)
      if typed.count >= 2 {
        try? await Task.sleep(nanoseconds: 150_000_000)
        if !Task.isCancelled { query = typed }
      } else {
        query = ""
      }
    }
    .nessieSheet(adminText("apps.custom.addApp"), isPresented: $adding, size: .large) {
      AppsCustomForm(session: session) { adding = false }
    }
  }

  private func refresh() async {
    await MainActor.run { turn += 1 }
  }
}

/// Adds an app by the address its publisher gave, then opens it on Connect.
struct AppsCustomForm: View {
  let session: AdminSession
  let onClose: () -> Void
  @State private var address = ""
  @State private var name = ""
  @State private var missing = false
  @StateObject private var write = AppsWrite()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppsProse(text: adminText("apps.custom.description"))
      NessieFormField(
        adminText("apps.custom.address"), isRequired: true,
        error: missing ? adminText("apps.custom.enterAddress") : write.failure
      ) {
        NessieTextField(adminText("apps.custom.addressPlaceholder"), text: $address)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .onChange(of: address) {
            missing = false
            write.failure = nil
          }
      }
      .nessiePageMargin()
      NessieFormField("\(adminText("apps.custom.name")) (\(adminText("apps.custom.optional")))") {
        NessieTextField(adminText("apps.custom.namePlaceholder"), text: $name)
      }
      .nessiePageMargin()
      AppsAction(
        title: write.busy ? adminText("apps.custom.adding") : adminText("apps.custom.addApp"),
        variant: .primary, loading: write.busy, action: add)
      AppsAction(title: adminText("apps.connect.cancel"), action: onClose)
    }
  }

  private func add() {
    let url = address.trimmingCharacters(in: .whitespacesAndNewlines)
    missing = url.isEmpty
    guard !url.isEmpty else { return }
    var body: [String: Any] = ["url": url]
    let label = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if !label.isEmpty { body["name"] = label }
    write.run(session, fallback: adminText("apps.custom.addError")) {
      let added: ChatValue
      do {
        added = try await session.post("/api/v1/integrations/apps/custom", body)
      } catch let failure as ChatFailure
        where failure.code == "SERVER_INVALID" || !failure.details["fieldErrors"]["url"].appsStrings.isEmpty {
        write.failure = adminText("apps.custom.invalidAddress")
        return
      }
      let id = added["app"]["slug"].appsText ?? added["appId"].appsText ?? added["app"].id
      onClose()
      session.open("/admin/apps/\(adminSegment(id))?connect=true")
    }
  }
}
