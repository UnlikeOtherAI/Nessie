import NessieUI
import SwiftUI

let devRoot = "/api/v1/executors/dev"

struct DevMenu: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var revision = 0

  var body: some View {
    List {
      Section {
        link("work.title", "/dev/work")
        link("machines.title", "/dev/machines")
        link("builderella.title", "/dev/builderella")
        link("dashboard.ci", "/dev/failing-ci")
        link("nav.deepTest", "/dev/deeptest")
        link("modelPreferences.title", "/dev/model-preferences")
      }
      DevRead(api: api, path: devRoot + "/work?view=open", loadingKey: "work.loading",
              errorKey: "work.loadError", revision: revision) { data in
        ForEach(["needs_you", "other"], id: \.self) { group in
          let rows = data["items"].items.filter { ($0["stage"].text == "needs_you") == (group == "needs_you") }
          if !rows.isEmpty {
            Section {
              ForEach(rows, id: \.self) { row in
                NessieListRow(row["title"].text, subtitle: DevWords.stageReason(row), accessory: .chevron) {
                  navigate(DevRoute.ticket(row["taskId"].text))
                }
              }
            } header: { Text(devText(group == "other" ? "nav.tickets" : "nav.needsYou")) }
          }
        }
      }
      DevCatalog(api: api, machine: nil, revision: revision, navigate: navigate)
    }
    .navigationTitle(devText("title"))
    .refreshable { revision += 1 }
  }

  private func link(_ key: String, _ path: String) -> some View {
    NessieListRow(devText(key), accessory: .chevron) { navigate(path) }
  }
}

struct DevMachineTabs: View {
  let machine: String?
  let current: String
  let navigate: (String) -> Void

  var body: some View {
    Picker(devText("machines.views"), selection: Binding(get: { current }, set: { next in
      if let machine { navigate(DevRoute.machine(machine, view: next)) } else { navigate("/dev/machines?view=" + next) }
    })) {
      if machine != nil {
        Text(devText("native.machine.sessions")).tag("sessions")
        Text(devText("availability.tab")).tag("availability")
      } else {
        Text(devText("machines.view.capacity")).tag("capacity")
        Text(devText("machines.columns.builds")).tag("builds")
      }
      Text(devText("machines.view.monitor")).tag("monitor")
    }.pickerStyle(.segmented)
  }
}

struct DevMonitor: View {
  let api: ChatAPI
  let machine: String?
  let navigate: (String) -> Void
  @State private var revision = 0

  var body: some View {
    let view = ChatPath.query(api.path, "view") ?? "monitor"
    List {
      DevMachineTabs(machine: machine, current: view, navigate: navigate)
      if view == "sessions" {
        if let machine { DevStart(api: api, machine: machine, navigate: navigate) }
        DevCatalog(api: api, machine: machine, revision: revision, navigate: navigate)
      } else {
        DevRead(api: api, path: devRoot + "/machines", loadingKey: "machines.loading",
                errorKey: "machines.loadError", revision: revision) { data in
          let rows = data["machines"].items.filter { machine == nil || $0.id == machine }
          if rows.isEmpty { NessieNotice(devText("monitor.notFound")) }
          ForEach(rows, id: \.id) { row in
            Section {
              NessieListRow(row["label"].text, subtitle: DevWords.load(row), accessory: .chevron) {
                navigate(DevRoute.machine(row.id, view: "sessions"))
              }
              DevRead(api: api, path: "/api/v1/executors/" + ClientsLink.segment(row.id) + "/monitor",
                      loadingKey: "machines.loading", errorKey: "monitor.unavailable",
                      revision: revision, every: { _ in .seconds(5) }, content: { result in
                readings(result["snapshot"])
              })
            }
          }
        }
      }
    }
    .navigationTitle(devText(view == "sessions" ? "native.machine.sessions" : "machines.view.monitor"))
    .refreshable { revision += 1 }
  }

