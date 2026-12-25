import NessieUI
import SwiftUI

/// Where a number can come from. Each country says what its numbers do and whether the business qualifies.
struct OrgPhoneCountries: View {
  private static let page = 6

  let session: AdminSession
  let countries: [String]
  let country: String
  /// The business that applies, when it is known: its addresses decide where it qualifies.
  let applicant: ChatValue?
  let choose: (String) -> Void
  @State private var query = ""
  @State private var all = false
  @State private var wanted = Self.page
  @State private var attempt = 0
  @State private var shown: [String] = []
  @State private var checking = true
  @State private var choices: [String: ChatValue] = [:]
  @State private var failed: Set<String> = []

  var body: some View {
    let named = matches
    let listed = offered(shown.filter(Set(named).contains))
    let unconfirmed = shown.contains { failed.contains($0) || choices[$0]?["incomplete"].yes == true }
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSearchField(text: $query, placeholder: adminText("sms.countryPicker.search")).nessiePageMargin()
      NessieSection { NessieSwitchRow(adminText("sms.countryPicker.showAll"), isOn: $all) }
      if !listed.isEmpty {
        NessieSection {
          ForEach(listed, id: \.self) { code in
            NessieListRow(
              OrgPhones.country(code), subtitle: detail(code), accessory: code == country ? .check : .none,
              subtitleLines: 3
            ) { choose(code) }
          }
        }
      } else if !checking {
        NessieEmptyState(
          unconfirmed ? adminText("sms.countryPicker.unconfirmed") : adminText("sms.countryPicker.empty"),
          icon: .globe)
      }
      if checking {
        NessieSpinner(adminText("sms.countryPicker.checking")).frame(maxWidth: .infinity)
      } else {
        if shown.contains(where: failed.contains) {
          OrgButton(title: adminText("common.retry")) {
            failed = []
            attempt += 1
          }
        }
        if shown.count < named.count {
          NessieLoadMore(.more, title: adminText("sms.countryPicker.more")) { wanted += Self.page }
        }
      }
    }
    .onChange(of: query) { wanted = Self.page }
    .onChange(of: all) { wanted = Self.page }
    .task(id: "\(query)|\(all)|\(wanted)|\(attempt)") { await search(named) }
  }

  private static func folded(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespaces).folding(
      options: [.caseInsensitive, .diacriticInsensitive], locale: chatLocale())
  }

  /// The countries the search names, the chosen or exactly typed one first.
  private var matches: [String] {
    let term = Self.folded(query)
    let first = term.isEmpty ? country : term.uppercased()
    let named = countries.map { ($0, OrgPhones.country($0)) }
      .filter { term.isEmpty || $0.0.lowercased().hasPrefix(term) || Self.folded($0.1).contains(term) }
      .sorted { $0.1.localizedCompare($1.1) == .orderedAscending }.map(\.0)
    return named.filter { $0 == first } + named.filter { $0 != first }
  }

  private func offered(_ codes: [String]) -> [String] {
    codes.filter { all || !features($0).isEmpty }
  }

  /// Reads on, two countries at a time, until enough of them can be offered.
  @MainActor private func search(_ matches: [String]) async {
    checking = true
    var count = 0
    while count < matches.count, offered(Array(matches.prefix(count))).count < wanted {
      count = min(count + 2, matches.count)
      let missing = matches.prefix(count).suffix(2).filter { choices[$0] == nil && !failed.contains($0) }
      async let one: Void = read(missing.first)
      async let two: Void = read(missing.count > 1 ? missing.last : nil)
      _ = await (one, two)
      guard !Task.isCancelled else { return }
      shown = Array(matches.prefix(count))
    }
    if matches.isEmpty { shown = [] }
    checking = false
  }

  @MainActor private func read(_ code: String?) async {
    guard let code else { return }
    let answer = try? await session.get(OrgPhones.base + "countries/" + adminSegment(code) + "/choices")
    guard !Task.isCancelled else { return }
    if let answer { choices[code] = answer } else { failed.insert(code) }
  }

  /// What this business can get there. An address rule that depends on the area cannot be promised here.
  private func features(_ code: String) -> [String] {
    guard let choice = choices[code] else { return [] }
    let addresses = applicant?["addresses"].items ?? []
    let domestic = applicant?["country"].text == code
      || addresses.contains { $0["state"].text == "ready" && $0["country"].text == code }
    let types = choice["types"].items.filter { type in
      let policy = type["addressPolicy"].text
      return all || policy == "worldwide" || (policy == "domestic" && domestic)
    }
    let kinds = Set(types.map { $0["numberType"].text })
    var found: [String] = []
    if types.contains(where: { $0["voice"].yes }) { found.append(adminText("sms.countryPicker.calls")) }
    if types.contains(where: { $0["sms"].yes }) { found.append(adminText("sms.countryPicker.sms")) }
    if kinds.contains("mobile") { found.append(adminText("sms.countryPicker.mobile")) }
    if kinds.contains("local") { found.append(adminText("sms.countryPicker.local")) }
    if kinds.contains("national") { found.append(adminText("sms.countryPicker.national")) }
    if kinds.contains("toll-free") { found.append(adminText("sms.countryPicker.tollFree")) }
    return found
  }

  private func detail(_ code: String) -> String {
    let known = features(code)
    var parts = known.isEmpty ? [] : [known.joined(separator: ", ")]
    if failed.contains(code) || choices[code]?["incomplete"].yes == true {
      parts.append(adminText("sms.countryPicker.unconfirmed"))
    } else if known.isEmpty {
      parts.append(adminText("sms.noInventory"))
    }
    return parts.joined(separator: " · ")
  }
}
