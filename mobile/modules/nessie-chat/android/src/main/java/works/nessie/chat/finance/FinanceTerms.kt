package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import org.json.JSONObject
import java.util.TimeZone
import works.nessie.ui.*

private val acknowledgements = listOf(
    "notFinancialService", "userResponsibleForVerificationAndFiling",
    "aiMakesMistakesHumanReviewRequired", "liabilityLimitsAccepted",
)

internal fun validFinanceTerms(status: JSONObject, language: String): Boolean {
    val document = status.obj("document")
    val clauses = document.rows("clauses")
    return status.opt("accepted") is Boolean && document.text("version").isNotEmpty() &&
        document.text("version") == status.text("currentVersion") && document.text("language") == language &&
        document.text("contentSha256") == status.text("termsContentSha256") &&
        document.text("contentSha256").length == 64 && document.text("topSummary").isNotEmpty() &&
        clauses.isNotEmpty() && clauses.size == document.optJSONArray("clauses")?.length() &&
        clauses.all { it.text("heading").isNotEmpty() && it.text("body").isNotEmpty() } &&
        (!status.getBoolean("accepted") || status.text("acceptedVersion") == status.text("currentVersion"))
}

@Composable
internal fun FinanceTerms(session: PageSession, doc: JSONObject, actions: PageActions) {
    var checked by remember(doc) { mutableStateOf(setOf<String>()) }
    var read by remember(doc) { mutableStateOf(false) }
    fun text(key: String) = session.finance("terms.$key")
    val ready = read && checked.containsAll(acknowledgements) && actions.busy == null
    fun accept() {
        if (!ready || !session.active()) return
        actions.submit("accept", text("submitError")) {
            val payload = JSONObject().put("termsVersion", doc.getString("version"))
                .put("termsLanguage", doc.getString("language")).put("termsContentSha256", doc.getString("contentSha256"))
                .put("uiLocale", session.copy.locale.toLanguageTag()).put("clientTimezone", TimeZone.getDefault().id)
                .put("surface", "api").put("pageUrl", session.uri.path).put("scrolledToEnd", true)
                .put("clientMetadata", JSONObject().put("termsLanguage", doc.getString("language"))
                    .put("scrolledToEnd", true))
                .put("acknowledgements", JSONObject(acknowledgements.associateWith { true }))
            session.post("$FINANCE_API/terms/accept", payload)
            actions.refresh()
        }
    }
    FinanceScreen(session, text("screenTitle"), actions, help = false) {
        NessiePageHeader(text("heading"))
        NessiePageMargin {
            NessieNotice(doc.text("topSummary"), tone = NessieTone.Warning)
            NessieText(session.finance("terms.versionBadge", "version" to doc.text("version")))
            NessieText(session.finance("terms.documentDigest", "date" to doc.text("effectiveDate"),
                "hash" to doc.text("contentSha256")), role = NessieTextRole.Footnote)
        }
        doc.rows("clauses").forEach { clause ->
            NessiePageMargin {
                NessieText(clause.text("heading"), role = NessieTextRole.LabelStrong, isHeading = true)
                NessieText(clause.text("body"))
            }
        }
        // The header follows the last full clause. Composition alone does not prove it was visible.
        NessiePageMargin(Modifier.onGloballyPositioned {
            if (it.boundsInWindow().height > 0) read = true
        }) { NessieText(text("acknowledgementsHeading"), role = NessieTextRole.Heading, isHeading = true) }
        NessieSection {
            acknowledgements.forEach { name ->
                NessieSwitchRow(text("checks.$name"), name in checked, { value ->
                    if (actions.busy == null) checked = if (value) checked + name else checked - name
                })
            }
        }
        NessiePageMargin {
            NessieButton(text("acceptAndContinue"), ::accept, variant = NessieButtonVariant.Primary,
                isLoading = actions.busy != null, fullWidth = true, enabled = ready)
            NessieButton(text("declineAndLeave"), { session.open("/channels") },
                fullWidth = true, enabled = actions.busy == null)
        }
    }
}
