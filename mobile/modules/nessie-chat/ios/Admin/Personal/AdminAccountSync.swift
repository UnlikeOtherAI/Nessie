import NessieUI
import SwiftUI

/// How often a connected mailbox is checked; a typed interval saves once the person stops typing.
struct AdminAccountSync: View {
  let session: AdminSession
  let accountID: String

  private var path: String { adminAccountsPath + "/" + adminSegment(accountID) + "/mail-sync" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: adminText("settingsConnections.mailSync.description"))
      AdminPersonalLoad(
        key: "mail-sync", failure: adminText("settingsConnections.accountPage.loadError"),
        load: { try await session.get(path) }
      ) { data in
        if data["canManage"].yes {
          AdminAccountInterval(session: session, path: path, settings: data)
        } else {
          let stored = data["pollIntervalMinutes"] == .null ? 10 : data["pollIntervalMinutes"].count
          AdminPersonalHint(
            text: adminText("settingsConnections.mailSync.everyMinutes", ["minutes": String(stored)]))
        }
      }
    }
  }
}

struct AdminAccountInterval: View {
  let session: AdminSession
  let path: String
  let settings: ChatValue
  @StateObject var runner = AdminPersonalRunner()
  @State var value = ""
  @State var stored: Int?
  @State var loaded = false

  private var trimmed: String { value.trimmingCharacters(in: .whitespaces) }

  private var valid: Bool {
    if trimmed.isEmpty { return true }
    guard let minutes = Int(trimmed) else { return false }
    return (1...1440).contains(minutes)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(
        adminText("settingsConnections.mailSync.interval"),
        help: adminText("settingsConnections.mailSync.defaultHint"),
        error: valid ? nil : adminText("settingsConnections.mailSync.defaultHint")
      ) {
        NessieTextField("10", text: $value, hasError: !valid)
      }
      .nessiePageMargin()
      AdminPersonalProblem(message: runner.error)
    }
    .onAppear {
      guard !loaded else { return }
      loaded = true
      stored = settings["pollIntervalMinutes"] == .null ? nil : settings["pollIntervalMinutes"].count
      value = stored.map(String.init) ?? ""
    }
    .task(id: value) {
      do { try await Task.sleep(for: .seconds(1.5)) } catch { return }
      save()
    }
  }

  private func save() {
    guard loaded, valid else { return }
    let next = Int(trimmed)
    guard next != stored else { return }
    runner.run(failure: adminText("settingsConnections.mailSync.saveError"), reload: false) {
      let body: [String: Any] = ["pollIntervalMinutes": next.map { $0 as Any } ?? NSNull()]
      _ = try await session.put(path, body)
      stored = next
    }
  }
}
