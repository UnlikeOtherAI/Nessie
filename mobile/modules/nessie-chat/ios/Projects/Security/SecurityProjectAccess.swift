import NessieUI
import OSLog
import SwiftUI

/// Why a security project is closed to somebody whose identity is not verified: that it exists, and nothing
/// it holds.
struct SecurityGate: View {
  let access: ChatValue
  let projectID: String
  let navigate: (String) -> Void

  var body: some View {
    let waiting = access["waiting"].items.first { $0.id == projectID }
    let name = waiting?["name"].text ?? deepText("title")
    let identity = access["identity"]
    if identity["state"].text == "checking" {
      NessieEmptyState(
        deepText("gate.checking.title"), message: deepText("gate.checking.text", ["project": name]),
        icon: .shieldAlert)
    } else {
      let added = waiting.map {
        deepText("gate.added", ["name": $0["addedBy"].text, "date": deepDate($0["addedAt"].text)])
      }
      NessieEmptyState(
        deepText("gate.title", ["project": name]),
        message: identity["state"].text == "refused"
          ? deepText("gate.refused", ["reason": deepText("steps.identity.refused." + identity["reason"].text)])
          : [deepText("gate.text"), added ?? "", deepText("gate.how")].filter { !$0.isEmpty }.joined(separator: " "),
        icon: .shieldAlert)
      NessieButton(deepText("title"), variant: .primary, fullWidth: true) { navigate("/dev/deeptest") }
        .nessiePageMargin()
    }
  }
}

/// Who may open the project: added by name, and removed while somebody else remains.
struct SecurityMembers: View {
  @ObservedObject var writer: ProjectWriter
  let path: String
  let members: [ChatValue]

  @State private var people: [ChatValue] = []
  @State private var chosen = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieNotice(deepText("new.people.note"), tone: .info).nessiePageMargin()
      NessieSection {
        ForEach(members, id: \.id) { member in
          let state = member["state"].text
          NessieRowLayout {
            NessieAvatar(name: member["name"].text, size: .sm)
          } content: {
            VStack(alignment: .leading, spacing: NessieSpace.s2) {
              Text(member["name"].text).nessieText(.body, .ink)
              NessiePill(deepText("access.people.state." + state), tone: deepPersonTone(state))
            }
          } trailing: {
            if members.count > 1 {
              NessieButton(projectsText("membersDialog.remove"), size: .compact) {
                Task { await remove(member.id) }
              }
              .disabled(writer.busy)
            }
          }
        }
      }
      let available = people.filter { person in !members.contains { $0.id == person.id } }
      if !available.isEmpty {
        NessieFormField(deepText("new.people.people")) {
          NessieSelect(
            deepText("new.people.search"), selection: $chosen,
            options: [NessieOption("", deepText("new.people.search"))]
              + available.map { NessieOption($0.id, $0["displayName"].text) })
        }
        .nessiePageMargin()
        NessieButton(projectsText("membersDialog.add"), variant: .primary, fullWidth: true, isLoading: writer.busy) {
          Task { await add() }
        }
        .disabled(chosen.isEmpty)
        .nessiePageMargin()
      }
    }
    .task {
      do {
        people = try await writer.api.get("/api/v1/identity/users").items
      } catch {
        ProjectWriter.log.notice("People were not read: \(error.localizedDescription, privacy: .public)")
        writer.toast = NessieToast(projectsText("common.forms.actionFailed"))
      }
    }
  }

  private func add() async {
    await writer.change("common.forms.actionFailed", refusal: { $0.localizedDescription }) {
      _ = try await writer.api.get(path + "/members", "POST", ["userId": chosen])
      chosen = ""
    }
  }

  private func remove(_ id: String) async {
    await writer.change("common.forms.actionFailed", refusal: { $0.localizedDescription }) {
      _ = try await writer.api.get(path + "/members/" + ClientsLink.segment(id), "DELETE")
    }
  }
}
