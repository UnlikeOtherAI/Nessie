package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Where an agent somebody made works: its conversations, projects, mail address and store listing. */
@Composable
internal fun AdminAgentPlaces(session: AdminSession, agent: AdminAgentRecord, open: (AdminAgentSection) -> Unit) {
    NessieSectionHeader(session.adminText("agentPage.about.whereItWorks"))
    if (agent.isPrivate) {
        val home = agent.home
        NessieSection {
            NessieListRow(
                session.adminText("agentPage.about.privateConversation"),
                subtitle = session.adminText("agents.privateHome.open"),
                leading = NessieRowLeading.Icon(NessieIconName.Lock),
                accessory = if (home.isEmpty()) null else NessieRowAccessory.Chevron,
                onClick = if (home.isEmpty()) null else ({ session.open("/channels/" + segment(home)) }),
            )
        }
    } else {
        Rooms(session, agent)
    }
    AdminAgentLoad(session, "/api/v1/comms/agents/${segment(agent.id)}/mailbox", quiet = true) { answer ->
        val address = answer.obj("data").text("address")
        if (address.isNotEmpty()) NessieSection {
            NessieListRow(
                address, subtitle = session.adminText("agentPage.about.emailAt"),
                leading = NessieRowLeading.Icon(NessieIconName.Mail), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/agents/" + segment(agent.id) + "/mailbox") },
            )
        }
    }
    StoreLink(session, agent, open)
}

@Composable
private fun Rooms(session: AdminSession, agent: AdminAgentRecord) {
    AdminAgentLoad(session, "/api/v1/messaging/channels") { answer ->
        val mine = agent.value.agentTexts("channelIds").toSet()
        val rooms = answer.rows("data").filter { it.id in mine && it.text("type") != "dm" }
        if (rooms.isEmpty()) {
            AdminAgentLine(session.adminText("agentPage.about.noChannels"))
        } else {
            AdminAgentStack {
                NessieSection {
                    for (room in rooms) key(room.id) {
                        NessieListRow(
                            "#" + room.text("label"), leading = NessieRowLeading.Icon(NessieIconName.Channel),
                            accessory = NessieRowAccessory.Chevron,
                            onClick = { session.open("/channels/" + segment(room.id)) },
                        )
                    }
                }
                Projects(session, rooms.map { it.text("projectId") }.toSet())
            }
        }
    }
}

@Composable
private fun Projects(session: AdminSession, ids: Set<String>) {
    AdminAgentLoad(session, "/api/v1/tasks/projects", quiet = true) { answer ->
        val projects = answer.rows("data").filter { it.id in ids }
        if (projects.isNotEmpty()) NessieSection {
            for (project in projects) key(project.id) {
                NessieListRow(
                    project.text("name"), subtitle = session.adminText("agentPage.about.inProject"),
                    leading = NessieRowLeading.Icon(NessieIconName.Folder), accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/projects/" + segment(project.id)) },
                )
            }
        }
    }
}

private fun storeAddress(slug: String): String = "/admin/agent-store/" + segment(slug)

private fun storeVersion(session: AdminSession, value: JSONObject, name: String): String? =
    if (!value.agentHolds(name)) null
    else session.adminText("agentStore.origin.version", "number" to session.agentWords.number(value.agentWhole(name)))

/** What the Agent Store has to do with an agent: where it came from, and where it is offered. */
@Composable
private fun StoreLink(session: AdminSession, agent: AdminAgentRecord, open: (AdminAgentSection) -> Unit) {
    val actions = rememberAdminAgentActions(session)
    AdminAgentLoad(session, AdminAgentPath.agent(agent.id, "/store"), actions.version, quiet = true) { answer ->
        val data = answer.obj("data")
        val origin = data.optJSONObject("origin")
        val listing = data.obj("listing")
        val listed = listing.text("status") == "listed"
        val draft = data.agentHolds("openVersion") && data.optBoolean("publishable")
        if (origin != null) {
            StoreOrigin(session, origin, open)
            Learned(session, agent.id, origin, actions)
        }
        if (listed || draft) NessieSection {
            if (listed) NessieListRow(
                session.adminText("agentStore.doorway.listedLine"),
                subtitle = storeVersion(session, listing, "version"),
                leading = NessieRowLeading.Icon(NessieIconName.AgentStore), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open(storeAddress(listing.text("slug")) + "?tab=manage") },
            )
            if (draft) NessieListRow(
                session.adminText("agentStore.doorway.draftLine"),
                leading = NessieRowLeading.Icon(NessieIconName.AgentStore), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/agents/" + segment(agent.id) + "/publish") },
            )
        }
    }
}

