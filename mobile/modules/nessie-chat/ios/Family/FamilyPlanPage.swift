import NessieUI
import SwiftUI

/// `/family/parents/plan` — plan and payment. This app takes no payments (App Store rule 3.1.1):
/// it shows the plan, the bill and the credits, and can cancel, and it never offers to buy.
struct FamilyPlanPage: View {
  let screen: FamilyScreen
  @Environment(\.horizontalSizeClass) private var sizeClass
  @Environment(\.scenePhase) private var scenePhase
  @StateObject private var store: FamilyPlanStore

  init(screen: FamilyScreen) {
    self.screen = screen
    _store = StateObject(wrappedValue: FamilyPlanStore(api: screen.api))
  }

  var body: some View {
    NessieScreen(
      surface: .grouped, width: sizeClass == .regular ? .full : .readable, onRefresh: { await store.load() },
      content: {
      Text(familyHouseText("parents.plan.subtitle")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      NessieLoadState(store.capability, skeleton: .detail, retry: reload, content: { manages in
        if manages {
          FamilyPlanOverview(store: store, navigate: screen.navigate)
          Text(familyHouseText("parents.plan.parentsOnly")).nessieText(.footnote, .inkMuted).nessiePageMargin()
        } else {
          NessieNotice(familyHouseText("parents.plan.managerOnly")).nessiePageMargin()
          FamilyFundingRequest(api: screen.api)
        }
      })
    })
    .navigationTitle(familyHouseText("parents.plan.title"))
    .task { await store.load() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { reload() }
    }
  }

  private func reload() { Task { await store.load() } }
}

/// A parent who does not look after payments asks the one who does. The service picks who is told.
private struct FamilyFundingRequest: View {
  let api: ChatAPI
  @State private var busy = false
  @State private var delivered = false
  @State private var problem: String?

  var body: some View {
    if delivered {
      NessieNotice(familyBillingText("credits.fundingRequestDelivered"), tone: .success).nessiePageMargin()
    } else {
      NessieButton(
        familyBillingText(busy ? "credits.fundingRequestSending" : "credits.askForCredits"),
        variant: .primary, isLoading: busy
      ) { Task { await send() } }
      .nessiePageMargin()
    }
    if let problem { FamilyRefusalLine(text: problem) }
  }

  @MainActor private func send() async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let answer = try await api.get(FamilyPlanAPI.localised("/credits/funding-request"), "POST", [:])
      guard api.isActive else { return }
      delivered = answer["delivered"].yes
      if !delivered { problem = familyBillingText("credits.fundingRequestNotDelivered") }
    } catch {
      guard api.isActive else { return }
      problem = familyBillingError(error)
    }
  }
}
