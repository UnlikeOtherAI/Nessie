import NessieUI
import SwiftUI

/// What a number can be used for, among the numbers on offer.
struct OrgPhoneChoice {
  /// The use chosen, or the widest one on offer.
  let use: String?
  let uses: [String]
  let numbers: [ChatValue]

  init(_ offered: [ChatValue], preferring wished: String? = nil) {
    let kinds = offered.map(Self.use)
    let present = ["callsAndTexts", "voiceTextsOnly", "voiceOnly"].filter { kinds.contains($0) }
    let chosen = present.first { $0 == wished } ?? present.first
    uses = present
    use = chosen
    numbers = chosen == nil ? [] : offered.filter { Self.use($0) == chosen }
  }

  private static func use(_ number: ChatValue) -> String {
    let calls = number["voice"].yes
    if number["sms"].yes { return calls ? "callsAndTexts" : "voiceTextsOnly" }
    return calls ? "voiceOnly" : ""
  }
}

/// Where adding a number has got to.
struct OrgPhoneFlow {
  var country: String
  var application: String
  var step: String
  /// Payments begun for the numbers chosen.
  var operations: [String]
  var business: String?
  var type: String?
  var use: String?

  init(_ query: [String: String]) {
    country = query["country"] ?? ""
    application = query["application"] ?? ""
    step = query["step"] ?? "country"
    operations = (query["operation"] ?? "").split(separator: ",").map(String.init)
    business = query["business"]
  }

  /// Where an application picks up again.
  static func resume(_ status: String) -> String {
    if status == "approved" { return "chooseNumber" }
    return ["", "draft", "rejected"].contains(status) ? "requirements" : "review"
  }
}

/// Adding a phone number: a country, the business that applies, its application, then the number itself.
struct OrgPhoneWizard: View {
  let session: AdminSession

  var body: some View {
    // Pulling down would put the form away; the directory is read again every ten seconds.
    OrgScreen(session: session, title: adminText("sms.addNumber"), refreshes: false) {
      OrgPhoneAdmin(session: session) { desk in
        OrgLoaded(
          session: session, path: OrgPhones.base + "countries", failure: adminText("sms.loadFailed")
        ) { answer, _ in
          OrgPhoneSetup(desk: desk, countries: answer["data"].items.map { $0["country"].text })
        }
      }
    }
  }
}

private struct OrgPhoneSetup: View {
  let desk: OrgPhoneDesk
  let countries: [String]
  @StateObject private var action = OrgAction()
  @State private var flow: OrgPhoneFlow
  /// The numbers on offer in the country, read once per country.
  @State private var offers: ChatValue?
  @State private var unread = false
  @State private var attempt = 0

  init(desk: OrgPhoneDesk, countries: [String]) {
    self.desk = desk
    self.countries = countries
    _flow = State(initialValue: OrgPhoneFlow(desk.session.query))
  }

  private var application: ChatValue? {
    desk.application(flow.application).flatMap { $0["country"].text == flow.country ? $0 : nil }
  }
  private var business: ChatValue? { application.flatMap { desk.business($0["businessId"].text) } }
  private var usable: [ChatValue] { desk.businesses.filter { !$0["archived"].yes && !$0["name"].text.isEmpty } }

  private var stock: [ChatValue] { offers?["numbers"].items ?? [] }
  private var choice: OrgPhoneChoice {
    if flow.use == nil, flow.step == "chooseNumber", let application {
      let own = stock.filter { $0["numberType"] == application["numberType"] }
      return OrgPhoneChoice(stock, preferring: OrgPhoneChoice(own).use)
    }
    return OrgPhoneChoice(stock, preferring: flow.use)
  }
  private var types: [String] {
    let offered = Set(choice.numbers.map { $0["numberType"].text })
    return ["mobile", "local", "national", "toll-free"].filter(offered.contains)
  }
  private var type: String? {
    let wished = flow.type ?? application?["numberType"].text ?? ""
    return types.contains(wished) ? wished : types.first
  }

