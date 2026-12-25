import SwiftUI

// The server recognizes a bounded JSON Schema subset. Unsupported shapes
// are displayed as received, so editing a known member never drops a constraint.
struct RecordsJSON: View {
  let node: ChatValue
  let label: String
  @Binding var value: ChatValue
  static func type(_ node: ChatValue) -> String {
    let types = node["type"]
    return types.text.isEmpty ? types.items.first { $0.text != "null" }?.text ?? "" : types.text
  }
  static func supports(_ node: ChatValue, depth: Int = 1) -> Bool {
    let keywords: [String:Set<String>] = [
      "string":["minLength","maxLength","format"], "number":["minimum","maximum"], "integer":["minimum","maximum"],
      "boolean":[], "object":["properties","required","additionalProperties"], "array":["items","minItems","maxItems"]]
    guard depth <= 4, let extra = keywords[type(node)] else { return false }
    let common: Set<String> = ["$schema","$id","$comment","title","description","default","type","enum"]
    guard Set(node.recordsObject.keys).isSubset(of: common.union(extra)) else { return false }
    if type(node) == "object" {
      guard case .object(let properties) = node["properties"], properties.count <= 100 else { return false }
      return properties.values.allSatisfy { supports($0,depth: depth+1) }
    }
    if type(node) == "array" { return supports(node["items"],depth: depth+1) }
    return true
  }

  var body: some View {
    if !Self.supports(node) { Text(value.recordsDisplay) }
    else if !node["enum"].items.isEmpty {
      Picker(label, selection: $value) {
        ForEach(node["enum"].items,id: \.self) { Text($0 == .null ? recordsText("profiles.nullValue") : $0.recordsDisplay).tag($0) }
      }
    } else {
      switch Self.type(node) {
      case "object":
        ForEach(node["properties"].recordsObject.keys.sorted(),id: \.self) { key in
          let child = node["properties"][key]
          let name = child["title"].text.isEmpty ? key : child["title"].text
          DisclosureGroup(node["required"].items.contains(.string(key)) ? "\(name) *" : name) {
            if !child["description"].text.isEmpty {
              Text(child["description"].text).font(.caption).foregroundStyle(.secondary)
            }
            RecordsJSON(node: child, label: name, value: Binding(get: { value[key] }, set: { v in
              var fields = value.recordsObject
              fields[key] = v
              value = .object(fields)
            }))
            if !node["required"].items.contains(.string(key)) && value.recordsObject[key] != nil {
              Button(recordsText("fields.remove")) {
                var fields = value.recordsObject
                fields.removeValue(forKey:key)
                value = .object(fields)
              }
            }
          }
        }
      case "array":
        ForEach(value.items.indices,id: \.self) { i in
          RecordsJSON(node: node["items"], label: label, value: Binding(get: {
            value.items.indices.contains(i) ? value.items[i] : .null
          }, set: { v in
            var items = value.items
            if items.indices.contains(i) { items[i] = v; value = .array(items) }
          }))
          Button(recordsText("fields.remove")) {
            var items = value.items
            if items.indices.contains(i) { items.remove(at:i); value = .array(items) }
          }.disabled(value.items.count <= node["minItems"].count)
        }
        Button(recordsText("fields.addAnother")) { value = .array(value.items + [.null]) }
          .disabled(value.items.count >= (node["maxItems"] == .null ? 50 : node["maxItems"].count))
      case "boolean":
        Picker(label,selection:$value) {
          Text("—").tag(ChatValue.null)
          Text(recordsText("yes")).tag(ChatValue.flag(true))
          Text(recordsText("no")).tag(ChatValue.flag(false))
        }
      default:
        if ["date","date-time"].contains(node["format"].text) {
          RecordsDate(value:$value,dateOnly:node["format"].text == "date",label:label)
        } else {
          TextField(label,text: Binding(get: {
            if case .number(let n) = value { return NSNumber(value:n).stringValue }
            return value.text
          },set: { raw in
            if ["integer","number"].contains(Self.type(node)), let n = Double(raw), n.isFinite { value = .number(n) }
            else { value = .string(raw) }
          }))
        }
      }
      if node["type"].items.contains(.string("null")) { Button(recordsText("profiles.setNull")) { value = .null } }
    }
  }
}
