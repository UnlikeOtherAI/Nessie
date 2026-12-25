import SwiftUI

/// What an advertising operation would do: the client, the ad account, the money and the dates, then the
/// exact creative, targeting and provider terms, the way the web approval lays them out.
struct NativeAdvertisingTerms: View {
  @EnvironmentObject private var palette: ChatPalette
  let env: NativeApprovalEnv

  private var context: ChatValue { env.context }
  private var platform: String { context["advertisingPlatform"].text }

  static let operations: [String: String] = [
    "adgoes_team_alerts_list": "List team alerts",
    "adgoes_team_alert_acknowledge": "Acknowledge a team alert",
    "adgoes_team_audit_decisions_list": "List team audit decisions",
    "adgoes_team_audit_decision_get": "View a team audit decision",
    "adgoes_workspace_get": "View workspace",
    "adgoes_projects_list": "List clients",
    "adgoes_provider_capabilities": "View provider capabilities",
    "adgoes_project_get": "View client profile",
    "adgoes_campaigns_list": "List campaigns",
    "adgoes_campaign_get": "View campaign",
    "adgoes_settings_get": "View campaign settings",
    "adgoes_budget_history": "View budget history",
    "adgoes_ads_list": "List ads",
    "adgoes_ad_get": "View ad",
    "adgoes_targeting_get": "View targeting",
    "adgoes_launch_readiness": "Check launch readiness",
    "adgoes_report_performance": "View performance",
    "adgoes_platform_accounts_list": "List connected ad accounts",
    "adgoes_deployment_get": "View deployment receipt",
    "adgoes_project_create": "Create a client",
    "adgoes_project_update": "Update the client profile",
    "adgoes_campaign_create": "Create a draft campaign",
    "adgoes_draft_geography": "Find draft countries and languages",
    "adgoes_campaign_details_update": "Edit campaign details",
    "adgoes_campaign_copy_update": "Edit campaign copy by language",
    "adgoes_campaign_update": "Edit the campaign brief",
    "adgoes_settings_update": "Change draft budget and settings",
    "adgoes_ad_create": "Create a draft ad",
    "adgoes_creative_update": "Replace the ad creative",
    "adgoes_targeting_set": "Replace campaign targeting",
    "adgoes_targeting_approve": "Approve targeting",
    "adgoes_ad_review": "Record an ad review",
    "adgoes_platform_account_connect": "Start ad account authorization",
    "adgoes_platform_account_disconnect": "Disconnect an ad account",
    "adgoes_deploy_paused_ad": "Deploy a paused ad",
    "adgoes_deployment_refresh": "Refresh the deployment receipt",
    "adgoes_deployment_set_status": "Change ad delivery status",
    "adgoes_deployment_update_budget": "Change the provider’s daily budget",
    "adgoes_ad_performance": "View ad performance",
    "adgoes_budget_ledger": "View budget transactions",
    "adgoes_budget_export": "Export budget transactions",
    "adgoes_audit_decisions_list": "List audit decisions",
    "adgoes_audit_decision_get": "View an audit decision",
    "adgoes_alerts_list": "List alerts",
    "adgoes_replacement_targeting_get": "View replacement targeting",
    "adgoes_alert_acknowledge": "Acknowledge an alert",
    "adgoes_replacement_create": "Create a replacement draft",
    "adgoes_replacement_targeting_set": "Edit replacement targeting",
    "adgoes_replacement_targeting_approve": "Approve replacement targeting",
    "adgoes_provider_options": "Find provider options",
    "adgoes_deployment_market_check": "Check market eligibility",
    "adgoes_assets_list": "List creative assets",
    "adgoes_asset_get": "View a creative asset",
    "adgoes_asset_upload_begin": "Request a file upload",
    "adgoes_deployment_budget_terms": "Read provider budget terms",
  ]

  private func money(_ key: String) -> String {
    let amount = context[key].scalarText
    if case .number = context[key] { return amount + " " + context["advertisingCurrency"].text }
    return ""
  }

