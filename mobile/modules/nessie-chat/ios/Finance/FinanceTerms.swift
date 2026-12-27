import NessieUI
import SwiftUI

struct FinanceTerms: View {
  /// Posted once the person has accepted. On an iPad the menu beside the page waits for it as well.
  static let accepted = Notification.Name("NessieFinanceTermsAccepted")

  let api: ChatAPI
  let document: ChatValue
  let path: String
  let decline: () -> Void
  @State private var checked = Set<String>()
  @State private var reachedEnd = false
  @State private var submitting = false
  @State private var failed = false
  private let checks = [
    "notFinancialService", "userResponsibleForVerificationAndFiling",
    "aiMakesMistakesHumanReviewRequired", "liabilityLimitsAccepted"
  ]

  static func valid(_ status: ChatValue, language: String) -> Bool {
    let doc = status["document"]
    guard case .flag = status["accepted"], !doc["version"].text.isEmpty,
      doc["version"] == status["currentVersion"], doc["language"].text == language,
      doc["contentSha256"] == status["termsContentSha256"], doc["contentSha256"].text.count == 64,
      !doc["topSummary"].text.isEmpty, !doc["clauses"].items.isEmpty,
      doc["clauses"].items.allSatisfy({ !$0["heading"].text.isEmpty && !$0["body"].text.isEmpty })
    else { return false }
    return !status["accepted"].yes || status["acceptedVersion"] == status["currentVersion"]
  }

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessiePageHeader(financeCopy("terms.heading"))
      NessieNotice(document["topSummary"].text, tone: .warning).nessiePageMargin()
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        Text(financeCopy("terms.versionBadge", ["version": document["version"].text])).nessieText(.heading, .ink)
        Text(financeCopy("terms.documentDigest", [
          "date": document["effectiveDate"].text, "hash": document["contentSha256"].text
        ])).nessieText(.footnote, .inkMuted)
        ForEach(document["clauses"].items, id: \.id) { clause in
          Text(verbatim: clause["heading"].text).nessieText(.labelStrong, .ink).accessibilityAddTraits(.isHeader)
          Text(verbatim: clause["body"].text).nessieText(.body, .ink)
        }
      }
      .nessiePageMargin()
      .onGeometryChange(for: Bool.self) { proxy in
        guard let bounds = proxy.bounds(of: .scrollView) else { return false }
        return proxy.size.height > 0 && bounds.maxY >= proxy.size.height
      } action: { visible in if visible { reachedEnd = true } }

      NessieSection(financeCopy("terms.acknowledgementsHeading")) {
        ForEach(checks, id: \.self) { key in
          NessieSwitchRow(financeCopy("terms.checks." + key), isOn: Binding(
            get: { checked.contains(key) },
            set: { if $0 { checked.insert(key) } else { checked.remove(key) } }
          ))
        }
      }.disabled(submitting)
      if failed { NessieErrorState(financeCopy("terms.submitError"), layout: .inline) }
      NessieButton(financeCopy("terms.acceptAndContinue"), variant: .primary, fullWidth: true,
                   isLoading: submitting, action: accept)
        .disabled(!reachedEnd || checked.count != checks.count || submitting).nessiePageMargin()
      NessieButton(financeCopy("terms.declineAndLeave"), fullWidth: true, action: decline)
        .disabled(submitting).nessiePageMargin()
    }
    .navigationTitle(financeCopy("terms.screenTitle"))
  }

  private func accept() {
    guard api.isActive, reachedEnd, checked == Set(checks), !submitting else { return }
    submitting = true
    failed = false
    let language = document["language"].text
    let payload: [String: Any] = [
      "termsVersion": document["version"].text, "termsLanguage": language,
      "termsContentSha256": document["contentSha256"].text, "uiLocale": chatLocale().identifier,
      "clientTimezone": TimeZone.current.identifier, "surface": "api", "pageUrl": path,
      "scrolledToEnd": true, "clientMetadata": ["termsLanguage": language, "scrolledToEnd": true] as [String: Any],
      "acknowledgements": Dictionary(uniqueKeysWithValues: checks.map { ($0, true) })
    ]
    Task {
      defer { submitting = false }
      do {
        try await api.get("/api/v1/finance/terms/accept", "POST", payload)
        if api.isActive { NotificationCenter.default.post(name: Self.accepted, object: nil) }
      } catch { failed = true }
    }
  }
}
