package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val storeTiers = listOf("low", "medium", "high", "xhigh", "max", "ultra")
private val storeIncludeGroups = listOf("documents", "learned", "checklists", "schedules")

/** One model the new agent can run on: a level of the team's, or the installer's own plan. */
private data class StoreModelOption(
    val id: String,
    val title: String,
    val detail: String,
    val tier: String = "",
    val model: String = "",
    val provider: String = "",
    val subscription: String = "",
)

/** The person's own plans first, then the team's levels. A level this person may not choose is left out. */
private fun AdminSession.storeModelOptions(models: List<JSONObject>, tiers: JSONObject): List<StoreModelOption> {
    val own = models.filter { it.opt("selectionDisabled") != true }
    val ordered = own.filter { it.text("source") == "subscription" } +
        own.filter { it.text("source") == "personal_plan" }
    val plans = ordered.map { option ->
        val source = option.text("source")
        val owner = option.text("fundingOwnerName")
        val fundingTeam = option.text("fundingTeamName")
        val funding = if (fundingTeam.isNotEmpty() && owner.isNotEmpty()) "$fundingTeam ($owner)" else owner
        val name = if (source == "subscription" && owner.isNotEmpty()) option.text("providerDisplayName")
        else option.text("displayName")
        val detail = if (source == "personal_plan") option.text("providerDisplayName")
        else storeJoined(
            listOf(option.text("model"), option.text("description"), option.text("accountLabel")), " — ",
        )
        StoreModelOption(
            id = option.text("provider") + "|" + option.text("model") + "|" + option.text("modelSubscriptionId"),
            title = storeJoined(listOf(name, funding), " — "), detail = detail, model = option.text("model"),
            provider = option.text("provider"), subscription = option.text("modelSubscriptionId"),
        )
    }
    val levels = storeTiers.mapNotNull { tier ->
        val offer = tiers.rows("tiers").firstOrNull { it.text("tier") == tier }
        if (offer == null || offer.opt("selectable") == false) null
        else StoreModelOption(
            id = "tier|$tier", title = adminText("modelTiers.tiers." + tier + ".name"),
            detail = storeJoined(listOf(offer.text("displayName"), offer.text("providerDisplayName"))),
            tier = tier,
        )
    }
    return plans + levels
}

/** The listing's recommended level, or the nearest one this team is offered. */
private fun storeRecommended(plan: JSONObject, options: List<StoreModelOption>): String? {
    val wanted = plan.text("modelTier").ifEmpty { plan.obj("modelHint").text("tier") }
    val rank = storeTiers.indexOf(wanted)
    if (rank < 0) return null
    val offered = options.filter { it.tier.isNotEmpty() }
    return (offered.lastOrNull { storeTiers.indexOf(it.tier) <= rank } ?: offered.firstOrNull())?.id
}

/** The add-to-team sheet: what the new agent starts with is the installer's choice. */
@Composable
internal fun StoreInstallForm(session: AdminSession, slug: String, close: () -> Unit) {
    StoreLoad(
        slug,
        {
            val plan = session.get("$STORE_LISTINGS_API/" + segment(slug) + "/install-plan")
            val models = session.storeRows("/api/v1/agents/models")
            val tiers = session.get("/api/v1/inference/tiers")
            JSONObject().put("plan", plan).put("models", JSONArray(models)).put("tiers", tiers)
        },
        { session.storeRefusal(it, session.adminText("agentStore.install.planError")) },
    ) { data ->
        StoreInstallFields(session, slug, data, close)
    }
}

private fun storePlanCount(plan: JSONObject, group: String): Int {
    val counts = plan.obj("counts")
    if (group != "learned") return counts.optInt(group)
    return counts.optInt("procedures") + counts.optInt("examples") + counts.optInt("lessons")
}

