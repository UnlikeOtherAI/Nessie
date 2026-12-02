import SwiftUI

func chatMessageReference(channelID: String, message: ChatValue) -> String? {
  let root = message["rootMessageId"].text
  let ids = [channelID, message["threadId"].text, root.isEmpty ? message.id : root, message.id]
  guard ids.allSatisfy({ UUID(uuidString: $0) != nil }) else { return nil }
  return ids.joined(separator: "/")
}

struct ChatCards: View {
  @Environment(\.openMessagePresenter) private var openMessage
  let channel: ChatValue
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  private var components: [String] {
    let wire = message["chatSurface"]
    if wire == .null { return ["IntegrationResults", "AgentCard"] }
    let graph = wire["createSurface"]
    let source = graph["dataModel"]["source"]
    let nodes = graph["components"].items
    guard wire["version"].text == "1.0", graph["catalogId"].text == "nessie.works:chat/v1",
      graph["surfaceId"].text == "message/" + message.id, source["messageId"].text == message.id,
      source["threadId"].text == message["threadId"].text, nodes.count > 1, nodes.count <= 64,
      Set(nodes.map(\.id)).count == nodes.count,
      let root = nodes.first(where: { $0.id == "root" && $0["component"].text == "Column" }),
      root["@catalogId"].text == "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
    else { return [] }
    let order = root["children"].items.map(\.text)
    guard Set(order).count == nodes.count - 1, order.count == nodes.count - 1,
      order.allSatisfy({ name in
        nodes.contains {
          $0.id == name && $0["component"].text == name && $0["source"]["@path"].text == "/source"
        }
      })
    else { return [] }
    return order
  }
  var body: some View {
    let metadata = message["metadata"]
    let pointer = metadata["agentCard"]["cardId"].text
    let ordered = components
    let openInWeb = chatMessageReference(channelID: channel.id, message: message).map { target in
      { openMessage(target) }
    }
    let needsWeb = message["requiresConfirmation"].yes || message["restrictedSources"].yes
      || ordered.contains { !["IntegrationResults", "AgentCard"].contains($0) }
    VStack(alignment: .leading, spacing: 8) {
      ForEach(ordered, id: \.self) { component in
        if component == "AgentCard", metadata["agentCard"]["schemaVersion"] == .number(1),
          UUID(uuidString: pointer) != nil
        {
          AgentCard(api: api, id: pointer, navigate: navigate, openInWeb: openInWeb)
        } else if component == "IntegrationResults" {
          integrationCards(metadata, openInWeb: openInWeb)
        }
      }
      if let openInWeb, needsWeb {
        Button(L("Open conversation"), action: openInWeb)
      }
    }
  }
  private enum IntegrationResult {
    case basic(BasicChatSurface)
    case legacy(LegacyIntegrationCard)
  }

  private func results(_ metadata: ChatValue) -> [IntegrationResult] {
    var ids = Set<String>()
    var examined = 0
    var output: [IntegrationResult] = []
    for item in metadata["uiCards"].items {
      guard case .object(let fields) = item else { continue }
      if fields["version"] != nil || fields["createSurface"] != nil {
        examined += 1
        if examined <= 32, ids.count < 4, let surface = BasicChatSurface(item),
          ids.insert(surface.id).inserted
        {
          output.append(.basic(surface))
        }
      } else if let card = LegacyIntegrationCard(item) {
        output.append(.legacy(card))
      }
    }
    return output
  }

  @ViewBuilder private func integrationCards(_ metadata: ChatValue, openInWeb: (() -> Void)?) -> some View {
    let results = results(metadata)
    let showsActivity = channel["systemChannelType"].text == "external_agent"
      && message["role"].text == "assistant"
    let activity = showsActivity ? results.compactMap { result -> LegacyIntegrationCard? in
      guard case .legacy(let card) = result, card.isActivity else { return nil }
      return card
    } : []
    if !activity.isEmpty {
      DisclosureGroup(L("Thought process")) {
        ForEach(Array(activity.enumerated()), id: \.offset) { _, card in
          legacyCard(card)
        }
      }
    }
    ForEach(Array(results.enumerated()), id: \.offset) { _, result in
      switch result {
      case .basic(let surface): BasicChatCard(surface: surface, openInWeb: openInWeb)
      case .legacy(let card):
        if !showsActivity || !card.isActivity { legacyCard(card) }
      }
    }
  }