  private var rows: [(label: String, value: String)] {
    let exclusive = platform == "amazon" || platform == "microsoft"
    return [
      (L("Client"), context["advertisingClient"].text), (L("Alert"), context["advertisingAlert"].text),
      (L("Campaign"), context["advertisingCampaign"].text),
      (L("Ad account"), [platform, context["advertisingAccount"].text].filter { !$0.isEmpty }
        .joined(separator: " / ")),
      (L("Daily budget"), money("advertisingDailyBudget")), (L("Lifetime maximum"), money("advertisingMaximum")),
      (L("Local reservation"), money("advertisingReservation")), (L("Time zone"), context["advertisingTimeZone"].text),
      (L("Start"), context["advertisingStart"].text),
      (exclusive ? L("End (exclusive)") : L("End"), context["advertisingEnd"].text),
      (L("Delivery dates (inclusive)"), context["advertisingDeliveryDates"].text),
      (L("New status"), context["advertisingStatus"].text),
    ].filter { !$0.1.isEmpty }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(rows, id: \.label) { row in
        (Text(row.label + " ").fontWeight(.semibold) + Text(row.value)).font(.subheadline)
      }
      budgetPolicy
      exact(L("Creative for review"), "advertisingCreative")
      exact(L("Effective targeting"), "advertisingTargeting")
      exact(L("Selected asset"), "advertisingAsset")
      exact(L("Provider budget terms"), "advertisingBudgetTerms")
      doorways
    }
  }

  @ViewBuilder private var budgetPolicy: some View {
    let terms = context["advertisingBudgetTerms"]
    if terms["platform"].text == platform, ["amazon", "microsoft"].contains(platform) {
      let percent = terms["overdelivery"]["maximumAdditionalPercent"].scalarText
      let limit = terms["verifiedBillingPeriodLimit"]
      Text(L("The provider uses an average daily budget. The local reservation covers the schedule. "
        + "The provider has no verified lifetime spending cap."))
      if platform == "amazon" {
        Text(String(format: L("Amazon can use unspent budget to spend up to %@%% more on a day. Its "
          + "calendar-month limit uses the average daily budget and the number of days in the month."), percent))
      } else {
        Text(L("Microsoft can spend more on high-traffic days. The account has no verified daily overdelivery "
          + "percentage. The monthly target uses calendar days and changes when the budget is edited."))
      }
      if case .number = limit {
        Text(String(format: L("Verified billing-period limit: %1$@ %2$@."), limit.scalarText, terms["currency"].text))
      } else {
        Text(L("The provider has not verified a billing-period limit for this account."))
      }
      policySource(terms)
    }
  }

  /// Only the provider's own published page for the policy the terms name is offered as a link.
  @ViewBuilder private func policySource(_ terms: ChatValue) -> some View {
    let amazon = platform == "amazon"
    let official = amazon
      ? "https://advertising.amazon.com/resources/whats-new/sponsored-ads-daily-budgeting-policy-and-options"
      : "https://learn.microsoft.com/en-us/advertising/guides/budget-bid-strategies?view=bingads-13"
    let policy = amazon ? "AMAZON_SP_DAILY_V1" : "MICROSOFT_SEARCH_DAILY_STANDARD_V1"
    if terms["policyId"].text == policy, terms["sourceUrl"].text == official, let url = URL(string: official) {
      Link(amazon ? L("Amazon Ads daily budget policy") : L("Microsoft Advertising budget policy"), destination: url)
    }
  }

  @ViewBuilder private func exact(_ title: String, _ key: String) -> some View {
    let value = context[key]
    if value != .null, value.text.isEmpty {
      Text(title).font(.subheadline.weight(.semibold))
      Text(value.approvalText).font(.caption.monospaced()).textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
  }

  /// Once approved, the one person the hand-off names may finish it at the provider.
  @ViewBuilder private var doorways: some View {
    let operation = context["advertisingOperation"].text
    let owner = context["advertisingHandoffOwner"].text
    if env.approval["status"].text == "approved", !owner.isEmpty, owner == env.api.userID {
      let authorization = context["advertisingAuthorizationUrl"].text
      if operation == "adgoes_platform_account_connect", authorization.hasPrefix("https://"),
        let url = URL(string: authorization) {
        Link(L("Continue to the provider"), destination: url)
      }
      let client = context["advertisingHandoffProjectId"].text
      if operation == "adgoes_asset_upload_begin", context["advertisingUploadReady"].yes, !client.isEmpty,
        let url = URL(string: "https://app.adgoes.live/assets?projectId=" + chatCardQuery(client)) {
        Link(L("Open client assets"), destination: url)
      }
    }
  }
}

private extension ChatValue {
  /// The whole object as sent, one field a line, so nothing the press approves goes unseen.
  var approvalText: String {
    let options: JSONSerialization.WritingOptions = [
      .prettyPrinted, .sortedKeys, .withoutEscapingSlashes, .fragmentsAllowed
    ]
    guard let bytes = try? JSONSerialization.data(withJSONObject: devJSON, options: options) else { return "" }
    return String(bytes: bytes, encoding: .utf8) ?? ""
  }
}
