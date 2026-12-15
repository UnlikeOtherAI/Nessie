import A2UICore
import A2UISwiftUI
import BasicCatalogSwiftUI
import SwiftUI

/// Same display-only contract as packages/schemas/src/basic-chat-surface.ts.
struct BasicChatSurface {
  static let catalogID = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
  let id: String
  let json: String

  private static func identifier(_ value: String) -> Bool {
    value.range(of: #"^[A-Za-z_][A-Za-z_0-9]{0,63}$"#, options: .regularExpression) != nil
  }

  init?(_ envelope: ChatValue) {
    guard case .object(let wire) = envelope, Set(wire.keys) == ["version", "createSurface"],
      envelope["version"].text == "1.0", case .object(let surface) = envelope["createSurface"],
      Set(surface.keys).isSubset(of: [
        "catalogId", "surfaceId", "components", "dataModel", "sendDataModel",
      ]),
      surface["catalogId"]?.text == Self.catalogID,
      let id = surface["surfaceId"]?.text, (1...160).contains(id.utf16.count),
      surface["sendDataModel"] == nil || surface["sendDataModel"] == .flag(false),
      case .array(let rows) = surface["components"], (1...64).contains(rows.count)
    else { return nil }
    var bindings: [String: String] = [:]
    var length = 0
    if let data = surface["dataModel"] {
      guard case .object(let values) = data, values.count <= 64 else { return nil }
      for (key, value) in values {
        guard Self.identifier(key), !["__proto__", "constructor", "prototype"].contains(key),
          case .string(let text) = value, text.utf16.count <= 4000
        else { return nil }
        length += text.utf16.count
        bindings[key] = text
      }
    }
    var nodes: [[String: Any]] = []
    var graph: [String: [String]] = [:]
    for row in rows {
      guard case .object(let properties) = row, Self.identifier(row.id), graph[row.id] == nil else {
        return nil
      }
      let component = row["component"].text
      var node: [String: Any] = ["id": row.id, "component": component]
      var allowed: Set<String> = ["id", "component"]
      var children: [String] = []
      switch component {
      case "Column", "Row":
        guard case .array(let ids) = row["children"], ids.count <= 64 else { return nil }
        children = ids.map(\.text)
        node["children"] = children
        allowed.insert("children")
      case "Card":
        children = [row["child"].text]
        node["child"] = children[0]
        allowed.insert("child")
      case "Divider":
        if let axis = properties["axis"] {
          guard ["horizontal", "vertical"].contains(axis.text) else { return nil }
          node["axis"] = axis.text
        }
        allowed.insert("axis")
      case "Text":
        switch row["text"] {
        case .string(let text):
          guard text.utf16.count <= 4000 else { return nil }
          length += text.utf16.count
          node["text"] = text
        case .object(let reference):
          guard reference.count == 1, let path = reference["@path"]?.text, path.hasPrefix("/"),
            bindings[String(path.dropFirst())] != nil
          else { return nil }
          node["text"] = ["@path": path]
        default: return nil
        }
        if let variant = properties["variant"] {
          guard ["body", "caption"].contains(variant.text) else { return nil }
          node["variant"] = variant.text
        }
        allowed.formUnion(["text", "variant"])
      default: return nil
      }
      guard length <= 16_384, Set(properties.keys).isSubset(of: allowed) else { return nil }
      nodes.append(node)
      graph[row.id] = children
    }
    var pending = ["root"]
    var visited = Set<String>()
    while let key = pending.popLast() {
      guard visited.insert(key).inserted, let children = graph[key] else { return nil }
      pending.append(contentsOf: children)
    }
    guard visited.count == graph.count else { return nil }
    let surfaceMessage: [String: Any] = [
      "version": "1.0",
      "createSurface": [
        "catalogId": Self.catalogID, "surfaceId": id, "components": nodes, "dataModel": bindings,
      ] as [String: Any],
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: surfaceMessage, options: [.sortedKeys]),
      let json = String(data: data, encoding: .utf8)
    else { return nil }
    self.id = id
    self.json = json
  }
}

struct BasicChatCard: View {
  let surface: BasicChatSurface
  let openInWeb: (() -> Void)?
  @State private var model: SurfaceViewModel?
  @State private var unavailable = false

  @MainActor private static let catalog: Catalog<ComponentImplementation> = {
    let supported = ["Column", "Row", "Card", "Text", "Divider"]
    let components = BasicCatalogImplementation.v10Components.filter { supported.contains($0.name) }.map { component in
      guard component.name == "Text" else { return component }
      // External result text is literal in the conversation, including Markdown punctuation.
      return ComponentImplementation(api: component) { node in
        Text(verbatim: node.string(for: "text") ?? "")
          .font(node.string(for: "variant") == "caption" ? .caption : .body)
          .accessibilityIdentifier("a2ui-" + node.id)
      }
    }
    return Catalog(id: BasicChatSurface.catalogID, protocolVersion: .v10, components: components)
  }()

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let model {
        Surface(viewModel: model, catalog: Self.catalog)
      } else if unavailable, let openInWeb {
        Button(L("Open conversation"), action: openInWeb)
      }
    }.task(id: surface.json) {
      model = nil
      unavailable = false
      guard let message = try? MessageParser().parse(jsonString: surface.json) else {
        unavailable = true
        return
      }
      let processor = MessageProcessor(catalogs: [Self.catalog])
      processor.process(message: message)
      if let rendered = processor.surfaceGroupModel.surfacesMap[surface.id],
        rendered.rootNode?.state == .resolved
      {
        model = rendered
      } else {
        unavailable = true
      }
    }
  }
}