  private func legacyCard(_ card: LegacyIntegrationCard) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      HStack {
        Text(card.product).foregroundStyle(.secondary)
        Text(card.status.label).fontWeight(.semibold)
      }.font(.caption)
      Text(card.title).font(.headline)
      if !card.summary.isEmpty { Text(card.summary) }
      ForEach(Array(card.fields.enumerated()), id: \.offset) { _, field in
        LabeledContent(field["label"].text, value: field["value"].text)
      }
      ForEach(Array(card.actions.enumerated()), id: \.offset) { _, action in
        let href = card.href(action)
        if let href, href.hasPrefix("/") {
          Button(action["label"].text) { navigate(href) }
        } else if let href, let url = URL(string: href) {
          Link(action["label"].text, destination: url)
        } else {
          Text(action["label"].text).font(.caption)
        }
      }
    }.padding(12).background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
  }
}

/// The persistent result-card shape in packages/schemas/src/integrations.ts.
private struct LegacyIntegrationCard {
  enum Status: String {
    case idle, queued, running, completed, failed, warning
    case needsSetup = "needs_setup"

    var label: String {
      switch self {
      case .idle: L("Idle")
      case .queued: L("Queued")
      case .running: L("Running")
      case .needsSetup: L("Needs setup")
      case .completed: L("Completed")
      case .failed: L("Failed")
      case .warning: L("Warning")
      }
    }
  }

  let kind: String
  let title: String
  let status: Status
  let product: String
  let summary: String
  let isActivity: Bool
  let fields: [ChatValue]
  let actions: [ChatValue]