  private var step: String {
    guard let application else { return flow.step }
    if flow.step == "chooseNumber", application["status"].text != "approved" { return "review" }
    if flow.step == "verification", application["verification"]["state"].text == "not-required" {
      return "requirements"
    }
    return flow.step
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !["country", "business"].contains(step), !flow.country.isEmpty { heading }
      OrgProblem(action: action)
      switch step {
      case "country": country
      case "business":
        OrgPhoneBusiness(
          businesses: usable, chosen: business.map { $0["name"].text.isEmpty ? "new" : $0.id } ?? approvedBusiness,
          busy: action.busy, back: { move(application.map { OrgPhoneFlow.resume($0["status"].text) } ?? "country") }
        ) { start($0 == "new" ? nil : $0, application?["numberType"].text ?? type) }
      default:
        if let application, let business {
          chosen(application, business)
        } else {
          OrgNote(adminText("sms.notFound"), tone: .warning)
          OrgButton(title: adminText("sms.back")) { move("country") }
        }
      }
    }
    .task(id: "\(flow.country)|\(attempt)") { await readOffers() }
  }

  /// The business whose application for this kind of number is already approved, when there is just one.
  private var approvedBusiness: String {
    let approved = desk.applications.filter { row in
      row["country"].text == flow.country && row["status"].text == "approved" && row["numberType"].text == type
        && usable.contains { $0.id == row["businessId"].text }
    }
    return approved.count == 1 ? approved[0]["businessId"].text : ""
  }

  private var heading: some View {
    let name = business?["name"].text ?? ""
    return NessieSection {
      NessieListRow(
        OrgPhones.country(flow.country), subtitle: application.map { OrgPhones.rental($0["numberType"].text) },
        leading: .icon(.phone, tone: .accent), isEmphasized: true)
      if !name.isEmpty {
        NessieListRow(
          adminText("sms.applyingAs", ["business": name]), accessory: .value(adminText("sms.change"))
        ) { move("business") }
      }
    }
  }

  private func move(_ next: String) {
    // A refusal belongs to the step it was pressed on.
    action.reset()
    flow.step = next
  }

  @ViewBuilder private func chosen(_ application: ChatValue, _ business: ChatValue) -> some View {
    if step == "chooseNumber" {
      let paying = !flow.operations.isEmpty || isPaying(application)
      if !paying, !unread, offers == nil {
        NessieSpinner().frame(maxWidth: .infinity)
      } else if !paying, let type, type != application["numberType"].text {
        offerings
        OrgPhoneEligibility(
          desk: desk, country: flow.country, type: type, applicant: business, approval: approval(business.id),
          busy: action.busy
        ) { start(business.id, type) }
        OrgButton(title: adminText("sms.back")) { move("country") }
      } else {
        // One place in the page whether or not a payment is running, so a purchase under way keeps its state.
        if !paying, type != nil { offerings }
        purchase(application, business, offered: paying || type == nil ? nil : choice.use)
      }
    } else {
      OrgPhoneSteps(
        desk: desk, application: application, business: business, step: step, move: move, back: { back(application) },
        done: { desk.session.back() }
      )
      .id(application.id)
    }
  }

  private func back(_ application: ChatValue) {
    let checks = application["verification"]["state"].text != "not-required"
    switch step {
    case "requirements": move(usable.count > 1 ? "business" : "country")
    case "review" where checks: move("verification")
    default: move("requirements")
    }
  }

  private func purchase(_ application: ChatValue, _ business: ChatValue, offered: String?) -> some View {
    OrgPhonePurchase(
      desk: desk, application: application, business: business, requestedUse: offered, operations: $flow.operations
    ) { move("country") }
    .id(application.id)
  }

  private func isPaying(_ application: ChatValue) -> Bool {
    desk.numbers.contains {
      $0["applicationId"].text == application.id && $0["operation"]["kind"].text == "acquire"
        && !["cancelled", "succeeded", "failed"].contains($0["operation"]["state"].text)
    }
  }

  private func approval(_ business: String?) -> ChatValue? {
    desk.applications.first {
      $0["country"].text == flow.country && $0["numberType"].text == type && $0["businessId"].text == business
        && $0["status"].text != "cancelled"
    }
  }

  // MARK: The country

  private var applicantID: String {
    flow.business ?? business?.id ?? (usable.count == 1 ? usable[0].id : "")
  }
  private var applicant: ChatValue? { usable.first { $0.id == applicantID } }

  @ViewBuilder private var country: some View {
    OrgPhoneCountryRow(
      session: desk.session, countries: countries, country: flow.country, applicant: applicant
    ) {
      flow.country = $0
      flow.application = ""
      flow.operations = []
      flow.type = nil
      flow.use = nil
      action.reset()
    }
    if !usable.isEmpty {
      OrgBusinessSelect(businesses: usable, chosen: applicantID) { flow.business = $0 }
    }
    if !flow.country.isEmpty {
      if unread {
        NessieErrorState(adminText("sms.loadFailed"), layout: .inline) { attempt += 1 }
      } else if offers == nil {
        NessieSpinner().frame(maxWidth: .infinity)
      } else {
        offerings
        if let type {
          OrgPhoneEligibility(
            desk: desk, country: flow.country, type: type, applicant: applicant, approval: approval(applicantID),
            busy: action.busy || (!usable.isEmpty && applicant == nil && applicantID != "new")
          ) { start(applicant?.id, type) }
        }
      }
    }
  }

  @ViewBuilder private var offerings: some View {
    let choice = self.choice
    OrgPhoneUse(choice: choice, unconfirmed: stock.contains { $0["voice"] == .null }) { flow.use = $0 }
    if choice.uses.count == 2, !choice.uses.contains("callsAndTexts") { OrgNote(adminText("sms.separateNumbers")) }
    if offers?["incomplete"].yes == true {
      OrgNote(adminText("sms.inventoryIncomplete"), tone: .warning)
    } else if choice.uses.isEmpty {
      NessieEmptyState(adminText("sms.noInventory"), icon: .phone)
    }
    if let type {
      let matching = choice.numbers.filter { $0["numberType"].text == type }
      OrgSelect(
        label: adminText("sms.numberType"), value: type, options: types.map { NessieOption($0, OrgPhones.rental($0)) }
      ) { flow.type = $0 }
      if step == "country", !matching.isEmpty {
        NessieSection(
          adminText("sms.previewNumbers"),
          footer: adminText(
            "sms.numberPreview", ["shown": String(min(3, matching.count)), "found": String(matching.count)])
        ) {
          ForEach(matching.prefix(3), id: \.self) { NessieListRow($0["number"].text, leading: .icon(.phone)) }
        }
      }
    }
  }

  @MainActor private func readOffers() async {
    offers = nil
    unread = false
    guard !flow.country.isEmpty else { return }
    do {
      offers = try await desk.session.get(OrgPhones.base + "countries/" + adminSegment(flow.country) + "/numbers")
    } catch {
      if !Task.isCancelled { unread = true }
    }
  }

  /// Goes on with the business's application for this country, or begins one. nil is a new business.
  private func start(_ businessID: String?, _ numberType: String?) {
    guard let numberType else { return }
    let existing = desk.applications.first { row in
      guard row["country"].text == flow.country, row["numberType"].text == numberType,
        row["status"].text != "cancelled"
      else { return false }
      if let businessID { return row["businessId"].text == businessID }
      return row["status"].text == "draft"
        && desk.business(row["businessId"].text).map { $0["name"].text.isEmpty } == true
    }
    if let existing { return begin(existing.id, existing["status"].text) }
    var body: [String: Any] = ["country": flow.country, "numberType": numberType]
    if let businessID { body["businessId"] = businessID } else { body["newBusiness"] = true }
    action.run(message: { OrgPhones.message(desk.session, $0) }) {
      let made = try await desk.act("applications", body)
      if !made.id.isEmpty { begin(made.id, made["state"].text) }
    }
  }

  private func begin(_ id: String, _ status: String) {
    flow.application = id
    flow.operations = []
    flow.step = OrgPhoneFlow.resume(status)
  }
}