@Composable
private fun StoreInstallFields(session: AdminSession, slug: String, data: JSONObject, close: () -> Unit) {
    val plan = data.obj("plan")
    val options = remember(data) { session.storeModelOptions(data.rows("models"), data.obj("tiers")) }
    var name by remember { mutableStateOf(plan.text("name")) }
    var visibility by remember { mutableStateOf("team") }
    var model by remember { mutableStateOf(storeRecommended(plan, options)) }
    var excluded by remember { mutableStateOf(emptySet<String>()) }
    var tools by remember { mutableStateOf(plan.rows("tools").map { it.id }.toSet()) }
    var apps by remember {
        mutableStateOf(
            plan.rows("apps").filter { it.text("state") == "connected" }.map { it.text("catalogueKey") }.toSet(),
        )
    }
    var missingName by remember { mutableStateOf(false) }
    var installing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun install() {
        val chosenName = name.trim()
        missingName = chosenName.isEmpty()
        val chosen = options.firstOrNull { it.id == model }
        if (chosenName.isEmpty() || installing || chosen == null) return
        installing = true
        error = null
        val included = JSONObject()
        for (group in storeIncludeGroups) {
            included.put(group, storePlanCount(plan, group) > 0 && group !in excluded)
        }
        val body = JSONObject()
            .put(
                "apps",
                JSONArray(
                    plan.rows("apps")
                        .filter { it.text("state") == "connected" && it.text("catalogueKey") in apps }
                        .map { it.text("catalogueKey") },
                ),
            )
            .put("include", included)
            .put("name", chosenName)
            .put("tools", JSONArray(plan.rows("tools").map { it.id }.filter { it in tools }))
            .put("visibility", visibility)
        if (chosen.tier.isEmpty()) {
            body.put("model", chosen.model).put("provider", chosen.provider)
            body.put("modelSubscriptionId", chosen.subscription.ifEmpty { JSONObject.NULL })
        } else {
            body.put("modelTier", chosen.tier)
        }
        scope.launch {
            try {
                val result = session.post("$STORE_LISTINGS_API/" + segment(slug) + "/install", body)
                close()
                session.open("/admin/agents/" + segment(result.text("agentId")))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                error = session.storeRefusal(refused, session.adminText("agentStore.install.error"))
            } finally {
                installing = false
            }
        }
    }

    StoreNote(session.adminText("agentStore.install.intro"))
    StoreBlock {
        NessieFormField(
            session.adminText("agentStore.install.name"), isRequired = true,
            error = if (missingName) session.adminText("common.required") else null,
        ) {
            NessieTextField(
                name, { name = it }, session.adminText("agentStore.install.name"), hasError = missingName,
            )
        }
        NessieFormField(
            session.adminText("agentStore.install.visibility"),
            help = session.adminText("agentStore.install.visibilityHelp"),
        ) {
            NessieSegmentedControl(
                session.adminText("agentStore.install.visibility"), visibility, { visibility = it },
                listOf(
                    NessieOption("private", session.adminText("agentStore.install.visibilityPrivate")),
                    NessieOption("team", session.adminText("agentStore.install.visibilityShared")),
                ),
            )
        }
        val visibilityHelp = if (visibility == "private") session.adminText("agents.visibility.privateHelp")
        else session.adminText("agents.visibility.sharedHelp")
        NessieNotice(visibilityHelp, tone = NessieTone.Neutral)
        val hint = plan.optJSONObject("modelHint")
        NessieFormField(
            session.adminText("agentStore.install.model"),
            help = hint?.let {
                session.adminText("agentStore.install.publishedOn", "model" to it.text("displayName"))
            },
        ) {
            NessieSelect(
                session.adminText("agentStore.install.modelRequired"), model, { model = it },
                options.map { NessieOption(it.id, it.title, detail = it.detail) },
            )
        }
    }

    NessieSection(title = session.adminText("agentStore.install.startsWith")) {
        NessieValueRow(
            session.adminText("agentStore.install.instructions"),
            session.adminText("agentStore.install.alwaysIncluded"),
        )
        for (group in storeIncludeGroups) key(group) {
            val count = storePlanCount(plan, group)
            if (count > 0) {
                NessieSwitchRow(
                    session.adminText("agentStore.install." + group, "count" to count), group !in excluded,
                    { on -> excluded = if (on) excluded - group else excluded + group },
                    detail = if (group == "schedules") session.adminText("agentStore.install.schedulesHelp") else null,
                )
            }
        }
    }

    val planTools = plan.rows("tools")
    val planApps = plan.rows("apps")
    if (planTools.isNotEmpty() || planApps.isNotEmpty()) {
        NessieSection(title = session.adminText("agentStore.install.canUse")) {
            for (tool in planTools) key(tool.id) {
                NessieSwitchRow(
                    tool.text("name"), tool.id in tools,
                    { on -> tools = if (on) tools + tool.id else tools - tool.id },
                )
            }
            for (app in planApps) key(app.text("catalogueKey")) {
                val catalogueKey = app.text("catalogueKey")
                if (app.text("state") == "connected") {
                    NessieSwitchRow(
                        app.text("name"), catalogueKey in apps,
                        { on -> apps = if (on) apps + catalogueKey else apps - catalogueKey },
                    )
                } else {
                    val state = if (app.text("state") == "connectable") {
                        session.adminText("agentStore.install.appNotConnected")
                    } else {
                        session.adminText("agentStore.install.appUnavailable")
                    }
                    NessieListRow(app.text("name"), subtitle = state, subtitleLines = 4)
                }
            }
        }
    }

    val grants = plan.strings("grants")
    if (grants.isNotEmpty()) {
        val list = grants.joinToString(", ") { session.adminText("agentStore.grant." + it) }
        StoreBlock {
            NessieNotice(
                session.adminText("agentStore.install.stillNeeds", "list" to list), tone = NessieTone.Warning,
            )
        }
    }
    StoreBlock {
        error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        val label = if (installing) session.adminText("agentStore.install.submitting")
        else session.adminText("agentStore.install.submit")
        NessieButton(
            label, { install() }, variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = installing,
            enabled = !installing && model != null,
        )
        NessieButton(
            session.adminText("agentStore.install.cancel"), close, variant = NessieButtonVariant.Plain,
            fullWidth = true, enabled = !installing,
        )
    }
}