  private static func nonEmpty(_ value: ChatValue) -> Bool {
    !value.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  private static func optionalArray(_ raw: ChatValue?) -> [ChatValue]? {
    guard let raw else { return [] }
    guard case .array(let items) = raw else { return nil }
    return items
  }

  init?(_ raw: ChatValue) {
    guard case .object(let properties) = raw,
      ["integration", "project_board", "security_review"].contains(raw["kind"].text),
      Self.nonEmpty(raw["title"]), let status = Status(rawValue: raw["status"].text),
      properties["role"] == nil || ["activity", "result"].contains(raw["role"].text),
      properties["productSlug"] == nil || Self.nonEmpty(raw["productSlug"]),
      let fields = Self.optionalArray(properties["fields"]), let actions = Self.optionalArray(properties["actions"])
    else { return nil }
    if let summary = properties["summary"] {
      guard case .string = summary else { return nil }
    }
    let links = actions.filter { $0["type"].text != "open_deep_water_research_launcher" }
    guard fields.allSatisfy({ Self.nonEmpty($0["label"]) && Self.nonEmpty($0["value"]) }),
      links.allSatisfy({ action in
        guard case .object(let fields) = action, Self.nonEmpty(action["label"]) else { return false }
        return (fields["type"] == nil || action["type"].text == "link")
          && (fields["href"] == nil || !action["href"].text.isEmpty)
          && (fields["variant"] == nil || ["primary", "secondary"].contains(action["variant"].text))
      })
    else { return nil }
    kind = raw["kind"].text
    title = raw["title"].text
    self.status = status
    switch raw["productSlug"].text {
    case "deep-water": product = "Deep Water"
    case "deeptest": product = "DeepTest"
    case "buildme": product = "buildme.live"
    case "deepsignal": product = "DeepSignal"
    default: product = L("Integration")
    }
    summary = raw["summary"].text
    isActivity = raw["role"].text == "activity"
    self.fields = fields
    self.actions = links
  }

  func href(_ action: ChatValue) -> String? {
    let raw = action["href"].text
    guard raw.utf16.count <= 2048, !raw.contains("\\"),
      !raw.unicodeScalars.contains(where: {
        $0.value < 32 || $0.value == 127 || CharacterSet.whitespacesAndNewlines.contains($0)
      })
    else { return nil }
    if ["project_board", "security_review"].contains(kind),
      raw.range(of: #"^/channels/[A-Za-z0-9_-]+$"#, options: .regularExpression) != nil
    { return raw }
    guard raw.lowercased().hasPrefix("https://"),
      let url = URLComponents(string: raw), let host = url.host, !host.isEmpty,
      url.user == nil, url.password == nil
    else { return nil }
    return url.url?.absoluteString
  }
}

struct AgentCard: View {
  let api: ChatAPI
  let id: String
  let navigate: (String) -> Void
  let openInWeb: (() -> Void)?
  /// A card event for this card, or for something that names no card, reads the card again.
  @Environment(\.chatCardRevisions) private var revisions
  @State private var card: ChatValue = .null
  @State private var values: [String: ChatValue] = [:]
  @State private var secrets: [String: String] = [:]
  @State private var own: [String: String] = [:]
  @State private var busy = false
  @State private var problem: String?
  @State private var confirm: ChatValue?
  private var allowed: Bool {
    card["action"].text == "respond" && card["status"].text == "open" && !busy
  }
  private var blocks: [ChatValue] { card["blocks"].items }
  private var requiresWeb: Bool {
    card["browserLogin"] != .null || card["portrait"] != .null || card["mailCompose"] != .null
      || card["service"]["key"].text == "mail" || card["clientsQuestion"].yes
      || card["actions"].items.contains { action in
        action["collectsValues"].yes || (action["submits"].yes && !action["href"].text.isEmpty)
          || (action["key"].text == "review" && action["href"].text.isEmpty)
      }
  }
  private var quickAction: ChatValue? {
    let fields = blocks.filter { ["choice", "input", "secret"].contains($0["type"].text) }
    guard card["status"].text == "open", fields.count == 1, fields[0]["type"].text == "choice",
      fields[0]["mode"].text == "single"
    else { return nil }
    return card["actions"].items.first { $0["submits"].yes && $0["href"].text.isEmpty }
  }
  private func value(_ field: ChatValue) -> ChatValue {
    let key = field["key"].text
    if card["status"].text == "resolved" { return card["resolution"]["values"][key] }
    return values[key] ?? field["default"]
  }
  private func visible(_ field: ChatValue) -> Bool {
    guard
      let controller = blocks.first(where: {
        $0["key"].text == field["showWhen"]["field"].text && !$0["key"].text.isEmpty
      })
    else { return field["showWhen"] == .null }
    return value(controller) == field["showWhen"]["equals"]
  }
  @MainActor private func load() async {
    do {
      card = try await api.get("/api/agent-cards/" + id)
      problem = nil
    } catch { problem = error.localizedDescription }
  }
  private func answer(_ a: ChatValue) {
    let href = a["href"].text
    if !href.isEmpty && !a["submits"].yes && !a["collectsValues"].yes {
      navigate(href)
      return
    }
    guard allowed else { return }
    busy = true
    Task {
      defer { busy = false }
      var body: [String: Any] = ["actionKey": a["key"].text]
      if a["submits"].yes || a["collectsValues"].yes {
        var submitted: [String: Any] = [:]
        var captures: [String: String] = [:]
        var other: [String: String] = [:]
        for field in blocks where visible(field) {
          let key = field["key"].text
          guard !key.isEmpty else { continue }
          switch value(field) {
          case .string(let s): submitted[key] = s
          case .flag(let b): submitted[key] = b
          case .number(let n): submitted[key] = n
          case .array(let a): submitted[key] = a.map(\.text)
          default: break
          }
          if let s = secrets[key], !s.isEmpty, a["submits"].yes { captures[key] = s }
          if let s = own[key], !s.isEmpty { other[key] = s }
        }
        body["values"] = submitted
        body["ownAnswers"] = other
        if !captures.isEmpty { body["secrets"] = captures }
      }
      do {
        let result = try await api.get("/api/agent-cards/" + id + "/respond", "POST", body)
        secrets = [:]
        if result["executorReview"] != .null {
          openInWeb?()
          return
        }
        await load()
        if !href.isEmpty { navigate(href) }
      } catch { problem = error.localizedDescription }
    }
  }
  private func block(_ f: ChatValue) -> AnyView {
    let key = f["key"].text
    let label = f["label"].text
    let val = value(f)
    let binding = Binding<String>(get: { val.text }, set: { values[key] = .string($0) })
    switch f["type"].text {
    case "text": return AnyView(ChatMarkdown(text: f["markdown"].text))
    case "fields":
      return AnyView(
        VStack(alignment: .leading) {
          ForEach(f["items"].items, id: \.self) {
            LabeledContent($0.label, value: $0["value"].text)
          }
        })
    case "chips":
      return AnyView(
        VStack(alignment: .leading) {
          if !label.isEmpty { Text(label).bold() }
          Text(f["items"].items.map(\.text).joined(separator: " · "))
        })
    case "details":
      return AnyView(
        DisclosureGroup(f["summary"].text) { ForEach(f["blocks"].items, id: \.self) { block($0) } })
    case "image":
      return AnyView(VStack(alignment: .leading) {
        ChatFile(
          api: api,
          file: .object([
            "id": f["attachmentId"], "filename": f["alt"], "hasThumbnail": .flag(true),
          ]))
        if !f["caption"].text.isEmpty { Text(f["caption"].text).font(.caption) }
      })
    case "link":
      if let url = URL(string: f["href"].text), url.scheme == "https" {
        return AnyView(Link(label, destination: url))
      }
    case "diagram":
      return AnyView(
        VStack(alignment: .leading) {
          ForEach(f["nodes"].items, id: \.id) { Text($0.label).bold() }
          ForEach(f["edges"].items, id: \.self) { e in Text(e["from"].text + " → " + e["to"].text) }
        })
    case "secret":
      return AnyView(
        VStack(alignment: .leading) {
          Text(label).bold()
          Text(f["destinationLabel"].text).font(.caption)
          Text(f["help"].text).font(.caption)
          if card["status"].text == "open" {
            SecureField(label, text: Binding(get: { secrets[key] ?? "" }, set: { secrets[key] = $0 }))
              .textFieldStyle(.roundedBorder).disabled(!allowed)
          } else {
            Text(card["resolution"]["secrets"][key].text == "provided" ? L("Provided") : L("Not provided"))
              .font(.caption).foregroundStyle(.secondary)
          }
        })
    case "choice":
      return AnyView(
        VStack(alignment: .leading) {
          Text(label).bold()
          ForEach(f["options"].items, id: \.self) { o in
            let choice = o["value"].text
            let multi = f["mode"].text == "multiple"
            let selected = multi ? val.items.contains(.string(choice)) : val.text == choice
            if card["status"].text == "resolved" {
              if selected {
                Label(o.label, systemImage: "checkmark.circle.fill").foregroundStyle(.primary)
              }
            } else {
              Button {
                if multi {
                  var list = val.items
                  if selected {
                    list.removeAll { $0 == .string(choice) }
                  } else {
                    list.append(.string(choice))
                  }
                  values[key] = .array(list)
                } else {
                  values[key] = .string(choice)
                  own[key] = ""
                  if let quickAction { answer(quickAction) }
                }
              } label: {
                Label(o.label, systemImage: selected ? "checkmark.circle.fill" : "circle")
              }.disabled(!allowed)
            }
          }
          if card["status"].text == "resolved" {
            let answer = card["resolution"]["ownAnswers"][key].text
            if !answer.isEmpty { Text(answer) }
          } else if f["allowOwnAnswer"] != .flag(false) {
            TextField(
              L("Your own answer"),
              text: Binding(
                get: { own[key] ?? card["resolution"]["ownAnswers"][key].text },
                set: {
                  own[key] = $0
                  if f["mode"].text == "single" { values.removeValue(forKey: key) }
                })
            ).textFieldStyle(.roundedBorder).disabled(!allowed)
            if let quickAction,
              !(own[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            {
              Button(L("Send")) { answer(quickAction) }.disabled(!allowed)
            }
          }
        })
    case "input":
      let kind = f["input"].text
      if kind == "checkbox" {
        return AnyView(
          Toggle(label, isOn: Binding(get: { val.yes }, set: { values[key] = .flag($0) })).disabled(
            !allowed))
      }
      if kind == "select" {
        return AnyView(
          Picker(label, selection: binding) {
            Text(L("Select")).tag("")
            ForEach(f["options"].items, id: \.self) { Text($0.label).tag($0["value"].text) }
          }.disabled(!allowed))
      }
      if kind == "number" {
        return AnyView(
          TextField(
            label,
            value: Binding<Double?>(
              get: {
                if case .number(let n) = val { return n }
                return nil
              }, set: { values[key] = $0.map(ChatValue.number) }), format: .number
          ).keyboardType(.decimalPad).textFieldStyle(.roundedBorder).disabled(!allowed))
      }
      if kind == "date" {
        return AnyView(
          DatePicker(
            label,
            selection: Binding(
              get: { Self.date.date(from: val.text) ?? Date() },
              set: { values[key] = .string(Self.date.string(from: $0)) }),
            displayedComponents: .date
          ).disabled(!allowed))
      }
      return AnyView(
        VStack(alignment: .leading) {
          Text(label)
          TextField(
            f["placeholder"].text, text: binding, axis: kind == "textarea" ? .vertical : .horizontal
          ).textFieldStyle(.roundedBorder).disabled(!allowed)
        })
    default: break
    }
    return AnyView(EmptyView())
  }
  private static let date: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return f
  }()
  private var receiptLabel: String {
    switch card["status"].text {
    case "resolved":
      return card["chatAnswer"] == .null ? L("Answered") : L("Answered in chat")
    case "cancelled":
      return card["chatAnswer"] == .null ? L("Cancelled") : L("Closed in chat")
    case "expired": return L("Expired")
    default: return L("Waiting for an answer")
    }
  }

  @ViewBuilder private var receipt: some View {
    let resolved = card["chatAnswer"] == .null ? card["resolution"] : card["chatAnswer"]
    let waitingFor = card["waitingFor"].items.map(\.text).joined(separator: ", ")
    let waiting = card["status"].text == "open" && card["action"].text == "none"
    VStack(alignment: .leading, spacing: 3) {
      Text(receiptLabel)
      if waiting && !waitingFor.isEmpty { Text(waitingFor) }
      if resolved != .null {
        HStack {
          if !resolved["actionLabel"].text.isEmpty { Text(resolved["actionLabel"].text) }
          if !resolved["byName"].text.isEmpty { Text(resolved["byName"].text) }
          if let time = chatDate(resolved["at"].text) { Text(time, style: .time) }
        }
      }
    }.font(.caption).foregroundStyle(.secondary)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if card == .null && problem == nil { ProgressView() }
      if card != .null {
        if !card["message"].text.isEmpty { ChatMarkdown(text: card["message"].text) }
        Text(card["title"].text).font(.headline)
        if !card["subtitle"].text.isEmpty {
          Text(card["subtitle"].text).font(.subheadline).foregroundStyle(.secondary)
        }
        if requiresWeb {
          if let openInWeb { Button(L("Open conversation"), action: openInWeb) }
        } else {
          ForEach(Array(blocks.enumerated()), id: \.offset) { _, f in if visible(f) { block(f) } }
          receipt
          if busy { ProgressView() }
          ForEach(card["actions"].items, id: \.self) { a in
            if a != quickAction && card["status"].text == "open" && card["action"].text == "respond" {
              Button(a.label) { if a["style"].text == "danger" { confirm = a } else { answer(a) } }
                .buttonStyle(.bordered).disabled(busy)
            }
          }
        }
      }
      if let problem {
        Text(problem).font(.caption).foregroundStyle(.red)
        Button(L("Try again")) { Task { await load() } }
        if let openInWeb { Button(L("Open conversation"), action: openInWeb) }
      }
    }.padding(12).frame(maxWidth: .infinity, alignment: .leading).background(
      .thinMaterial, in: RoundedRectangle(cornerRadius: 12)
    )
    .task(id: id + "/" + revisions.revision(id)) { await load() }.onDisappear { secrets = [:] }
    .confirmationDialog(
      confirm?.label ?? "",
      isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }),
      presenting: confirm
    ) { a in Button(a.label, role: .destructive) { answer(a) } }
  }
}
