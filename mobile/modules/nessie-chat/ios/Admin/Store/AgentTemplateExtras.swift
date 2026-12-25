import NessieUI
import SwiftUI

private struct TemplateExtraSetting: Identifiable {
  let id: String
  let value: ChatValue
}

private func templateShown(_ value: ChatValue) -> String {
  switch value {
  case .string(let text): return text
  case .flag(let flag): return String(flag)
  case .number(let number):
    return number.rounded() == number ? String(value.count) : String(number)
  case .null: return ""
  case .object, .array:
    let data = try? JSONSerialization.data(withJSONObject: value.foundation, options: [.sortedKeys])
    return data.map { String(bytes: $0, encoding: .utf8) ?? "" } ?? ""
  }
}

/// What a template's agent comes with and this form does not edit. Each part opens on request.
struct AgentTemplateExtras: View {
  let session: AdminSession
  let detail: ChatValue
  let agent: ChatValue
  @State private var open: Set<String> = []

  private var portraits: [ChatValue] {
    detail["portraits"].items.filter { $0["agentId"].text == agent.id }
  }

  private var settings: [TemplateExtraSetting] {
    var rows: [TemplateExtraSetting] = []
    if agent["thinking"] != .null { rows.append(TemplateExtraSetting(id: "thinking", value: agent["thinking"])) }
    if case .object(let fields) = agent["settings"] {
      rows += fields.keys.sorted().map { TemplateExtraSetting(id: $0, value: fields[$0] ?? .null) }
    }
    return rows
  }

  private var hasTools: Bool {
    agent["tools"] != .null || !agent["apps"].items.isEmpty || !agent["needs"].items.isEmpty
  }

  private var any: Bool {
    !portraits.isEmpty || !settings.isEmpty || hasTools || agent["skillPolicy"] != .null
      || !agent["documents"].items.isEmpty || !agent["checklists"].items.isEmpty
  }

  var body: some View {
    if any {
      NessieNotice(
        adminText("agentStore.templates.extras.help"), title: adminText("agentStore.templates.extras.title"),
        tone: .neutral) {}
      .nessiePageMargin()
      pictures
      StoreBlock {
        settingRows
        toolRows
        skillRows
        documentRows
        checklistRows
      }
    }
  }

  private func opened(_ id: String) -> Binding<Bool> {
    Binding(
      get: { open.contains(id) },
      set: { expanded in
        if expanded {
          open.insert(id)
        } else {
          open.remove(id)
        }
      })
  }

  @ViewBuilder private var pictures: some View {
    if !portraits.isEmpty {
      NessieSection {
        ForEach(portraits, id: \.self) { picture in portrait(picture) }
      }
    }
  }

  private func portrait(_ picture: ChatValue) -> some View {
    let style = picture["style"].text
    var path = StoreText.templates + "/" + adminSegment(detail["key"].text) + "/portraits/"
      + adminSegment(agent.id) + "/" + adminSegment(style)
    let query = URLComponents(string: picture["url"].text)?.queryItems
    if let version = query?.first(where: { $0.name == "v" })?.value, !version.isEmpty {
      path += "?v=" + StoreText.encoded(version)
    }
    let label = style == "own"
      ? adminText("agentStore.templates.extras.ownPicture")
      : adminText("settings.portraits.styles." + style + ".name")
    return StorePortraitRow(
      api: session.api, name: label, picture: path,
      subtitle: adminText("agentStore.templates.extras.pictureOrigin." + picture["origin"].text))
  }

  @ViewBuilder private var settingRows: some View {
    if !settings.isEmpty {
      NessieDisclosure(
        adminText("agentStore.templates.extras.settings"), detail: String(settings.count),
        isExpanded: opened("settings")
      ) {
        ForEach(settings) { setting in
          NessieListRow(
            adminText("agentStore.templates.extras.setting." + setting.id), subtitle: templateShown(setting.value),
            subtitleLines: 20)
        }
      }
    }
  }

  @ViewBuilder private var toolRows: some View {
    if hasTools {
      NessieDisclosure(adminText("agentStore.templates.extras.tools"), isExpanded: opened("tools")) {
        toolRow("toolsOn", agent["tools"]["on"].items.map(\.text))
        toolRow("toolsOff", agent["tools"]["off"].items.map(\.text))
        toolRow("apps", agent["apps"].items.map { $0["name"].text + " (" + String($0["toolIds"].items.count) + ")" })
        toolRow("needs", agent["needs"].items.map { adminText("agentStore.templates.extras.need." + $0.text) })
      }
    }
  }

  @ViewBuilder private func toolRow(_ key: String, _ list: [String]) -> some View {
    if !list.isEmpty {
      NessieListRow(
        adminText("agentStore.templates.extras." + key), subtitle: list.joined(separator: ", "), subtitleLines: 40)
    }
  }

  @ViewBuilder private var skillRows: some View {
    let policy = agent["skillPolicy"]
    if policy != .null {
      NessieDisclosure(
        adminText("agentStore.templates.extras.skills"), detail: String(policy["selections"].items.count),
        isExpanded: opened("skills")
      ) {
        NessieListRow(
          adminText("agentStore.templates.extras.skillMode." + policy["mode"].text), titleLines: 6)
        ForEach(policy["selections"].items, id: \.self) { row in
          NessieListRow(
            row["slug"].text,
            subtitle: adminText("agentStore.templates.extras.skillLoad." + row["loadMode"].text))
        }
      }
    }
  }

  @ViewBuilder private var documentRows: some View {
    let documents = agent["documents"].items
    if !documents.isEmpty {
      NessieDisclosure(
        adminText("agentStore.templates.extras.documents"), detail: String(documents.count),
        isExpanded: opened("documents")
      ) {
        ForEach(Array(documents.enumerated()), id: \.offset) { index, document in
          NessieDisclosure(
            document["title"].text, detail: document["path"].text, isExpanded: opened("doc-" + String(index))
          ) {
            NessieCodeBlock(document["body"].text, wraps: true)
          }
        }
      }
    }
  }

  @ViewBuilder private var checklistRows: some View {
    let checklists = agent["checklists"].items
    if !checklists.isEmpty {
      NessieDisclosure(
        adminText("agentStore.templates.extras.checklists"), detail: String(checklists.count),
        isExpanded: opened("checklists")
      ) {
        ForEach(Array(checklists.enumerated()), id: \.offset) { index, checklist in
          NessieDisclosure(checklist["name"].text, isExpanded: opened("checklist-" + String(index))) {
            steps(checklist)
          }
        }
      }
    }
  }

  @ViewBuilder private func steps(_ checklist: ChatValue) -> some View {
    if !checklist["description"].text.isEmpty {
      NessieListRow(checklist["description"].text, titleLines: 20)
    }
    ForEach(Array(checklist["steps"].items.enumerated()), id: \.offset) { number, step in
      NessieListRow(
        String(number + 1) + ". " + step["title"].text,
        subtitle: step["instructions"].text.isEmpty ? nil : step["instructions"].text, titleLines: 6,
        subtitleLines: 40)
    }
  }
}
