package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Where one of your listings stands: the open version's state when there is one, else the listing's. */
private fun storeMineState(row: JSONObject): String {
    val open = row.optJSONObject("openVersion")
    if (open != null) {
        when (val status = open.text("status")) {
            "preparing", "failed", "in_review", "changes_requested" -> return status
            "draft" -> return if (open.optInt("toFix") + open.optInt("toDecide") > 0) "attention" else "ready"
        }
    }
    return when (row.text("status")) {
        "listed" -> when (row.text("audience")) {
            "global" -> "listed_global"
            "organization" -> "listed_organization"
            else -> "listed_team"
        }
        "withdrawn" -> "withdrawn"
        "removed" -> "removed"
        else -> if (row.text("note").isEmpty()) "draft" else "rejected"
    }
}

private val storeMineWords = mapOf(
    "draft" to "stateDraft", "preparing" to "statePreparing", "attention" to "stateAttention",
    "ready" to "stateReady", "failed" to "stateFailed", "in_review" to "stateInReview",
    "changes_requested" to "stateChangesRequested", "listed_team" to "stateListedTeam",
    "listed_organization" to "stateListedOrganization", "listed_global" to "stateListedGlobal",
    "rejected" to "stateRejected", "withdrawn" to "stateWithdrawn", "removed" to "stateRemoved",
)

private fun AdminSession.storeMineLabel(row: JSONObject, state: String): String {
    val label = adminText("agentStore.mine." + (storeMineWords[state] ?: "stateDraft"))
    if (state != "attention") return label
    val toFix = row.obj("openVersion").optInt("toFix")
    val toDecide = row.obj("openVersion").optInt("toDecide")
    val counts = buildList {
        if (toFix > 0) add(adminPlural("agentStore.mine.stateAttentionFix", toFix))
        if (toDecide > 0) add(adminPlural("agentStore.mine.stateAttentionDecide", toDecide))
    }
    return label + " — " + storeJoined(counts)
}

/** Yours: every listing you have started, and where each one's next step is. */
@Composable
internal fun StoreMineList(session: AdminSession) {
    StoreLoad(
        "mine", { session.get("/api/v1/agents/agent-store/mine") },
        { session.adminText("agentStore.mine.loadError") },
    ) { data ->
        val rows = data.rows("listings")
        if (rows.isEmpty()) {
            NessieEmptyState(session.adminText("agentStore.mine.empty"))
        } else {
            NessieSection {
                for ((index, row) in rows.withIndex()) key(index) { StoreMineRow(session, row) }
            }
        }
    }
}

@Composable
private fun StoreMineRow(session: AdminSession, row: JSONObject) {
    val state = storeMineState(row)
    val open = row.optJSONObject("openVersion")
    val continues = state in listOf("draft", "attention", "ready", "changes_requested") &&
        row.text("agentId").isNotEmpty() && open != null
    val version = if (open != null && !open.isNull("number")) open.optInt("number") else row.optInt("version")
    val detail = storeJoined(
        listOf(
            session.storeMineLabel(row, state),
            if (version > 0) session.adminText("agentStore.mine.version", "number" to version) else "",
            session.adminText("agentStore.mine.updated", "when" to storeRelative(row.text("updatedAt"))),
            row.text("note"),
        ),
    )
    val target = if (continues) "/admin/agents/" + segment(row.text("agentId")) + "/publish"
    else "/admin/agent-store/" + segment(row.text("slug"))
    val next = if (continues) session.adminText("agentStore.mine.continue")
    else session.adminText("agentStore.mine.open")
    StorePortraitRow(
        row.text("name"), row.text("avatarUrl"), subtitle = detail, meta = next,
        accessory = NessieRowAccessory.Chevron, onClick = { session.open(target) },
    )
}

/** Choose which of your agents to publish. The list is narrowed on the device as you type. */
@Composable
internal fun StorePublishPicker(session: AdminSession, close: () -> Unit) {
    var search by remember { mutableStateOf("") }

    fun go(address: String) {
        close()
        session.open(address)
    }

    StoreLoad(
        "publishable", { session.get("/api/v1/agents/agent-store/publishable-agents") },
        { session.adminText("agentStore.picker.loadError") },
    ) { data ->
        val own = data.rows("agents").filter { it.text("notPublishableReason") != "built_in" }
        val needle = search.trim().lowercase()
        val shown = own.filter {
            needle.isEmpty() || needle in (it.text("name") + " " + it.text("role")).lowercase()
        }
        if (own.isNotEmpty()) {
            StoreBlock {
                NessieSearchField(
                    search, { search = it }, placeholder = session.adminText("agentStore.picker.search"),
                )
            }
        }
        if (shown.isEmpty() && needle.isNotEmpty()) {
            NessieEmptyState(session.adminText("agentStore.picker.noMatch", "query" to search.trim()))
        } else if (shown.isEmpty()) {
            NessieEmptyState(
                session.adminText("agentStore.picker.emptyTitle"),
                message = session.adminText("agentStore.picker.empty"),
            ) {
                NessieButton(session.adminText("agents.list.newAgent"), { go("/admin/agents/new") })
            }
        } else {
            NessieSection {
                for (agent in shown) key(agent.text("agentId")) {
                    val publishable = agent.opt("publishable") == true
                    NessieListRow(
                        agent.text("name"), subtitle = session.storePickerLine(agent),
                        leading = NessieRowLeading.Avatar(agent.text("name"), shape = NessieAvatarShape.Tile),
                        accessory = if (publishable) NessieRowAccessory.Chevron else null,
                        onClick = if (publishable) {
                            { go("/admin/agents/" + segment(agent.text("agentId")) + "/publish") }
                        } else null,
                    )
                }
            }
        }
    }
}

private fun AdminSession.storePickerLine(agent: JSONObject): String {
    when (agent.text("notPublishableReason")) {
        "external_product" -> return adminText("agentStore.doorway.notPublishableExternal")
        "helper" -> return adminText("agentStore.doorway.notPublishableHelper")
        "local_model" -> return adminText("agentStore.doorway.notPublishableLocal")
        "not_yours_to_edit" -> return adminText("agentStore.doorway.notPublishableNotYours")
        "built_in" -> return adminText("agentStore.doorway.notPublishableBuiltIn")
    }
    val open = agent.text("openVersionStatus")
    if (open.isNotEmpty()) {
        return if (open == "in_review") adminText("agentStore.mine.stateInReview")
        else adminText("agentStore.mine.stateDraft")
    }
    if (agent.text("listingStatus") != "listed") return agent.text("role")
    return when (agent.text("listingAudience")) {
        "global" -> adminText("agentStore.mine.stateListedGlobal")
        "organization" -> adminText("agentStore.mine.stateListedOrganization")
        else -> adminText("agentStore.mine.stateListedTeam")
    }
}
