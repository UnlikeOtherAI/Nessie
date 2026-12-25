import NessieUI
import SwiftUI

struct DevT3Drawer: View {
  let api: ChatAPI
  let detail: ChatValue
  let path: String
  let machine: String
  let thread: String
  let kind: String
  let navigate: (String) -> Void
  @State private var inspection: String?
  @State private var loading = false

  var body: some View {
    if kind != "group" {
      let item = detail["session"]
      let environment = detail["environmentId"].text
      VStack(alignment: .leading) {
        if kind == "terminal" {
          Text(devText("t3Session.drawers.computerSession", ["machine": detail["machineLabel"].text, "id": thread]))
            .textSelection(.enabled)
          NessieButton(devText("t3Session.drawers.openComputer")) {
            navigate(DevRoute.machine(machine, view: "sessions"))
          }
        } else {
          let diff = kind == "branches"
          let workspace = detail["thread"]["worktreePath"].text
          if diff {
            Text(item["branch"].text.isEmpty ? devText("t3Session.drawers.defaultBranch") : item["branch"].text)
            if item["pullRequestCount"].count >= 1 {
              Text(devCount("t3Session.drawers.prCount", item["pullRequestCount"].count))
            }
          } else { Text(workspace.isEmpty ? item["projectTitle"].text : workspace) }
          if detail["bridgeReady"].yes && (diff || !workspace.isEmpty) {
            NessieButton(devText(diff ? "t3Session.drawers.loadDiff" : "t3Session.drawers.listFiles")) {
              Task { await inspect(diff) }
            }.disabled(loading)
          }
          if let inspection {
            ScrollView { Text(inspection).font(.caption.monospaced()).textSelection(.enabled) }.frame(maxHeight: 180)
          }
        }
        if let url = DevT3SessionsModel.threadURL(environmentID: environment, threadID: thread) {
          Link(devText("ticket.openInT3"), destination: url)
        }
      }
    }
  }

  private func inspect(_ diff: Bool) async {
    loading = true
    defer { loading = false }
    do {
      let data = try await api.get(path + "/inspect", "POST", ["kind": diff ? "diff" : "workspace"])["result"]
      if diff {
        let text = data.text.isEmpty ? data["diff"].text : data.text
        inspection = text.isEmpty ? devText("t3Session.drawers.emptyDiff") : text
      } else {
        let files = data["entries"].items.prefix(120).map {
          $0["path"].text.isEmpty ? $0["name"].text : $0["path"].text
        }
        inspection = files.isEmpty ? devText("t3Session.drawers.noFiles") : files.joined(separator: "\n")
      }
    } catch { inspection = devText("t3Session.drawers.loadFailed") }
  }
}