@Composable
private fun StoreOrigin(session: AdminSession, origin: JSONObject, open: (AdminAgentSection) -> Unit) {
    val words = session.agentWords
    val slug = origin.obj("listing").text("slug")
    val pending = origin.obj("pending")
    val paused = pending.agentWhole("pausedSchedules")
    NessieSection(title = session.adminText("agentStore.origin.title")) {
        NessieListRow(
            if (slug.isEmpty()) session.adminText("agentStore.origin.listingGone")
            else origin.obj("listing").text("name"),
            subtitle = storeVersion(session, origin, "version"),
            leading = NessieRowLeading.Icon(NessieIconName.AgentStore),
            accessory = if (slug.isEmpty()) null else NessieRowAccessory.Chevron,
            onClick = if (slug.isEmpty()) null else ({ session.open(storeAddress(slug)) }),
        )
        if (slug.isNotEmpty() && origin.agentHolds("newerVersion")) NessieListRow(
            session.adminText("agentStore.origin.seeChanges"),
            subtitle = session.adminText(
                "agentStore.origin.newer", "number" to words.number(origin.agentWhole("newerVersion")),
            ),
            leading = NessieRowLeading.Icon(NessieIconName.Sparkles), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(storeAddress(slug) + "?tab=versions") },
        )
        for (app in pending.rows("apps")) key(app.text("catalogueKey")) {
            val page = app.text("appSlug")
            NessieListRow(
                session.adminText("agentStore.origin.connectApp", "name" to app.text("name")),
                leading = NessieRowLeading.Icon(NessieIconName.Apps),
                accessory = if (page.isEmpty()) null else NessieRowAccessory.Chevron,
                onClick = if (page.isEmpty()) null else ({ session.open("/admin/apps/" + segment(page)) }),
            )
        }
        for (grant in pending.agentTexts("grants")) key(grant) {
            NessieListRow(
                session.adminText(
                    "agentStore.origin.needsGrant", "name" to session.adminText("agentStore.grant." + grant),
                ),
                leading = NessieRowLeading.Icon(NessieIconName.Key), accessory = NessieRowAccessory.Chevron,
                onClick = { open(AdminAgentSection.Access) },
            )
        }
        if (paused > 0) NessieListRow(
            words.adminCount("agentStore.origin.pausedSchedules", paused),
            leading = NessieRowLeading.Icon(NessieIconName.CalendarClock), accessory = NessieRowAccessory.Chevron,
            onClick = { open(AdminAgentSection.Schedule) },
        )
    }
}

/** What the agent had learned in the store, when some of it was not loaded with it. */
@Composable
private fun Learned(session: AdminSession, agentId: String, origin: JSONObject, actions: AdminAgentActions) {
    val filed = origin.obj("learned").agentWhole("filed")
    val total = origin.obj("learned").agentWhole("total")
    if (filed >= total) return
    val words = session.agentWords
    val loading = actions.busy != null
    AdminAgentNote(
        session.adminText(
            "agentStore.origin.learnedPartial", "filed" to words.number(filed), "total" to words.number(total),
        ),
    ) {
        if (origin.optBoolean("canLoadLearned")) {
            NessieButton(
                if (loading) session.adminText("agentStore.origin.loadingRest")
                else session.adminText("agentStore.origin.loadRest"),
                {
                    actions.run("learned") {
                        session.post(AdminAgentPath.agent(agentId, "/store/load-learned"))
                        actions.refresh()
                    }
                },
                size = NessieButtonSize.Compact, isLoading = loading,
            )
        }
    }
    if (actions.problem != null) {
        AdminAgentNote(
            AdminAgentStoreWords.refusal(
                session, actions.refusal, session.adminText("agentStore.origin.loadRestError"),
            ),
            tone = NessieTone.Danger, onDismiss = { actions.clear() },
        )
    }
}