private struct OrgPhoneCountryRow: View {
  let session: AdminSession
  let countries: [String]
  let country: String
  let applicant: ChatValue?
  let choose: (String) -> Void
  @State private var picking = false

  var body: some View {
    NessieSection(footer: adminText("sms.countryExplanation") + "\n" + adminText("sms.help.wizard")) {
      NessieListRow(
        adminText("sms.chooseCountry"),
        subtitle: country.isEmpty ? adminText("sms.selectCountry") : OrgPhones.country(country),
        leading: .icon(.globe), accessory: .chevron
      ) { picking = true }
    }
    .nessieSheet(adminText("sms.chooseCountry"), isPresented: $picking, size: .large) {
      OrgPhoneCountries(session: session, countries: countries, country: country, applicant: applicant) {
        picking = false
        if $0 != country { choose($0) }
      }
    }
  }
}

/// Which business applies. `new` starts one.
private struct OrgBusinessSelect: View {
  let businesses: [ChatValue]
  let chosen: String
  let choose: (String) -> Void

  var body: some View {
    NessieSection {
      OrgPickRow(
        label: adminText("sms.legalBusiness"), value: chosen, empty: adminText("sms.selectBusiness"),
        options: businesses.map { row in
          let place = row["country"].text
          return NessieOption(row.id, row["name"].text, detail: place.isEmpty ? nil : OrgPhones.country(place))
        } + [NessieOption("new", adminText("sms.createNewBusiness"), icon: .plus)],
        choose: choose)
    }
  }
}

private struct OrgPhoneBusiness: View {
  let businesses: [ChatValue]
  let busy: Bool
  let back: () -> Void
  let next: (String) -> Void
  @State private var chosen: String

