import NessieUI
import SwiftUI

private let salesMarks = ["uncontacted", "cold", "prospect", "client", "rejected", "cancelled", "other"]
private let shippedSalesText: [String: [String: String]] = [
  "uncontacted": ["label": "Uncontacted", "instruction": "First outreach has not been accepted and no conversation has begun. Research and drafts do not count as contact."],
  "cold": ["label": "Contacted · Cold", "instruction": "Contact has been made. There is no meaningful evidence of interest. A routine acknowledgement alone is insufficient."],
  "prospect": ["label": "Prospect", "instruction": "The person expressed interest, asked for details or agreed to a next step."],
  "client": ["label": "Client", "instruction": "A purchase, agreement or other reliable evidence establishes an active client relationship."],
  "rejected": ["label": "Rejected", "instruction": "The person explicitly declined this outreach or asked for contact to stop."],
  "cancelled": ["label": "Cancelled", "instruction": "A previously agreed sale, service or engagement was called off."],
  "other": ["label": "Other", "instruction": "The relationship clearly falls outside the other stages. Uncertainty alone is insufficient."],
]
/// The colours the stages ship with, in the order of `salesMarks`.
private let shippedSalesColours = ["#88929e", "#54a9ed", "#eb9742", "#54b87a", "#d57578", "#a48acc", "#829b9e"]
private func salesText(_ key: String) -> String { settingsText("commsOutbox.sales." + key) }

private struct SalesStageDraft: Equatable, Identifiable {
  var key: String
  var label: String
  var instruction: String
  var mark: String
  var color: String
  var id: String { key }
  var stage: NessieStage { clientsStage(key: key, mark: mark, color: color) }
  var json: [String: String] {
    ["key": key, "label": label.trimmingCharacters(in: .whitespacesAndNewlines),
     "instruction": instruction.trimmingCharacters(in: .whitespacesAndNewlines), "color": color, "mark": mark]
  }
  static func read(_ value: ChatValue) -> Self {
    Self(key: value["key"].text, label: value["label"].text, instruction: value["instruction"].text,
      mark: value["mark"].text, color: value["color"].text)
  }
  func display(_ field: String) -> String {
    let value = field == "label" ? label : instruction
    if shippedSalesText[key]?[field] == value {
      return salesText((field == "label" ? "marks." : "instructions.") + key)
    }
    return value
  }
  var tint: Color {
    let rgb = Int(color.dropFirst(), radix: 16) ?? 0
    return Color(red: Double(rgb >> 16 & 255) / 255, green: Double(rgb >> 8 & 255) / 255, blue: Double(rgb & 255) / 255)
  }
}

