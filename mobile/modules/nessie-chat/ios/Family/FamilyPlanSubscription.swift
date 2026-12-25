import NessieUI
import SwiftUI

/// The plan and its one action in an App Store app, cancelling.
struct FamilyPlanSubscription: View {
  let api: ChatAPI
  let plan: ChatValue
  let changed: () -> Void

  @State private var preview: ChatValue?
  @State private var confirmation: ChatValue?
  @State private var choice = ""
  @State private var busy = false
  @State private var problem: String?

  private var cancels: [ChatValue] { plan["actions"].items.filter { $0.id == "cancel" } }

  var body: some View {
    NessieSection(familyBillingText("statement.yourPlan")) {
      let monthly = plan["plan"]["monthly_subscription"]
      let status = plan["subscription"]["display_status"].text
      NessieListRow(
        plan["plan"]["display_name"].text,
        subtitle: familyDetails(
          familyBillingText(
            monthly["amount_role"].text == "per_seat_unit" ? "statement.planTermsPerSeat" : "statement.planTerms",
            ["monthly": monthly["display"].text]),
          status.isEmpty ? familyBillingText("statement.notSubscribed") : status),
        subtitleLines: 4)
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        ForEach(cancels, id: \.id) { action in
          NessieButton(action["label"].text, isLoading: busy && preview == nil) {
            Task { await open(action) }
          }
          .disabled(!action["enabled"].yes || busy)
          if !action["enabled"].yes, !action["disabled_reason"].text.isEmpty {
            Text(action["disabled_reason"].text).nessieText(.footnote, .inkMuted)
          }
        }
        if let problem, preview == nil { Text(problem).nessieText(.footnote, .danger) }
      }
      .nessiePageMargin()
    }
    .nessieSheet(
      confirmation?["title"].text ?? preview?["title"].text ?? familyBillingText("cancellation.subscription"),
      isPresented: Binding(get: { preview != nil }, set: { if !$0 { close() } }),
      size: .large, confirm: confirmAction
    ) {
      if let confirmation {
        confirmed(confirmation)
      } else if let preview {
        choices(preview)
      }
    }
  }

  private var confirmAction: NessieSheetAction? {
    guard confirmation == nil, let preview else { return nil }
    let required = preview["confirm_action"]["selection_required"].yes
    return NessieSheetAction(
      preview["confirm_action"]["label"].text, disabled: busy || (required && choice.isEmpty), isLoading: busy
    ) { Task { await confirm(preview) } }
  }

  private func choices(_ preview: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(preview["message"].text).nessieText(.footnote, .inkMuted).nessiePageMargin()
      if !preview["choices"].items.isEmpty {
        NessieSection(familyBillingText("cancellation.chooseWhatToCancel")) {
          ForEach(preview["choices"].items, id: \.id) { option in
            NessieChoiceRow(
              option["label"].text, detail: option["description"].text, kind: .single,
              isSelected: choice == option.id
            ) { choice = option.id }
          }
        }
      }
      if !preview["direct_services"].items.isEmpty {
        NessieSection(familyBillingText("cancellation.directSubscriptions")) {
          ForEach(Array(preview["direct_services"].items.enumerated()), id: \.offset) { _, service in
            NessieListRow(
              service["display_name"].text,
              subtitle: familyHouseCount(
                "billing.cancellation.directUsers", Int(service["direct_user_count"].familyNumber ?? 0)))
          }
        }
      }
      indirect(preview["indirect_services"])
      if let problem { FamilyRefusalLine(text: problem) }
      NessieButton(familyBillingText("cancellation.keepSubscription")) { close() }
        .disabled(busy)
        .nessiePageMargin()
    }
  }

  private func confirmed(_ answer: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(answer["message"].text).nessieText(.footnote, .inkMuted).nessiePageMargin()
      NessieSection {
        ForEach(Array(answer["cancelled_services"].items.enumerated()), id: \.offset) { _, service in
          NessieListRow(service["display_name"].text, subtitle: effective(service["effective_at"].text))
        }
      }
      indirect(answer["indirect_services"])
      NessieButton(familyBillingText("cancellation.close"), variant: .primary) { close() }.nessiePageMargin()
    }
  }

  @ViewBuilder
  private func indirect(_ services: ChatValue) -> some View {
    if !services.items.isEmpty {
      NessieSection(familyBillingText("cancellation.indirectServices")) {
        ForEach(Array(services.items.enumerated()), id: \.offset) { _, service in
          NessieListRow(service["display_name"].text, subtitle: service["impact"].text, subtitleLines: 5)
        }
      }
    }
  }

  private func effective(_ date: String) -> String? {
    guard let day = FamilyDay.instant(date) else { return nil }
    return familyBillingText("cancellation.effective", [
      "date": day.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: chatLocale()))
    ])
  }

  private func close() {
    guard !busy else { return }
    preview = nil
    confirmation = nil
    problem = nil
    choice = ""
  }

  @MainActor private func open(_ action: ChatValue) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let answer = try await api.get(
        FamilyPlanAPI.localised("/cancellation/preview"), "POST", FamilyPlanAPI.context(action))
      guard api.isActive else { return }
      choice = answer["confirm_action"]["default_selection"].text
      preview = answer
    } catch {
      guard api.isActive else { return }
      problem = familyBillingError(error)
      if familyBillingStale(error) { changed() }
    }
  }

  @MainActor private func confirm(_ asked: ChatValue) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let selection: Any = choice.isEmpty ? NSNull() : choice
      let answer = try await api.get(FamilyPlanAPI.localised("/cancellation/confirm"), "POST", [
        "preview_token": asked["preview_token"].text,
        "idempotency_key": asked["confirm_action"]["idempotency_key"].text,
        "selection": selection
      ])
      guard api.isActive else { return }
      confirmation = answer
      changed()
    } catch {
      guard api.isActive else { return }
      problem = familyBillingError(error)
    }
  }
}
