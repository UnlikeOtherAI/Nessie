package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal val advertisingOperations = mapOf(
    "adgoes_team_alerts_list" to "List team alerts",
    "adgoes_team_alert_acknowledge" to "Acknowledge a team alert",
    "adgoes_team_audit_decisions_list" to "List team audit decisions",
    "adgoes_team_audit_decision_get" to "View a team audit decision",
    "adgoes_workspace_get" to "View workspace",
    "adgoes_projects_list" to "List clients",
    "adgoes_provider_capabilities" to "View provider capabilities",
    "adgoes_project_get" to "View client profile",
    "adgoes_campaigns_list" to "List campaigns",
    "adgoes_campaign_get" to "View campaign",
    "adgoes_settings_get" to "View campaign settings",
    "adgoes_budget_history" to "View budget history",
    "adgoes_ads_list" to "List ads",
    "adgoes_ad_get" to "View ad",
    "adgoes_targeting_get" to "View targeting",
    "adgoes_launch_readiness" to "Check launch readiness",
    "adgoes_report_performance" to "View performance",
    "adgoes_platform_accounts_list" to "List connected ad accounts",
    "adgoes_deployment_get" to "View deployment receipt",
    "adgoes_project_create" to "Create a client",
    "adgoes_project_update" to "Update the client profile",
    "adgoes_campaign_create" to "Create a draft campaign",
    "adgoes_draft_geography" to "Find draft countries and languages",
    "adgoes_campaign_details_update" to "Edit campaign details",
    "adgoes_campaign_copy_update" to "Edit campaign copy by language",
    "adgoes_campaign_update" to "Edit the campaign brief",
    "adgoes_settings_update" to "Change draft budget and settings",
    "adgoes_ad_create" to "Create a draft ad",
    "adgoes_creative_update" to "Replace the ad creative",
    "adgoes_targeting_set" to "Replace campaign targeting",
    "adgoes_targeting_approve" to "Approve targeting",
    "adgoes_ad_review" to "Record an ad review",
    "adgoes_platform_account_connect" to "Start ad account authorization",
    "adgoes_platform_account_disconnect" to "Disconnect an ad account",
    "adgoes_deploy_paused_ad" to "Deploy a paused ad",
    "adgoes_deployment_refresh" to "Refresh the deployment receipt",
    "adgoes_deployment_set_status" to "Change ad delivery status",
    "adgoes_deployment_update_budget" to "Change the provider’s daily budget",
    "adgoes_ad_performance" to "View ad performance",
    "adgoes_budget_ledger" to "View budget transactions",
    "adgoes_budget_export" to "Export budget transactions",
    "adgoes_audit_decisions_list" to "List audit decisions",
    "adgoes_audit_decision_get" to "View an audit decision",
    "adgoes_alerts_list" to "List alerts",
    "adgoes_replacement_targeting_get" to "View replacement targeting",
    "adgoes_alert_acknowledge" to "Acknowledge an alert",
    "adgoes_replacement_create" to "Create a replacement draft",
    "adgoes_replacement_targeting_set" to "Edit replacement targeting",
    "adgoes_replacement_targeting_approve" to "Approve replacement targeting",
    "adgoes_provider_options" to "Find provider options",
    "adgoes_deployment_market_check" to "Check market eligibility",
    "adgoes_assets_list" to "List creative assets",
    "adgoes_asset_get" to "View a creative asset",
    "adgoes_asset_upload_begin" to "Request a file upload",
    "adgoes_deployment_budget_terms" to "Read provider budget terms",
)

private const val AMAZON_POLICY =
    "https://advertising.amazon.com/resources/whats-new/sponsored-ads-daily-budgeting-policy-and-options"
private const val MICROSOFT_POLICY =
    "https://learn.microsoft.com/en-us/advertising/guides/budget-bid-strategies?view=bingads-13"

/**
 * What an advertising operation would do: the client, the ad account, the money and the dates, then the
 * exact creative, targeting and provider terms, the way the web approval lays them out.
 */
