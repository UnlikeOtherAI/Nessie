import NessieUI
import SwiftUI

/// Words, formats and paths shared by the Agent Store, site agent and agent template screens.
enum StoreText {
  /// A counted word, `key_one`, `key_few` (Czech) or `key_other`, with `{{count}}` filled in.
  static func adminPlural(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
    var values = values
    values["count"] = String(count)
    let language = chatLocale().language.languageCode?.identifier ?? "en"
    let form: String
    if count == 1 || (language == "fr" && count == 0) {
      form = "one"
    } else if language == "cs" && (2...4).contains(count) {
      form = "few"
    } else {
      form = "other"
    }
    let wanted = key + "_" + form
    let text = adminText(wanted, values)
    return text == wanted ? adminText(key + "_other", values) : text
  }

  /// The store's own words for a refusal it names, otherwise the screen's sentence.
  static func refusal(_ error: Error, _ fallback: String) -> String {
    guard let code = (error as? ChatFailure)?.code, !code.isEmpty else { return fallback }
    let text = adminText("agentStore.errors." + code)
    return text == "agentStore.errors." + code ? fallback : text
  }

  /// What the server said about a refused write, otherwise the screen's sentence.
  static func said(_ error: Error, _ fallback: String) -> String {
    let message = (error as? ChatFailure)?.message ?? ""
    return message.isEmpty ? fallback : message
  }

  static func date(_ raw: String) -> String {
    guard let date = chatDate(raw) else { return "" }
    return date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: chatLocale()))
  }

  static func relative(_ raw: String) -> String {
    guard let date = chatDate(raw) else { return "" }
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = chatLocale()
    formatter.unitsStyle = .short
    let now = Date()
    return formatter.localizedString(for: min(date, now), relativeTo: now)
  }

  /// A value inside a query string, where `&`, `=` and `+` must not survive.
  static func encoded(_ value: String) -> String {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
    return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
  }

  static func joined(_ parts: [String], _ separator: String = " · ") -> String {
    parts.filter { !$0.isEmpty }.joined(separator: separator)
  }

  static func trimmed(_ value: String) -> String {
    value.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  static let listings = "/api/v1/agents/agent-store/listings"
  static let templates = "/api/v1/agents/agent-templates"
}

/// Reads one answer for a screen: a spinner until it lands, the screen's error with a retry otherwise.
/// A changed `key` reads again and keeps the last answer on screen until the new one arrives.
struct StoreLoad<Content: View>: View {
  let key: String
  let load: () async throws -> ChatValue
  let failure: (Error) -> String
  let content: (ChatValue) -> Content
  @State private var value: ChatValue?
  @State private var error: String?
  @State private var attempt = 0

  init(
    key: String, load: @escaping () async throws -> ChatValue, failure: @escaping (Error) -> String,
    @ViewBuilder content: @escaping (ChatValue) -> Content
  ) {
    self.key = key
    self.load = load
    self.failure = failure
    self.content = content
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let value {
        if let error { NessieNotice(error, tone: .danger).nessiePageMargin() }
        content(value)
      } else if let error {
        NessieErrorState(error, retry: { attempt += 1 })
      } else {
        NessieSpinner()
      }
    }
    .task(id: key + "#" + String(attempt)) { await read() }
  }

  @MainActor private func read() async {
    do {
      let answer = try await load()
      try Task.checkCancellation()
      value = answer
      error = nil
    } catch {
      guard !Task.isCancelled else { return }
      self.error = failure(error)
    }
  }
}

/// A list row led by an agent's portrait, read from this server with the signed-in session.
struct StorePortraitRow: View {
  let api: ChatAPI
  let name: String
  let picture: String
  var subtitle: String?
  var meta: String?
  var accessory: NessieRowAccessory = .none
  var action: (() -> Void)?
  @State private var image: UIImage?

  var body: some View {
    NessieListRow(
      name, subtitle: subtitle, meta: meta,
      leading: .avatar(NessieAvatar(name: name, image: image.map { Image(uiImage: $0) }, shape: .tile)),
      accessory: accessory, subtitleLines: 8, action: action
    )
    .task(id: picture) {
      guard picture.hasPrefix("/") else {
        image = nil
        return
      }
      image = await ChatAvatarStore.shared.image(api, paths: [picture])
    }
  }
}

/// The page's margin around a group of controls that do not sit in a section.
struct StoreBlock<Content: View>: View {
  let content: Content

  init(@ViewBuilder content: () -> Content) {
    self.content = content()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) { content }.nessiePageMargin()
  }
}

/// Lines of explanation under a heading.
struct StoreNote: View {
  let text: String

  init(_ text: String) {
    self.text = text
  }

  var body: some View {
    StoreBlock { NessieNotice(text, tone: .neutral) {} }
  }
}

/// The Agents home tabs, so a person can move between agents, site agents and the store.
struct StoreHomeTabs: View {
  let session: AdminSession
  let selected: String

  private var tabs: [NessieTab<String>] {
    var tabs = [NessieTab("/admin/agents", adminText("shell.adminNav.adminNavigation.items.agents"))]
    if session.viewer.isOwnerOrAdmin {
      tabs.append(NessieTab("/admin/site-agents", adminText("shell.adminNav.adminNavigation.items.siteAgents")))
    }
    tabs.append(NessieTab("/admin/agent-store", adminText("shell.adminNav.adminNavigation.items.agentStore")))
    return tabs
  }

  var body: some View {
    NessieTabStrip(
      selection: Binding(
        get: { selected },
        set: { address in
          if address != selected { session.open(address) }
        }),
      tabs: tabs)
  }
}