  @ViewBuilder private func readings(_ data: ChatValue) -> some View {
    if data == .null { NessieNotice(devText("monitor.unavailable")) } else {
      NessieListRow(data["processor"].text, subtitle: DevWords.load(.object(["load": data])))
      if case .number(let gpu) = data["gpu"] { NessieListRow(devText("monitor.gpu"), meta: "\(Int(gpu))%") }
      if case .number(let disk) = data["diskUsedBytes"], case .number(let total) = data["diskTotalBytes"], total > 0 {
        NessieListRow(devText("monitor.disk"), meta: "\(Int(100 * disk / total))%")
      }
      ForEach(data["subscriptions"].items, id: \.self) { account in
        NessieListRow(devDetails(account["provider"].text, account["plan"].text), subtitle: account["account"].text)
        ForEach(account["windows"].items, id: \.self) { window in
          NessieListRow(window["kind"].text, subtitle: DevTime.dateTime(window["resetsAt"].text),
                        meta: "\(window["remainingPercent"].count)%")
        }
      }
      ForEach(data["processes"].items, id: \.self) { process in
        NessieListRow(process["name"].text, meta: "\(process["cpu"].count)%")
      }
    }
  }
}

struct DevFleets: View {
  let api: ChatAPI
  let open: (String) -> Void

  var body: some View {
    List {
      DevRead(api: api, path: devRoot + "/builderella", loadingKey: "machines.loading",
              errorKey: "machines.loadError") { data in
        if data.items.isEmpty { NessieNotice(devText("builderella.connect")) }
        ForEach(data.items, id: \.self) { fleet in
          NessieListRow(fleet["label"].text, subtitle: fleet["fleetId"].text, accessory: .chevron) {
            open(ClientsLink.api("/dev/builderella", ["fleet": fleet["fleetId"].text]))
          }
        }
      }
    }.navigationTitle(devText("builderella.title"))
  }
}

struct DevBuilds: View {
  let api: ChatAPI
  let id: String?
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var confirming = false
  @State private var busy = false
  @State private var result = ""

  var body: some View {
    let path = devRoot + "/builds" + (id.map { "/" + ClientsLink.segment($0) } ?? "")
    List {
      if id == nil { DevMachineTabs(machine: nil, current: "builds", navigate: navigate) }
      if !result.isEmpty { NessieNotice(devWord("build.result", result)) }
      DevRead(api: api, path: path, loadingKey: "machines.loading", errorKey: "machines.loadError",
              revision: revision, every: { _ in .seconds(5) }, content: { data in
        let status = data["status"].text
        if status != "live" { NessieNotice(devWord("build", status)) }
        if status == "live", data["jobs"].items.isEmpty { NessieNotice(devText("build.empty")) }
        ForEach(data["jobs"].items, id: \.id) { job in
          Section {
            let subtitle = devDetails(job["project"].text, devWord("build.phase", job["phase"].text))
            let sign = devWord("build.sign", job["sign"].text)
            if id == nil {
              NessieListRow(job["name"].text, subtitle: subtitle, meta: sign, accessory: .chevron) {
                navigate("/dev/builds/" + ClientsLink.segment(job.id))
              }
            } else if job.id == id {
              NessieListRow(job["name"].text, subtitle: subtitle, meta: sign)
              ForEach(Array(job["steps"].items.enumerated()), id: \.offset) { _, step in
                NessieListRow(step["name"].text, meta: devWord("build.stepState", step["status"].text))
              }
              if job["stop"] != .null { stop(job, path: path) }
            }
          }
        }
        ForEach(data["workers"].items, id: \.id) { worker in
          NessieListRow(worker["label"].text, subtitle: devWord("build.worker", worker["state"].text))
        }
      })
    }
    .navigationTitle(devText("machines.columns.builds"))
    .refreshable { revision += 1 }
  }

  @ViewBuilder private func stop(_ job: ChatValue, path: String) -> some View {
    let title = devText(job["subscription"].yes ? "build.detach" : "build.stop")
    if confirming {
      NessieNotice(devText(job["subscription"].yes ? "build.shared" :
                            job["phase"].text == "queued" ? "build.queueLoss" : "build.loss"))
      NessieButton(devText("build.keep")) { confirming = false }
      NessieButton(title, destructive: true) {
        guard !busy, var proof = job["stop"].devJSON as? [String: Any] else { return }
        busy = true
        proof["confirmed"] = true
        Task {
          defer { busy = false; confirming = false; revision += 1 }
          do {
            result = try await api.get(path + "/stop", "POST", proof)["result"].text
          } catch { result = "unconfirmed" }
        }
      }.disabled(busy)
    } else {
      NessieButton(title, destructive: true) { confirming = true }
    }
  }
}
