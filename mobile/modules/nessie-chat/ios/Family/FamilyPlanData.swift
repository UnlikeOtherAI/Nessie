import Foundation
import NessieUI

/// The billing page's own words, kept under `billing.` in `Family.xcstrings`.
func familyBillingText(_ key: String, _ values: [String: String] = [:]) -> String {
  familyText("billing." + key, values)
}

/// A refusal the billing service names is said in its own words; anything else is the page's one line.
func familyBillingError(_ error: Error) -> String {
  let code = (error as? ChatFailure)?.code ?? ""
  let key = "billing.errors." + code
  let known = familyText(key)
  if !code.isEmpty, known != key { return known }
  return familyRefusalText(error, familyBillingText("statement.actionError"))
}

/// Options that were shown are no longer the ones on offer: the plan is read again.
func familyBillingStale(_ error: Error) -> Bool {
  ["BILLING_CONTEXT_REQUIRED", "BILLING_CONTEXT_STALE", "BILLING_CONTEXT_INVALID"]
    .contains((error as? ChatFailure)?.code ?? "")
}

func familyBillingTime(_ text: String) -> String {
  guard let date = FamilyDay.instant(text) else { return text }
  return date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
}

/// The wording the billing service writes its amounts in.
func familyBillingLocale() -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  guard language == "en" else { return ["cs", "de", "es", "fr", "it"].contains(language) ? language : "en-GB" }
  return chatLocale().region?.identifier == "US" ? "en-US" : "en-GB"
}

enum FamilyPlanAPI {
  static let base = "/api/v1/billing-platform/billing"

  static func localised(_ path: String) -> String {
    base + path + (path.contains("?") ? "&" : "?") + "locale=" + familyBillingLocale()
  }

  /// The body a billing action sends back: the context the service wrote into the action, if any.
  static func context(_ action: ChatValue) -> [String: Any] {
    let context = action["request"]["body"]["billing_context"].text
    return context.isEmpty ? [:] : ["billing_context": context]
  }
}

/// Money is read from the server every time and never painted from a kept copy.
@MainActor
final class FamilyPlanStore: ObservableObject {
  @Published var capability: NessieLoadPhase<Bool> = .loading
  @Published var overview: NessieLoadPhase<ChatValue> = .loading
  @Published var addons: NessieLoadPhase<ChatValue> = .loading

  let api: ChatAPI

  init(api: ChatAPI) { self.api = api }

  func load() async {
    do {
      let answer = try await api.get(FamilyPlanAPI.base + "/capability", forceNetwork: true)
      guard api.isActive else { return }
      let manages = answer["canManageBilling"].yes
      capability = .loaded(manages)
      if manages {
        await loadOverview()
      } else {
        overview = .loading
        addons = .loading
      }
    } catch {
      guard api.isActive else { return }
      if case .loaded = capability, !DocsAPI.withdrawn(error) { return }
      overview = .loading
      addons = .loading
      capability = .failed(familyText("parents.plan.unavailable"))
    }
  }

  private func loadOverview() async {
    do {
      let answer = try await api.get(FamilyPlanAPI.localised("/overview"), forceNetwork: true)
      guard api.isActive else { return }
      overview = .loaded(answer)
      await loadAddons(answer["financial_scope"])
    } catch {
      guard api.isActive else { return }
      if case .loaded = overview, !DocsAPI.withdrawn(error) { return }
      addons = .loading
      overview = .failed(familyBillingText("overview.unavailable"))
    }
  }

  private func loadAddons(_ scope: ChatValue) async {
    let path = docsQuery("/recurring-addons", [
      "billing_epoch": scope["epoch"].text,
      "billing_mode": scope["mode"].text,
      "billing_organisation_id": scope["organisation_id"].text,
      "billing_revision": String(Int(scope["revision"].familyNumber ?? 0))
    ])
    do {
      let answer = try await api.get(FamilyPlanAPI.localised(path), forceNetwork: true)
      guard api.isActive else { return }
      addons = .loaded(answer)
    } catch {
      guard api.isActive else { return }
      if case .loaded = addons, !DocsAPI.withdrawn(error) { return }
      addons = .failed(familyBillingText("addons.unavailable"))
    }
  }
}
