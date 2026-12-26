package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/** `/family/parents/plan` — plan and payment. */
@Composable
internal fun FamilyPlanPage(session: PageSession) {
    val actions = rememberActions()
    val owner = session.route.owner
    val read = familyUncachedRead("$owner:family-plan", actions.version) { session.familyPlan() }
    // A payment is made in the browser; coming back reads the plan again.
    RefreshVisiblePage(session, actions.busy != null) { actions.refresh() }

    FamilyScreen(
        session, session.fam("parents.plan.title"), note = session.fam("parents.plan.subtitle"),
        onRefresh = { actions.refresh() },
    ) {
        val plan = read.value
        when {
            plan == null -> FamilyStack {
                FamilyLoad(session, read, session.fam("parents.plan.unavailable"), rows = 6, retry = actions::refresh) {}
            }
            plan.overview == null -> FamilyPlanFundingRequest(session)
            else -> {
                FamilyPlanOverview(session, plan.overview, plan.addons) { actions.refresh() }
                FamilyPlanNote(session.fam("parents.plan.parentsOnly"))
            }
        }
    }
}

/** What belongs together under one heading, as one row of its section: a figure, its notes, its buttons. */
@Composable
internal fun FamilyPlanFacts(content: @Composable () -> Unit) {
    NessiePageMargin {
        Column(
            Modifier.fillMaxWidth().padding(bottom = NessieSpace.s12),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) { content() }
    }
}

/** One muted line. The billing service leaves out what it has nothing to say about. */
@Composable
internal fun FamilyPlanLine(text: String) {
    if (text.isNotBlank()) NessieText(text, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
}

@Composable
internal fun FamilyPlanNote(text: String) {
    if (text.isNotBlank()) NessiePageMargin { FamilyPlanLine(text) }
}

/** A parent who does not look after payments asks the one who does. The service picks who is told. */
@Composable
private fun FamilyPlanFundingRequest(session: PageSession) {
    val actions = rememberActions()
    var delivered by remember { mutableStateOf<Boolean?>(null) }
    NessiePageMargin { NessieNotice(session.fam("parents.plan.managerOnly")) }
    if (delivered == true) {
        NessiePageMargin {
            NessieNotice(session.famBilling("credits.fundingRequestDelivered"), tone = NessieTone.Success)
        }
        return
    }
    val label = if (actions.busy != null) "fundingRequestSending" else "askForCredits"
    NessiePageMargin {
        NessieButton(session.famBilling("credits.$label"), {
            actions.submitRecovering("family-funding", { session.familyBillingError(it) }) {
                delivered = session.post(session.familyBillingPath("/credits/funding-request"), org.json.JSONObject())
                    .optBoolean("delivered")
            }
        }, variant = NessieButtonVariant.Primary, enabled = actions.busy == null)
    }
    actions.error?.let { FamilyRefusalLine(it) }
    if (delivered == false) FamilyRefusalLine(session.famBilling("credits.fundingRequestNotDelivered"))
}
