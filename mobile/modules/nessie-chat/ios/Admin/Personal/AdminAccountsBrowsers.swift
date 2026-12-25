import NessieUI
import SwiftUI

private let adminKelpiePath = "/api/v1/integrations/kelpie"
private let adminActiveJobs = ["queued", "accepted", "progress"]

/// The browsers tab: the person's own browsers, their recent activity, saved accounts and sign-ins.
struct AdminAccountsBrowsers: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @StateObject var runner = AdminPersonalRunner()
  @State var disconnecting: ChatValue?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("kelpie.browsers"))
      AdminPersonalHint(text: adminText("kelpie.nativeIntro"))
      NessieButtonRow {
        NessieButton(adminText("kelpie.openBrowser"), icon: .externalLink, variant: .primary) {
          session.openBrowser()
        }
      }
      .nessiePageMargin()
      AdminPersonalProblem(message: runner.error)
      AdminPersonalLoad(
        key: "kelpie-\(parent.version)-\(runner.version)", failure: adminText("kelpie.loadFailed"),
        load: {
          let devices = try await session.get(adminKelpiePath + "/devices")
          let jobs = try await session.get(adminKelpiePath + "/jobs")
          return .object(["devices": devices, "jobs": jobs])
        }
      ) { data in
        devices(data["devices"].items)
        activity(data["jobs"].items, devices: data["devices"].items)
      }
      AdminBrowserAccounts(session: session, parent: parent)
      AdminBrowserLogins(session: session)
    }
    .nessieConfirm(
      adminText("kelpie.disconnectNamed", ["name": disconnecting?["label"].text ?? ""]),
      isPresented: Binding(get: { disconnecting != nil }, set: { if !$0 { disconnecting = nil } }),
      message: adminText("kelpie.disconnectBody"), confirmTitle: adminText("kelpie.disconnect"),
      cancelTitle: adminText("kelpie.cancel"), destructive: true
    ) { revoke() }
  }

  @ViewBuilder private func devices(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      NessieEmptyState(adminText("kelpie.nativeEmpty"))
    }
    ForEach(rows, id: \.id) { device in
      NessieSection {
        NessieListRow(
          device["label"].text, subtitle: description(device),
          accessory: .pill(
            adminText("kelpie.status." + device["status"].text), tone: tone(device["status"].text)),
          subtitleLines: 3)
        deviceAction(device)
      }
    }
  }

  @ViewBuilder private func deviceAction(_ device: ChatValue) -> some View {
    let name = ["name": device["label"].text]
    if device["status"].text == "revoked" {
      NessieListRow(adminText("kelpie.allowNamed", name), leading: .icon(.plus), titleLines: 2) {
        control("/devices/" + adminSegment(device.id) + "/allow")
      }
    } else {
      NessieListRow(
        adminText("kelpie.disconnectNamed", name), leading: .icon(.close), destructive: true, titleLines: 2
      ) { disconnecting = device }
    }
  }

  private func description(_ device: ChatValue) -> String {
    let model: String
    if device["modelReady"].yes {
      model = adminText("kelpie.aiReady")
    } else if device["modelInstalled"].yes {
      model = adminText("kelpie.aiLoading")
    } else {
      model = adminText("kelpie.aiAbsent")
    }
    return adminText("kelpie.platform." + device["platform"].text) + " · " + model
  }

  private func tone(_ status: String) -> NessieTone {
    switch status {
    case "ready": return .success
    case "revoked": return .danger
    default: return .neutral
    }
  }

  @ViewBuilder private func activity(_ jobs: [ChatValue], devices: [ChatValue]) -> some View {
    NessieSectionHeader(adminText("kelpie.activity"))
    if jobs.isEmpty {
      NessieEmptyState(adminText("kelpie.noActivity"))
    } else {
      NessieSection {
        ForEach(jobs, id: \.id) { job in
          jobRow(job, devices: devices)
        }
      }
    }
  }

  @ViewBuilder private func jobRow(_ job: ChatValue, devices: [ChatValue]) -> some View {
    let active = adminActiveJobs.contains(job["state"].text)
    let name = adminText("kelpie.operation." + job["operation"].text)
    let device = devices.first { $0.id == job["deviceId"].text }
    NessieListRow(
      name, subtitle: device?["label"].text ?? adminText("kelpie.browser"),
      meta: active && job["cancelling"].yes
        ? adminText("kelpie.stopping")
        : adminText("kelpie.jobState." + job["state"].text))
    if active && !job["cancelling"].yes {
      NessieListRow(
        adminText("kelpie.stopNamed", ["name": name]), leading: .icon(.close), destructive: true
      ) { stop(job.id) }
    }
  }

  private func control(_ path: String) {
    runner.run(failure: adminText("kelpie.actionFailed")) {
      _ = try await session.post(adminKelpiePath + path)
    }
  }

  private func stop(_ id: String) {
    runner.run(failure: adminText("kelpie.actionFailed")) {
      _ = try await session.delete(adminKelpiePath + "/jobs/" + adminSegment(id))
    }
  }

  private func revoke() {
    guard let device = disconnecting else { return }
    disconnecting = nil
    control("/devices/" + adminSegment(device.id) + "/revoke")
  }
}

/// Saved browser accounts; with none, the platform browser and the person's home page instead.
struct AdminBrowserAccounts: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner

  var body: some View {
    AdminPersonalLoad(
      key: "browser-accounts-\(parent.version)",
      failure: adminText("settingsConnections.page.accountListError"),
      load: { try await session.get(adminAccountsPath + "?scope=me") }
    ) { data in
      list(data["accounts"].items.filter { $0["purpose"].text == "browsers" })
    }
  }

  @ViewBuilder private func list(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      AdminBrowserHome(session: session)
    } else {
      NessieSection {
        ForEach(rows, id: \.id) { AdminAccountRow(session: session, account: $0) }
      }
    }
  }
}

/// The services this person is signed in to inside Nessie's cloud browsers.
struct AdminBrowserLogins: View {
  let session: AdminSession

  var body: some View {
    AdminPersonalLoad(
      key: "browser-logins", failure: adminText("browserCloud.cloud.accountsLoadFailed"),
      load: { try await session.get("/api/v1/executors/browser-cloud/my-logins") }
    ) { data in
      list(data["logins"].items)
    }
  }

  @ViewBuilder private func list(_ rows: [ChatValue]) -> some View {
    if !rows.isEmpty {
      NessieSectionHeader(adminText("browserCloud.agent.lastState"))
      AdminPersonalHint(text: adminText("browserCloud.agent.loginsDescription"))
      NessieSection {
        ForEach(rows, id: \.id) { row in
          NessieListRow(
            row["serviceHint"].text,
            subtitle: row["session"].text == "team"
              ? adminText("browserCloud.agent.loginTeam")
              : adminText("browserCloud.agent.loginPersonal"),
            meta: adminPersonalDate(row["createdAt"].text).map {
              $0.formatted(.dateTime.year().month().day().locale(chatLocale()))
            })
        }
      }
    }
  }
}
