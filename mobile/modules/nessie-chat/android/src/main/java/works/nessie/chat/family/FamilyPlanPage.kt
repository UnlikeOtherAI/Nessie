package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** `/family/parents/plan` — plan and payment. */
@Composable
internal fun FamilyPlanPage(session: PageSession) {
    val actions = rememberActions()
    val owner = session.route.owner
    val read = familyUncachedRead("$owner:family-plan", actions.version) { session.familyPlan() }
    // A payment is made in the browser; coming back reads the plan again.
    RefreshVisiblePage(session, actions.busy != null) { actions.refresh() }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = familyScreenWidth(),
        onRefresh = { actions.refresh() },
        topBar = {
            val title = session.famHouse("parents.plan.title")
            NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
    ) {
        FamilyPlanNote(session.famHouse("parents.plan.subtitle"))
        val plan = read.value
        when {
            plan == null && read.failed ->
                NessieErrorState(session.famHouse("parents.plan.unavailable"), onRetry = { actions.refresh() })
            plan == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            plan.overview == null -> FamilyPlanFundingRequest(session)
            else -> {
                FamilyPlanOverview(session, plan.overview, plan.addons) { actions.refresh() }
                FamilyPlanNote(session.famHouse("parents.plan.parentsOnly"))
            }
        }
    }
}

@Composable
internal fun FamilyPlanNote(text: String) {
    NessiePageMargin { NessieText(text, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted) }
}

/** A parent who does not look after payments asks the one who does. The service picks who is told. */
@Composable
private fun FamilyPlanFundingRequest(session: PageSession) {
    val actions = rememberActions()
    var delivered by remember { mutableStateOf<Boolean?>(null) }
    NessiePageMargin { NessieNotice(session.famHouse("parents.plan.managerOnly")) }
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
        }, enabled = actions.busy == null)
    }
    actions.error?.let { FamilyRefusalLine(it) }
    if (delivered == false) FamilyRefusalLine(session.famBilling("credits.fundingRequestNotDelivered"))
}
