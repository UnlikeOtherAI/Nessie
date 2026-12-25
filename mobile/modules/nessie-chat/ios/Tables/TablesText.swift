import Foundation

// The words the tables screens show, from `Tables.xcstrings`. Its keys are the
// admin's own: `tables.json` and `tablesGrid.json` as they are, `tablesQuery.json`
// under `query.`, and `tablesTransfer.json` under `transfer.`.

/// Localized text with `{{placeholder}}` substitution.
func tablesText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Tables")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// A word named by a code the server sends: `tablesWord("refusals.", code)`.
func tablesWord(_ prefix: String, _ name: String, _ values: [String: String] = [:]) -> String {
  tablesText(prefix + name, values)
}

/// A word named by a code, in the form its count takes: `tablesWordCount("footer.choices.", …)`.
func tablesWordCount(
  _ prefix: String, _ name: String, _ count: Int, _ values: [String: String] = [:]
) -> String {
  tablesCount(prefix + name, count, values)
}

/// `key_one`, `key_few` or `key_other`, by the count and the reader's language, as i18next picks them on the web.
func tablesCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
  tablesPlural(key, tablesPluralForm(count), values)
}

/// One form of a plural key: the form asked for, else `other`, else the key without a suffix.
func tablesPlural(_ key: String, _ form: String, _ values: [String: String]) -> String {
  let suffixed = tablesText(key + "_" + form, values)
  if suffixed != key + "_" + form { return suffixed }
  let other = tablesText(key + "_other", values)
  if other != key + "_other" { return other }
  return tablesText(key, values)
}

/// Czech has a form of its own for two to four; every other language here has one and other.
func tablesPluralForm(_ count: Int) -> String {
  if count == 1 { return "one" }
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  return language == "cs" && (2...4).contains(count) ? "few" : "other"
}

/// Yes and No in the reader's language, as a Yes/No cell reads.
var tablesYesNo: (yes: String, no: String) { (tablesText("grid.yes"), tablesText("grid.no")) }

/// The fields a query can name: the live columns in their order, then the five every row has.
func tableQueryFields(_ detail: TableDetail) -> [String: TableQueryField] {
  var fields: [String: TableQueryField] = [:]
  for column in detail.liveColumns {
    fields[column.key] = TableQueryField(key: column.key, name: column.name, style: column.style, reserved: false)
  }
  for key in tableReservedKeys {
    fields[key] = TableQueryField(
      key: key, name: tablesWord("query.fields.", key), style: .reserved(key), reserved: true)
  }
  return fields
}

/// The fields a person picks from: the live columns, in order.
func tablePickableFields(_ detail: TableDetail) -> [TableQueryField] {
  detail.liveColumns.map { TableQueryField(key: $0.key, name: $0.name, style: $0.style, reserved: false) }
}

/// A field's name; its key when the field is gone.
func tableFieldName(_ key: String, _ fields: [String: TableQueryField]) -> String {
  fields[key]?.name ?? key
}

/// A cell's text, as the list and the row page show it.
func tableCell(_ style: TableCellStyle, _ value: TableCellValue) -> String {
  let words = tablesYesNo
  return tableFormatCell(style, value, locale: chatLocale(), yes: words.yes, noWord: words.no)
}

/// A count, "4,340", in the reader's own digits and separators.
func tableCount(_ count: Int) -> String {
  TableFormats.shared.count(count, locale: chatLocale())
}

/// A refusal as the API's one error envelope carries it (`tableRefusal`): the code beside the
/// message, the rest in `details`. A code the schema does not list is no table refusal.
func tablesRefusalRead(of error: Error) -> TableRefusalRead {
  let failure = error as? ChatFailure
  let details = failure?.details ?? .null
  return TableRefusalRead(
    code: failure.flatMap { TableRefusalCode(rawValue: $0.code) },
    status: failure?.status,
    path: details["path"].text.isEmpty ? nil : details["path"].text,
    count: details["count"] == .null ? nil : details["count"].count,
    examples: details["examples"] == .null ? nil : details["examples"].items.map(\.cell),
    alternatives: details["alternatives"] == .null ? nil : details["alternatives"].items.map(\.text),
    rowIds: details["rowIds"] == .null ? nil : details["rowIds"].items.map(\.text))
}

/// One translated sentence for a failed table request (`tableRefusalMessage`). A known code has its
/// own; a failure with no table code, the network or a sign-in that lapsed, says to try again.
/// `target` names the column a refused value was meant for, as `invalid_value_<target>` sentences do.
func tablesRefusalMessage(_ refusal: TableRefusalRead?, target: String? = nil) -> String {
  guard let code = refusal?.code else { return tablesText("refusals.generic") }
  let count = refusal?.count ?? 0
  let values = ["count": String(count), "alternatives": (refusal?.alternatives ?? []).joined(separator: ", ")]
  if code == .invalidValue, let target {
    let keyed = tablesWord("refusals.invalid_value_", target)
    if keyed != "refusals.invalid_value_" + target { return keyed }
  }
  return tablesCount("refusals." + code.rawValue, count, values)
}

/// The sentence for a refused value of a column, by its refusal code (`valueRefusalSentence`).
func tablesValueRefusal(_ code: String, style: TableCellStyle) -> String {
  let refusal = TableRefusalRead(code: TableRefusalCode(rawValue: code), status: nil)
  return tablesRefusalMessage(refusal, target: style.type.refusalTarget)
}

/// The sentence for the rows the list could not load: a slow read with nothing narrowed is worth trying again.
func tablesRowsFailure(_ refusal: TableRefusalRead?, narrowed: Bool) -> String {
  if refusal?.code == .queryTooSlow && !narrowed { return tablesText("refusals.query_too_slow_unnarrowed") }
  return tablesRefusalMessage(refusal)
}

/// Who did something, as a sentence names them: Nessie itself, or "Someone" when the name is gone.
func tablesActorName(_ actor: TableActor?) -> String {
  if actor?.kind == "system" { return tablesText("actors.system") }
  let name = actor?.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
  return name.isEmpty ? tablesText("actors.someone") : name
}

/// A refused row's refusal, as the sentence for it is read (`outcomeRefusalSentence`).
func tablesOutcomeRefusal(_ outcome: TableRowOutcome) -> TableRefusalRead? {
  guard let error = outcome.error else { return nil }
  return TableRefusalRead(
    code: TableRefusalCode(rawValue: error.code), status: 422, count: error.count, examples: error.examples,
    alternatives: error.alternatives, rowIds: error.rowIds)
}
