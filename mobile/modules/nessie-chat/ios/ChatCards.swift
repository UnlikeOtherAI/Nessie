import SwiftUI

func chatMessageReference(channelID: String, message: ChatValue) -> String? {
  let root = message["rootMessageId"].text
  let ids = [channelID, message["threadId"].text, root.isEmpty ? message.id : root, message.id]
  guard ids.allSatisfy({ UUID(uuidString: $0) != nil }) else { return nil }
  return ids.joined(separator: "/")
}

/// The cards of one message. The message names which parts of the Nessie catalogue to draw and in
/// which order; each part reads its own data. Display parts are drawn here (`NativeDisplayCard`),
/// parts that change something belong to `NativeInteractiveChatCard`, and anything this build cannot
/// draw is handed to the web conversation while the message's own text stays in place.
struct ChatCards: View {
  @Environment(\.openMessagePresenter) private var openMessage
  let channel: ChatValue
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void

  static func plan(_ message: ChatValue) -> ChatCardCatalogue.Plan {
    ChatCardCatalogue.plan(
      for: message, integrationCount: IntegrationResult.read(message["metadata"]).count)
  }

  private static func draws(_ component: String) -> Bool {
    component == "IntegrationResults" || NativeDisplayCard.handles.contains(component)
      || NativeInteractiveChatCard.handles.contains(component)
  }

  /// Whether the cards say what the message's own text says, so the text is not drawn twice. Only
  /// components this build really draws count: a hand-off to the web keeps the text.
  static func replacesText(_ message: ChatValue) -> Bool {
    plan(message).components.contains { draws($0) && ChatCardCatalogue.replacing.contains($0) }
  }

  var body: some View {
    let plan = Self.plan(message)
    let openInWeb = chatMessageReference(channelID: channel.id, message: message).map { target in
      { openMessage(target) }
    }
    let notice = message["metadata"]["orchestrationNotice"]
    let needsWeb = message["requiresConfirmation"].yes || message["restrictedSources"].yes
      || plan.unknown > 0 || plan.components.contains { !Self.draws($0) }
      || (message["role"].text == "assistant" && notice["kind"].text == "credits_exhausted")
    let card = ChatCardContext(
      api: api, channel: channel, message: message, navigate: navigate, openInWeb: openInWeb)
    VStack(alignment: .leading, spacing: 8) {
      ForEach(plan.components, id: \.self) { component in
        if component == "IntegrationResults" {
          IntegrationResultsCards(channel: channel, message: message, navigate: navigate, openInWeb: openInWeb)
        } else if NativeDisplayCard.handles.contains(component) {
          NativeDisplayCard(card: card, component: component)
        } else if NativeInteractiveChatCard.handles.contains(component) {
          NativeInteractiveChatCard(
            api: api, channel: channel, message: message, component: component, navigate: navigate,
            openInWeb: openInWeb)
        }
      }
      if let openInWeb, needsWeb { ChatCardLink(title: L("Open conversation"), action: openInWeb) }
    }
  }
}

struct AgentCard: View {
  let api: ChatAPI
  let id: String
  let navigate: (String) -> Void
  let openInWeb: (() -> Void)?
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
    .task(id: id) { await load() }.onDisappear { secrets = [:] }
    .confirmationDialog(
      confirm?.label ?? "",
      isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }),
      presenting: confirm
    ) { a in Button(a.label, role: .destructive) { answer(a) } }
  }
}