  init(
    businesses: [ChatValue], chosen: String, busy: Bool, back: @escaping () -> Void, next: @escaping (String) -> Void
  ) {
    self.businesses = businesses
    self.busy = busy
    self.back = back
    self.next = next
    _chosen = State(initialValue: chosen)
  }

  var body: some View {
    OrgBusinessSelect(businesses: businesses, chosen: chosen) { chosen = $0 }
    OrgButton(title: adminText("sms.next"), primary: true, loading: busy, disabled: chosen.isEmpty) { next(chosen) }
    OrgButton(title: adminText("sms.back"), disabled: busy, run: back)
  }
}

/// Calls, texts or both. A single use on offer is stated rather than asked.
struct OrgPhoneUse: View {
  let choice: OrgPhoneChoice
  /// Some number did not say whether it takes calls.
  let unconfirmed: Bool
  let choose: (String) -> Void

  var body: some View {
    if let use = choice.use {
      if choice.uses.count == 1 {
        OrgNote(only(use))
      } else {
        OrgSelect(
          label: adminText("sms.numberUse"), value: use, options: choice.uses.map { NessieOption($0, title($0)) },
          choose: choose)
      }
    }
  }

  private func title(_ use: String) -> String {
    switch use {
    case "callsAndTexts": return adminText("sms.callsAndTexts")
    case "voiceOnly": return adminText("sms.voiceOnly")
    default: return unconfirmed ? adminText("sms.texts") : adminText("sms.voiceTextsOnly")
    }
  }

  private func only(_ use: String) -> String {
    switch use {
    case "callsAndTexts": return adminText("sms.numbersSupportCallsAndTexts")
    case "voiceOnly": return adminText("sms.numbersSupportCalls")
    default: return unconfirmed ? adminText("sms.callsUnconfirmed") : adminText("sms.numbersSupportTexts")
    }
  }
}

/// What a country asks of the business for one kind of number, and Next when it can be applied for.
private struct OrgPhoneEligibility: View {
  let desk: OrgPhoneDesk
  let country: String
  let type: String
  let applicant: ChatValue?
  let approval: ChatValue?
  let busy: Bool
  let next: () -> Void

  var body: some View {
    OrgLoaded(
      session: desk.session, path: OrgPhones.base + "countries/" + adminSegment(country) + "?numberType=" + type,
      failure: adminText("sms.loadFailed")
    ) { answer, _ in
      let rules = answer["data"]
      let documents = rules["requirements"].items.filter { $0["type"].text == "document" }
      let state = status(rules)
      NessieSection(adminText("sms.requirements")) {
        NessieListRow(OrgPhones.status(state), subtitle: address(rules, state), subtitleLines: 4)
        ForEach(documents, id: \.self) { row in
          let hint = row["hint"].text
          NessieListRow(
            OrgPhoneForm.document(row), subtitle: hint.isEmpty ? nil : hint, leading: .icon(.file), subtitleLines: 4)
        }
        if !rules["source"].text.isEmpty {
          NessieListRow(
            adminText("sms.countryRequirements"), leading: .icon(.externalLink), accessory: .chevron
          ) { desk.session.openExternal(rules["source"].text) }
        }
      }
      OrgButton(
        title: adminText("sms.next"), primary: true,
        disabled: busy || ["unknown", "unavailable"].contains(rules["state"].text), run: next)
    }
  }

  private func status(_ rules: ChatValue) -> String {
    guard let approval else { return rules["state"].text }
    let expired = OrgFormat.date(approval["validUntil"].text).map { $0 <= Date() } ?? false
    return approval["status"].text == "approved" && expired ? "expired" : approval["status"].text
  }

  /// Whether the business's address fits this country's rule.
  private func address(_ rules: ChatValue, _ status: String) -> String? {
    let own = applicant?["country"].text ?? ""
    let places = (applicant?["addresses"].items ?? []).filter { $0["state"].text == "ready" }
      .map { $0["country"].text } + [own]
    let named = ["country": OrgPhones.country(country)]
    switch rules["addressPolicy"].text {
    case "domestic":
      let abroad = !own.isEmpty && !places.contains(country)
      return abroad ? adminText("sms.needDomesticAddress", named) : adminText("sms.domesticAddressRule", named)
    case "worldwide":
      return own.isEmpty
        ? adminText("sms.worldwideBusinessAddress")
        : adminText("sms.addressCountryAccepted", ["country": OrgPhones.country(own)])
    case "locality": return adminText("sms.areaAddressRequired")
    default: return status == "approved" ? nil : adminText("sms.unknownAddressRule")
    }
  }
}
