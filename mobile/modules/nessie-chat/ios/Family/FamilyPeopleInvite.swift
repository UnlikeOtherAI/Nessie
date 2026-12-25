import NessieUI
import SwiftUI

/// The two invitations a parent sends: another grown-up (or parent), and a child.
enum FamilyInviteKind: String, Identifiable {
  case grownUp, child
  var id: String { rawValue }
}

/// A whole address has something either side of one `@` and a dot in its domain; the server has
/// the last word.
func familyEmailProblem(_ email: String) -> String? {
  let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
  if address.isEmpty { return familyHouseText("parents.invite.emailRequired") }
  let parts = address.split(separator: "@", omittingEmptySubsequences: false)
  let whole = parts.count == 2 && !parts[0].isEmpty && parts[1].contains(".")
    && !parts[1].hasPrefix(".") && !parts[1].hasSuffix(".") && !address.contains(" ")
  return whole ? nil : familyHouseText("parents.invite.emailInvalid")
}

/// The wording the billing service writes its amounts in.
func familyBillingLocale() -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  guard language == "en" else { return ["cs", "de", "es", "fr", "it"].contains(language) ? language : "en-GB" }
  return chatLocale().region?.identifier == "US" ? "en-US" : "en-GB"
}

/// What one more seat costs, when the billing display model says so for a per-seat plan. Nil for
/// anyone who may not see billing and for any other plan: the sentence is then said without it.
func familySeatPrice(_ api: ChatAPI) async -> String? {
  do {
    let path = "/api/v1/billing-platform/billing/overview?locale=" + familyBillingLocale()
    let section = try await api.get(path, forceNetwork: true)["sections"]["subscription"]
    guard section["state"].text == "confirmed" else { return nil }
    let monthly = section["data"]["plan"]["monthly_subscription"]
    guard monthly["charge_basis"].text == "per_seat", monthly["amount_role"].text == "per_seat_unit",
      !monthly["display"].text.isEmpty
    else { return nil }
    return monthly["display"].text
  } catch {
    // The price is an addition to the sentence; the invitation does not wait for it.
    return nil
  }
}

struct FamilyInviteSheet: ViewModifier {
  let api: ChatAPI
  @Binding var kind: FamilyInviteKind?
  /// The grown-ups in the family and invited, for the seat notice.
  let grownUps: Int
  /// Setup opens the grown-up form on "A parent": the first one invited is usually the other parent.
  var initialParent = false
  let sent: () -> Void

  @State private var name = ""
  @State private var email = ""
  @State private var parent = false
  @State private var ageBand = ""
  @State private var nameProblem: String?
  @State private var emailProblem: String?
  @State private var problem: String?
  @State private var busy = false
  @State private var price: String?

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    familyHouseText("parents." + key, values)
  }

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        word(kind == .child ? "child.title" : "invite.title"),
        isPresented: Binding(get: { kind != nil }, set: { if !$0 { kind = nil } }), size: .large,
        confirm: NessieSheetAction(
          word(kind == .child ? "child.send" : "invite.send"), disabled: busy, isLoading: busy
        ) { send() }
      ) { fields }
      .onChange(of: kind) { _, next in if next != nil { reset() } }
  }

  @ViewBuilder private var fields: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let problem { NessieNotice(problem, tone: .danger) }
      if kind == .child {
        NessieFormField(word("child.name"), isRequired: true, error: nameProblem) {
          NessieTextField(word("child.name"), text: $name, hasError: nameProblem != nil)
        }
        address(help: word("child.emailHint"))
        NessieFormField(
          familyHomeText("shell.supervision.ageBand"), help: familyHomeText("shell.supervision.ageBandHint")
        ) {
          NessieSelect(
            familyHomeText("shell.supervision.ageBand"), selection: $ageBand,
            options: [NessieOption("", familyHomeText("shell.supervision.ageBandNone"))]
              + familyAgeBands.map { NessieOption($0, familyAgeBandName($0)) })
        }
        NessieNotice(word("child.notice", ["name": trimmed(name).isEmpty ? word("child.them") : trimmed(name)]))
      } else {
        NessieFormField(word("invite.who")) {
          VStack(spacing: NessieSpace.s0) {
            role(true, "parent")
            role(false, "grown-up")
          }
        }
        address(help: nil)
        NessieFormField(word("invite.nameOptional")) {
          NessieTextField(word("invite.nameOptional"), text: $name)
        }
        NessieNotice(seatLine)
          .task { price = await familySeatPrice(api) }
      }
    }
    .padding(NessieSpace.s16)
  }

  private var seatLine: String {
    if grownUps < familyIncludedGrownUps { return word("seat.included") }
    if let price { return word("seat.paidWithPrice", ["price": price]) }
    return word("seat.paid")
  }

  private func address(help: String?) -> some View {
    NessieFormField(word("invite.email"), isRequired: true, help: help, error: emailProblem) {
      NessieTextField(word("invite.email"), text: $email, hasError: emailProblem != nil)
        .keyboardType(.emailAddress)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
  }

  private func role(_ value: Bool, _ key: String) -> some View {
    NessieChoiceRow(
      word("invite.roles." + key + ".label"), detail: word("invite.roles." + key + ".hint"),
      isSelected: parent == value
    ) { parent = value }
  }

  private func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func reset() {
    name = ""
    email = ""
    parent = initialParent
    ageBand = ""
    nameProblem = nil
    emailProblem = nil
    problem = nil
  }

  private func send() {
    guard !busy, let kind else { return }
    nameProblem = kind == .child && trimmed(name).isEmpty ? word("child.nameRequired") : nil
    emailProblem = familyEmailProblem(email)
    guard nameProblem == nil, emailProblem == nil else { return }
    var body: [String: Any] = ["email": trimmed(email)]
    if !trimmed(name).isEmpty { body["name"] = String(trimmed(name).prefix(120)) }
    if kind == .child {
      body["supervision"] = ["ageBand": ageBand.isEmpty ? NSNull() : ageBand as Any]
    } else if parent {
      body["teamRole"] = "admin"
    }
    busy = true
    problem = nil
    Task { @MainActor in
      defer { busy = false }
      do {
        try await api.get(FamilyParentsAPI.invitationsPath(api), "POST", body)
        guard api.isActive else { return }
        self.kind = nil
        sent()
      } catch {
        guard api.isActive else { return }
        // An address the server will not take is said at its field, not above the form.
        if let failure = error as? ChatFailure, failure.details["fieldErrors"]["email"] != .null {
          emailProblem = familyHouseText("forms.invalidField")
        } else {
          problem = familyRefusalText(error, familyHouseText("forms.actionFailed"))
        }
      }
    }
  }
}
