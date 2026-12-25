import Foundation

/// What the Automations screens share: words that count, times, and JSON as the server keeps it.
enum Auto {
  // MARK: Words

  /// A key chosen in code. It keeps the key where the catalogue's generator finds it.
  static func adminKey(_ key: String) -> String { key }

  /// A sentence with a number in it, in the form the language gives that number.
  static func adminCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
    let language = chatLocale().language.languageCode?.identifier ?? "en"
    let form = count == 1 ? "one" : (language == "cs" && (2...4).contains(count) ? "few" : "other")
    var all = values
    all["count"] = count.formatted(.number.locale(chatLocale()))
    for name in [key + "_" + form, key + "_other"] {
      let text = adminText(name, all)
      if text != name { return text }
    }
    return adminText(key, all)
  }

  /// A word named by a value the server sent, or the value itself where no word exists.
  static func word(_ key: String, or fallback: String) -> String {
    let text = adminText(key)
    return text == key ? fallback : text
  }

  static func filled(_ text: String?) -> String? {
    guard let text, !text.isEmpty else { return nil }
    return text
  }

  static func joined(_ parts: [String?], _ separator: String = " · ") -> String {
    parts.compactMap(filled).joined(separator: separator)
  }

  // MARK: Times

  static func stamp(_ raw: String) -> String {
    raw.isEmpty ? "—" : ConversationTriggerFacts.stamp(raw, locale: chatLocale())
  }

  /// "in 5 min", "3 h ago", or the moment itself when it does not read as one.
  static func relative(_ raw: String) -> String {
    ConversationTriggerFacts.relative(raw, now: Date()) ?? stamp(raw)
  }

  static func wire(_ date: Date) -> String { date.formatted(.iso8601) }

  // MARK: Addresses

  /// A query value: unlike a path, it may hold no separator of its own.
  static func query(_ value: String) -> String {
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-._~")
    return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
  }

  static func segment(_ value: String) -> String { query(value) }

  static func trigger(_ id: String) -> String { "/admin/automations/triggers/" + segment(id) }
  static func batch(_ id: String) -> String { "/admin/automations/batch-jobs/" + segment(id) }
  static func document(_ id: String) -> String { "/knowledge-base?pageId=" + query(id) }

  // MARK: JSON

  /// A value as a request body takes it. Whole numbers stay whole.
  static func raw(_ value: ChatValue) -> Any {
    switch value {
    case .object(let fields): return fields.mapValues(raw)
    case .array(let items): return items.map(raw)
    case .string(let text): return text
    case .number(let number): return Int(exactly: number) ?? number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }

  static func body(_ value: ChatValue) -> [String: Any] {
    raw(value) as? [String: Any] ?? [:]
  }

  static func parse(_ text: String) -> ChatValue? {
    try? JSONDecoder().decode(ChatValue.self, from: Data(text.utf8))
  }

  /// JSON as a person reads and edits it.
  static func pretty(_ value: ChatValue) -> String {
    if case .string(let text) = value { return text }
    guard let data = try? JSONSerialization.data(
      withJSONObject: raw(value), options: [.prettyPrinted, .sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes]
    ) else { return "" }
    return String(decoding: data, as: UTF8.self)
  }

  static func isEmpty(_ value: ChatValue) -> Bool {
    switch value {
    case .null: return true
    case .object(let fields): return fields.isEmpty
    case .array(let items): return items.isEmpty
    default: return false
    }
  }

  static func fields(_ value: ChatValue) -> [String: ChatValue] {
    if case .object(let fields) = value { return fields }
    return [:]
  }

  /// The object with one field set, or taken out with nil.
  static func setting(_ value: ChatValue, _ key: String, _ next: ChatValue?) -> ChatValue {
    var fields = fields(value)
    fields[key] = next
    return .object(fields)
  }

  static func strings(_ value: ChatValue) -> [String] {
    value.items.compactMap { $0.text.isEmpty ? nil : $0.text }
  }

  static func toggled(_ list: [String], _ id: String, _ on: Bool) -> [String] {
    on ? (list.contains(id) ? list : list + [id]) : list.filter { $0 != id }
  }

  static func number(_ value: ChatValue) -> Double? {
    if case .number(let number) = value { return number }
    return nil
  }
}
