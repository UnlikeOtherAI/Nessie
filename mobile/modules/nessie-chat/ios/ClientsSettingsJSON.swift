import SwiftUI

struct SettingsJSONNode: Identifiable {
  var id = UUID()
  var type = "object"
  var key = ""
  var title = ""
  var required = false
  var children: [Self] = []

  var valid: Bool {
    if type == "array" { return children.count == 1 && children[0].valid }
    guard type == "object" else { return true }
    return Set(children.map(\.key)).count == children.count && children.allSatisfy {
      $0.key.range(of: "^[a-z][a-z0-9_]{0,62}$", options: .regularExpression) != nil &&
        !$0.title.isEmpty && $0.title.count <= 200 && $0.valid
    }
  }
  var json: [String: Any] {
    var result: [String: Any] = ["type": type]
    if !title.isEmpty { result["title"] = title }
    if type == "object" {
      var properties: [String: Any] = [:]
      for child in children { properties[child.key] = child.json }
      result["properties"] = properties
      result["additionalProperties"] = false
      result["required"] = children.filter(\.required).map(\.key)
    } else if type == "array" {
      result["maxItems"] = 50
      result["items"] = children.first?.json
    }
    return result
  }
  static func read(_ value: ChatValue) -> Self {
    var node = Self(type: value["type"].text, title: value["title"].text)
    if node.type == "array" { node.children = [read(value["items"])] }
    if case .object(let properties) = value["properties"] {
      node.children = properties.keys.sorted().map { key in
        var child = read(properties[key] ?? .null)
        child.key = key
        if child.title.isEmpty { child.title = key }
        child.required = value["required"].items.contains(.string(key))
        return child
      }
    }
    return node
  }
}

struct SettingsJSONEditor: View {
  @Binding var node: SettingsJSONNode
  let depth: Int
  var body: some View {
    VStack(alignment: .leading) {
      Picker(crmSettingsText("profiles.json.valueType"), selection: Binding(get: { node.type }, set: { type in
        node.type = type
        node.children = type == "array" ? [SettingsJSONNode(type: "string")] : []
      })) {
        ForEach(["string", "number", "integer", "boolean"] + (depth < 3 ? ["object", "array"] : []), id: \.self) {
          Text(crmSettingsText("profiles.json.types." + $0)).tag($0)
        }
      }
      ForEach($node.children) { $child in
        VStack(alignment: .leading) {
          if node.type == "object" {
            TextField(crmSettingsText("profiles.json.key"), text: $child.key).textInputAutocapitalization(.never).autocorrectionDisabled()
            TextField(crmSettingsText("profiles.json.label"), text: $child.title)
            Toggle(crmSettingsText("import.required"), isOn: $child.required)
          }
          SettingsJSONEditor(node: $child, depth: depth + 1)
          if node.type == "object" {
            let id = child.id
            Button(crmSettingsText("fields.remove")) { node.children.removeAll { $0.id == id } }
          }
        }.padding(.leading, 8)
      }
      if node.type == "object" {
        Button(crmSettingsText("profiles.json.add")) {
          var n = node.children.count + 1
          while node.children.contains(where: { $0.key == "field_" + String(n) }) { n += 1 }
          node.children.append(SettingsJSONNode(type: "string", key: "field_" + String(n)))
        }.disabled(node.children.count >= 20)
      }
    }
  }
}