/** The store's own words for its reasons, categories and audiences. */
internal object AdminAgentStoreWords {
    private val codes = setOf(
        "AGENT_STORE_LISTING_NOT_FOUND", "AGENT_STORE_VERSION_NOT_FOUND", "AGENT_STORE_ITEM_NOT_FOUND",
        "AGENT_STORE_NOT_PUBLISHABLE", "AGENT_STORE_AUDIENCE_NOT_ALLOWED", "AGENT_STORE_VERSION_OPEN",
        "AGENT_STORE_VERSION_NOT_EDITABLE", "AGENT_STORE_ITEM_REQUIRED", "AGENT_STORE_ITEM_SHAPE",
        "AGENT_STORE_GATE_NOT_PASSED", "AGENT_STORE_OVER_LIMIT", "AGENT_STORE_SELECTION_INVALID",
        "AGENT_STORE_CHANGE_NOTE_REQUIRED", "AGENT_STORE_PICTURE_NOT_AFFIRMED", "AGENT_STORE_ALREADY_DECIDED",
        "AGENT_STORE_INSTALL_REFUSED", "AGENT_STORE_INSTALL_CHOICE_INVALID", "AGENT_STORE_REVIEWER_REQUIRED",
    )

    val categories = listOf(
        "sales", "support", "marketing", "engineering", "operations", "finance", "people", "research", "writing",
        "personal", "other",
    )

    /** Why the store said no: each of its own reasons has a sentence, anything else gets the fallback. */
    fun refusal(session: AdminSession, error: Throwable?, fallback: String): String {
        val code = error?.agentCode.orEmpty()
        return if (code in codes) session.adminText("agentStore.errors." + code) else fallback
    }

    /** Why an agent cannot be put into the store at all. */
    fun unpublishable(session: AdminSession, reason: String): String? = when (reason) {
        "built_in" -> session.adminText("agentStore.doorway.notPublishableBuiltIn")
        "external_product" -> session.adminText("agentStore.doorway.notPublishableExternal")
        "helper" -> session.adminText("agentStore.doorway.notPublishableHelper")
        "local_model" -> session.adminText("agentStore.doorway.notPublishableLocal")
        "not_yours_to_edit" -> session.adminText("agentStore.doorway.notPublishableNotYours")
        else -> null
    }

    fun category(session: AdminSession, name: String): String = when (name) {
        "sales" -> session.adminText("agentStore.category.sales")
        "support" -> session.adminText("agentStore.category.support")
        "marketing" -> session.adminText("agentStore.category.marketing")
        "engineering" -> session.adminText("agentStore.category.engineering")
        "operations" -> session.adminText("agentStore.category.operations")
        "finance" -> session.adminText("agentStore.category.finance")
        "people" -> session.adminText("agentStore.category.people")
        "research" -> session.adminText("agentStore.category.research")
        "writing" -> session.adminText("agentStore.category.writing")
        "personal" -> session.adminText("agentStore.category.personal")
        else -> session.adminText("agentStore.category.other")
    }

    fun audience(session: AdminSession, name: String): String = when (name) {
        "global" -> session.adminText("agentStore.publish.audienceGlobal")
        "organization" -> session.adminText("agentStore.publish.audienceOrganization")
        else -> session.adminText("agentStore.publish.audienceTeam")
    }

    /** What was found in a text, said to the person who publishes it. */
    fun finding(session: AdminSession, finding: JSONObject): String {
        val key = finding.text("detector").replace('.', '_').replace('-', '_')
        return session.adminText("agentStore.finding." + key, "match" to finding.text("match"))
    }
}
