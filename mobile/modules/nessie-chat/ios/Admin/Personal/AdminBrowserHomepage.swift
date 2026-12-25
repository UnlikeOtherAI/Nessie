import NessieUI
import SwiftUI

private let adminHomepageKey = "browser.homepage"

private func adminHomepageAddress(_ raw: String) -> String? {
  let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  guard let parts = URLComponents(string: trimmed), let scheme = parts.scheme?.lowercased(),
    scheme == "http" || scheme == "https", parts.host?.isEmpty == false,
    parts.user == nil, parts.password == nil
  else { return nil }
  return trimmed
}

/// The platform's cloud browser, and where a browser of the person's own account opens first.
struct AdminBrowserHome: View {
  let session: AdminSession

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminCloudPlatform(session: session)
      AdminBrowserHomepage(session: session)
    }
  }
}

struct AdminCloudPlatform: View {
  let session: AdminSession

  var body: some View {
    AdminPersonalLoad(
      key: "cloud-availability", failure: adminText("browserCloud.cloud.accountsLoadFailed"),
      load: { try await session.get("/api/v1/executors/browser-cloud/availability") }
    ) { data in
      NessieSection {
        NessieListRow(
          adminText("browserCloud.platform.title"), subtitle: detail(data), leading: .icon(.info),
          titleLines: 2, subtitleLines: 8)
      }
    }
  }

  private func detail(_ data: ChatValue) -> String {
    let reason = data["reason"].text.isEmpty ? "billing_unavailable" : data["reason"].text
    var lines = [
      data["available"].yes
        ? adminText("browserCloud.platform.available")
        : adminText("browserCloud.availability." + reason),
      adminText("browserCloud.platform.memberHelp")
    ]
    if let price = Decimal(string: data["tariff"]["pricePerMinute"].text) {
      let amount = price.formatted(
        .currency(code: "USD").precision(.fractionLength(4...6)).locale(chatLocale()))
      lines.append(
        adminText("browserCloud.platform.price", ["price": amount]) + " "
          + adminText("browserCloud.platform.perMinute"))
    }
    return lines.joined(separator: "\n")
  }
}

struct AdminBrowserHomepage: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      AdminPersonalLoad(
        key: "homepage-\(runner.version)", failure: adminText("browserCloud.cloud.accountsLoadFailed"),
        load: {
          try await session.get(
            adminScopedSettingsPath([adminHomepageKey], teamID: session.viewer.teamID))
        }
      ) { data in
        AdminHomepageField(
          session: session, setting: adminSetting(data, adminHomepageKey), runner: runner)
      }
      AdminPersonalProblem(message: runner.error)
    }
  }
}

struct AdminHomepageField: View {
  let session: AdminSession
  let setting: ChatValue
  @ObservedObject var runner: AdminPersonalRunner
  @State var draft = ""
  @State var invalid = false

  private var own: String {
    setting["setAtScope"].text == "user" ? setting["value"].text : ""
  }

  var body: some View {
    Group {
      if setting["canEdit"] == .flag(false) {
        NessieSection {
          NessieValueRow(
            adminText("browserCloud.homepage.label"), value: setting["value"].text)
        }
      } else {
        editor
      }
    }
    .onChange(of: own, initial: true) { draft = own }
  }

  private var editor: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(
        adminText("browserCloud.homepage.label"), help: adminText("browserCloud.homepage.help"),
        error: invalid ? adminText("browserCloud.homepage.invalidAddress") : nil
      ) {
        NessieTextField(placeholder, text: $draft, icon: .link, hasError: invalid)
      }
      NessieButtonRow {
        NessieButton(adminText("common.save"), variant: .primary, isLoading: runner.isBusy) { save() }
        if !own.isEmpty {
          NessieButton(adminText("browserCloud.homepage.clear")) { write(nil) }
        }
      }
    }
    .nessiePageMargin()
  }

  private var placeholder: String {
    let inherited = own.isEmpty ? setting["value"].text : ""
    return inherited.isEmpty ? adminText("browserCloud.homepage.placeholderUrl") : inherited
  }

  private func save() {
    invalid = false
    if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      write(nil)
      return
    }
    guard let address = adminHomepageAddress(draft) else {
      invalid = true
      return
    }
    write(address)
  }

  private func write(_ value: String?) {
    invalid = false
    runner.run(failure: adminText("browserCloud.homepage.saveFailed")) {
      _ = try await session.put(
        "/api/v1/workflows/settings/scoped/" + adminSegment(adminHomepageKey),
        ["scope": "user", "locked": setting["lockedHere"].yes, "value": adminPersonalValue(value)])
    }
  }
}
