import NessieUI
import SwiftUI

struct DevFleetRows: View {
  let data: ChatValue
  @Binding var tab: DevFleetTab
  @Binding var job: String?
  @Binding var detail: String
  let user: ChatValue
  let canManage: Bool
  let confirm: (DevFleetCommand) -> Void

  private var isAdmin: Bool { canManage && user["role"].text == "admin" }

  var body: some View {
    if job != nil {
      jobContent
    } else {
      switch tab {
      case .overview, .machines: machines
      case .queue: queue
      case .jobs: jobs
      case .services: services
      case .projects: projects
      case .compatibility: compatibility
      }
    }
  }

  private func valid(_ id: String, _ prefix: String) -> Bool {
    id.count == 36 && id.hasPrefix(prefix) && id.dropFirst(4).allSatisfy { "0123456789abcdef".contains($0) }
  }

  @ViewBuilder private func empty(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty { NessieNotice(fleetTitle("empty")) }
  }

  @ViewBuilder private var machines: some View {
    if tab == .overview {
      NessieListRow(devText("build.phase.executing"), meta: String(data["running"].count)) { tab = .jobs }
      NessieListRow(fleetTitle("queue"), meta: String(data["queued"].count)) { tab = .queue }
      NessieListRow(fleetTitle("services"), meta: String(data["environments"].count)) { tab = .services }
    }
    empty(data["machines"].items)
    ForEach(data["machines"].items, id: \.id) { row in
      let online = fleetTitle(row["connected"].yes ? "online" : "offline")
      let used = Double(row["reserved"]["cpu_milli"].count) / 1_000
      let total = Double(row["managed_ceiling"]["cpu_milli"].count) / 1_000
      NessieListRow(row["name"].text, subtitle: devDetails(online, row["lifecycle"].text),
                    meta: "\(used) / \(total) CPU")
      if tab == .machines, isAdmin, valid(row.id, "mch_"), row["lifecycle"].text == "ready" {
        let drain = !row["local_control"]["draining"].yes && !row["flags"].items.contains(.string("draining"))
        let name = drain ? "drain" : "resume"
        NessieButton(fleetTitle(name)) {
          confirm(DevFleetCommand(name: name, id: row.id, path: "/machines/" + row.id,
                                  method: "PATCH", body: ["drain": drain]))
        }
      }
    }
  }

  @ViewBuilder private var queue: some View {
    empty(data["entries"].items)
    ForEach(data["entries"].items, id: \.self) { entry in summary(entry["job"]) }
  }

  @ViewBuilder private var jobs: some View {
    empty(data.items)
    ForEach(data.items, id: \.id) { item in summary(item) }
  }

  @ViewBuilder private var services: some View {
    empty(data.items)
    ForEach(data.items, id: \.id) { item in
      NessieListRow(item["machine_name"].text, subtitle: item.id, meta: item["state"].text)
      if canManage, valid(item.id, "env_"), ["ready", "starting"].contains(item["state"].text) {
        ForEach(["renew", "finish"], id: \.self) { action in
          NessieButton(fleetTitle(action)) {
            confirm(DevFleetCommand(name: action, id: item.id, path: "/environments/" + item.id + "/" + action))
          }
        }
      }
    }
  }

  @ViewBuilder private var projects: some View {
    empty(data.items)
    ForEach(data.items, id: \.id) { item in NessieListRow(item["name"].text, subtitle: item.id) }
  }

  @ViewBuilder private var compatibility: some View {
    empty(data["jobs"].items)
    ForEach(data["jobs"].items, id: \.self) { item in
      summary(item)
      ForEach(item["cells"].items, id: \.self) { cell in
        let reason = cell["blocker"]["message"].text
        if !reason.isEmpty {
          let machine = data["machines"].items.first { $0.id == cell["machine_id"].text }
          NessieListRow(machine?["name"].text ?? cell["machine_id"].text, subtitle: reason)
        }
      }
    }
  }

  private func status(_ row: ChatValue) -> String {
    let phase = devWord("build.phase", row["phase"].text)
    let outcome = row["outcome"]["type"].text
    if outcome.isEmpty { return phase }
    let group = ["succeeded", "failed", "timed_out"].contains(outcome) ? "build.stepState" : "native.fleet.outcome"
    let result = devWord(group, outcome)
    return row["phase"].text == "finished" ? result : devDetails(result, phase)
  }

  @ViewBuilder private func summary(_ row: ChatValue) -> some View {
    let id = row.id.isEmpty ? row["job_id"].text : row.id
    let title = row["recipe"].text.isEmpty ? id : row["recipe"].text
    let project = row["project_name"].text.isEmpty ? row["project"].text : row["project_name"].text
    let subtitle = devDetails(project, row["queue_reason"]["message"].text, row["outcome"]["step"].text)
    let phase = status(row)
    if job == nil, valid(id, "job_") {
      NessieListRow(title, subtitle: subtitle, meta: phase, accessory: .chevron) { job = id }
    } else { NessieListRow(title, subtitle: subtitle, meta: phase) }
  }

  @ViewBuilder private var jobContent: some View {
    switch detail {
    case "logs":
      empty(data["entries"].items)
      ForEach(Array(data["entries"].items.enumerated()), id: \.offset) { _, line in
        Text(verbatim: line["text"].text).font(.body.monospaced()).textSelection(.enabled)
      }
    case "artifacts":
      empty(data.items)
      ForEach(data.items, id: \.id) { item in
        NessieListRow(item["path"].text, meta: ByteCountFormatter.string(
          fromByteCount: Int64(item["size"].count), countStyle: .file))
      }
    default:
      summary(data)
      ForEach(["logs", "artifacts"], id: \.self) { name in
        NessieListRow(fleetTitle(name), accessory: .chevron) { detail = name }
      }
      ForEach(data["attempts"].items, id: \.id) { attempt in
        ForEach(attempt["steps"].items, id: \.self) { step in
          NessieListRow(step["name"].text, meta: devWord("build.stepState", step["state"].text))
        }
      }
      jobActions
    }
  }

  @ViewBuilder private var jobActions: some View {
    if canManage, data["phase"].text != "finished", data["outcome"] == .null, !data["cancel_requested"].yes {
      NessieButton(fleetTitle("cancel")) {
        confirm(DevFleetCommand(name: "cancel", id: data.id, path: "/jobs/" + data.id + "/cancel"))
      }
      if isAdmin, data["phase"].text == "queued" {
        NessieButton(fleetTitle("unpin")) {
          confirm(DevFleetCommand(name: "unpin", id: data.id, path: "/jobs/" + data.id + "/unpin", body: [:]))
        }
      }
    }
  }
}