@Composable
internal fun ApprovalAdvertising(card: ConversationCard, approval: JSONObject, context: JSONObject) {
    val t = card.t
    val platform = context.text("advertisingPlatform")
    fun money(key: String) =
        if (context.opt(key) is Number) "${context.cardScalar(key)} ${context.text("advertisingCurrency")}" else ""
    val exclusive = platform == "amazon" || platform == "microsoft"
    listOf(
        "Client" to context.text("advertisingClient"), "Alert" to context.text("advertisingAlert"),
        "Campaign" to context.text("advertisingCampaign"),
        "Ad account" to listOf(platform, context.text("advertisingAccount")).filter(String::isNotEmpty)
            .joinToString(" / "),
        "Daily budget" to money("advertisingDailyBudget"), "Lifetime maximum" to money("advertisingMaximum"),
        "Local reservation" to money("advertisingReservation"), "Time zone" to context.text("advertisingTimeZone"),
        "Start" to context.text("advertisingStart"),
        (if (exclusive) "End (exclusive)" else "End") to context.text("advertisingEnd"),
        "Delivery dates (inclusive)" to context.text("advertisingDeliveryDates"),
        "New status" to context.text("advertisingStatus"),
    ).filter { it.second.isNotEmpty() }.forEach { (label, value) ->
        NessieListRow(t(label), subtitle = value, subtitleLines = Int.MAX_VALUE)
    }
    val terms = context.obj("advertisingBudgetTerms")
    if (exclusive && terms.text("platform") == platform) {
        CardText(t("The provider uses an average daily budget. The local reservation covers the schedule. " +
            "The provider has no verified lifetime spending cap."))
        val amazon = platform == "amazon"
        CardText(if (amazon) {
            t("Amazon can use unspent budget to spend up to %@%% more on a day. Its calendar-month limit uses " +
                "the average daily budget and the number of days in the month.",
                terms.obj("overdelivery").cardScalar("maximumAdditionalPercent")).replace("%%", "%")
        } else {
            t("Microsoft can spend more on high-traffic days. The account has no verified daily overdelivery " +
                "percentage. The monthly target uses calendar days and changes when the budget is edited.")
        })
        CardText(if (terms.opt("verifiedBillingPeriodLimit") is Number) {
            t("Verified billing-period limit: %1\$@ %2\$@.",
                terms.cardScalar("verifiedBillingPeriodLimit"), terms.text("currency"))
        } else {
            t("The provider has not verified a billing-period limit for this account.")
        })
        // Only the provider's own published page for the policy the terms name is offered as a link.
        val official = if (amazon) AMAZON_POLICY else MICROSOFT_POLICY
        val policy = if (amazon) "AMAZON_SP_DAILY_V1" else "MICROSOFT_SEARCH_DAILY_STANDARD_V1"
        if (terms.text("policyId") == policy && terms.text("sourceUrl") == official) {
            CardLink(card.session, t(if (amazon) "Amazon Ads daily budget policy"
                else "Microsoft Advertising budget policy"), official)
        }
    }
    listOf(
        "Creative for review" to "advertisingCreative", "Effective targeting" to "advertisingTargeting",
        "Selected asset" to "advertisingAsset", "Provider budget terms" to "advertisingBudgetTerms",
    ).forEach { (title, key) ->
        val value = context.opt(key)
        if (value is JSONObject) {
            NessieText(t(title), role = NessieTextRole.BodyStrong)
            SelectionContainer { CardText(value.toString(2), NessieTextRole.Footnote) }
        }
    }
    // Once approved, the one person the hand-off names may finish it at the provider.
    val owner = context.text("advertisingHandoffOwner")
    if (approval.text("status") != "approved" || owner.isEmpty() || owner != card.session.route.user) return
    val operation = context.text("advertisingOperation")
    val authorization = context.text("advertisingAuthorizationUrl")
    if (operation == "adgoes_platform_account_connect" && authorization.startsWith("https://")) {
        CardLink(card.session, t("Continue to the provider"), authorization)
    }
    val client = context.text("advertisingHandoffProjectId")
    if (operation == "adgoes_asset_upload_begin" && context.optBoolean("advertisingUploadReady") &&
        client.isNotEmpty()) {
        CardLink(card.session, t("Open client assets"),
            "https://app.adgoes.live/assets?projectId=" + Uri.encode(client))
    }
}