struct SettingsLifecycle: View {
  let api: ChatAPI
  @StateObject private var request = SettingsRequest()
  @State private var base = ChatValue.null
  @State private var latest = ChatValue.null
  @State private var rows: [SalesStageDraft] = []
  @State private var replacements: [String: String] = [:]
  @State private var saved = false
  private let path = "/api/v1/comms/outbox/lifecycle"
  private var original: [SalesStageDraft] { base["stages"].items.map(SalesStageDraft.read) }
  private var current: [SalesStageDraft] { latest["stages"].items.map(SalesStageDraft.read) }
  private var dirty: Bool { rows != original }
  private var conflict: Bool { base["version"] != latest["version"] && base != .null && latest != .null }
  private var valid: Bool {
    rows.count <= 40 && rows.allSatisfy {
      !$0.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.label.utf16.count <= 80 &&
        !$0.instruction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.instruction.utf16.count <= 800
    } && ((try? JSONSerialization.data(withJSONObject: rows.map(\.json), options: [.withoutEscapingSlashes]).count) ?? Int.max) <= 13_000
  }
  var body: some View {
    ThemedForm {
      SettingsStatus(request: request) { Task { await load() } }
      if latest != .null {
        if !latest["canManage"].yes || conflict {
          if conflict && latest["canManage"].yes {
            Section(salesText("conflict")) {
              ForEach(rows.filter { row in
                let old = original.first { $0.key == row.key }
                return old?.label != row.label || old?.instruction != row.instruction
              }) { stage in Text(stage.display("label")); Text(stage.display("instruction")) }
              Button(salesText("reapply")) { reapply() }
              Button(salesText("useLatest")) { reset(latest) }
            }
          }
          ForEach(current) { stage in
            Section { Text(stage.display("instruction")) } header: {
              HStack {
                NessieStageMark(stage.stage, label: salesText("marks." + stage.mark))
                Text(stage.display("label")).foregroundStyle(stage.tint)
              }
            }
          }
        } else {
          ForEach($rows) { $stage in
            let id = stage.key
            Section {
              TextField(salesText("name"), text: Binding(get: { stage.display("label") }, set: { stage.label = $0 }))
              ClientsStageMarkPicker(
                title: salesText("face"), value: stage.mark,
                options: salesMarks.map {
                  ClientsStageOption(
                    value: $0, name: salesText("marks." + $0),
                    stage: clientsStage(key: id, mark: $0, color: stage.color))
                },
                onPick: { stage.mark = $0 })
              NessieColorPicker(
                salesText("color"), value: stage.color,
                swatches: zip(salesMarks, shippedSalesColours).map {
                  NessieSwatch($1, name: salesText("marks." + $0))
                },
                onChange: { stage.color = $0 })
              TextField(salesText("guidance"), text: Binding(get: { stage.display("instruction") }, set: { stage.instruction = $0 }), axis: .vertical)
              Button(salesText("up")) { move(id, -1) }.disabled(rows.first?.key == id)
              Button(salesText("down")) { move(id, 1) }.disabled(rows.last?.key == id)
              if !["cold", "uncontacted"].contains(id) {
                Menu(salesText("archive")) {
                  Section(salesText("replace")) {
                    if !replacements.values.contains(id) { Button(salesText("unused")) { archive(id, nil) } }
                    ForEach(rows.filter { $0.key != id }) { target in
                      Button(target.display("label")) { archive(id, target.key) }
                    }
                  }
                }
              }
            }
          }
          ForEach(original.filter { old in !rows.contains(where: { $0.key == old.key }) }) { old in
            Picker(salesText("archived").replacingOccurrences(of: "{{name}}", with: old.display("label")),
              selection: Binding(get: { replacements[old.key] ?? "" }, set: { replacements[old.key] = $0.isEmpty ? nil : $0 })) {
              Text(salesText("unused")).tag("")
              ForEach(rows) { Text($0.display("label")).tag($0.key) }
            }
          }
          Button(salesText("add")) {
            rows.append(SalesStageDraft(key: "stage_" + UUID().uuidString.lowercased(), label: salesText("newStage"),
              instruction: "", mark: "other", color: "#829b9e"))
          }.disabled(rows.count >= 40)
          if !valid { Text(salesText("invalid")) }
          Button(salesText("save")) { save() }.disabled(!valid || !dirty)
          if dirty { Button(settingsText("commsOutbox.schedule.cancel")) { reset(latest) } }
          if saved && !dirty { Text(salesText("saved")) }
        }
      }
    }.disabled(request.pending).navigationTitle(salesText("title")).task { await load() }
  }
  private func move(_ id: String, _ by: Int) {
    guard let i = rows.firstIndex(where: { $0.key == id }), rows.indices.contains(i + by) else { return }
    rows.swapAt(i, i + by)
  }
  private func archive(_ id: String, _ target: String?) {
    for key in replacements.keys.filter({ replacements[$0] == id }) { replacements[key] = target }
    if original.contains(where: { $0.key == id }) { replacements[id] = target }
    rows.removeAll { $0.key == id }
  }
  private func reset(_ data: ChatValue) {
    base = data; latest = data; rows = data["stages"].items.map(SalesStageDraft.read)
    replacements = [:]; request.problem = ""; saved = false
  }
  private func reapply() {
    let old = original, mine = rows
    reset(latest)
    for stage in mine {
      guard let before = old.first(where: { $0.key == stage.key }) else {
        if !rows.contains(where: { $0.key == stage.key }) { rows.append(stage) }
        continue
      }
      guard let i = rows.firstIndex(where: { $0.key == stage.key }) else { continue }
      if before.label != stage.label { rows[i].label = stage.label }
      if before.instruction != stage.instruction { rows[i].instruction = stage.instruction }
    }
  }
  private func refresh() async throws {
    latest = try await api.get(path)
    if !dirty || !latest["canManage"].yes { reset(latest) }
  }
  private func load() async { await request.run { try await refresh() } }
  private func save() {
    Task { await request.run {
      guard latest["canManage"].yes, !conflict, valid else { return }
      do {
        let result = try await api.get(path, "PATCH", ["version": base["version"].count, "stages": rows.map(\.json), "replacements": replacements])
        reset(result); saved = true
      } catch {
        latest = .null
        try await refresh()
        if !conflict { throw error }
      }
    } }
  }
}
