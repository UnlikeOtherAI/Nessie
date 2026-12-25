package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** What travels with a published agent. The instructions always do. */
private data class AdminAgentTravel(
    val documents: Set<String>, val memories: Set<String>, val checklists: Set<String>, val schedules: Set<String>,
    val picture: Boolean = false, val pictureAffirmed: Boolean = false,
) {
    val body: Map<String, Any?>
        get() = mapOf(
            "documentIds" to documents.sorted(), "memoryIds" to memories.sorted(),
            "checklistIds" to checklists.sorted(), "scheduleIds" to schedules.sorted(), "picture" to picture,
            "pictureAffirmed" to (picture && pictureAffirmed),
        )

    /** The travelling things in words, as the middle of a sentence. */
    fun words(session: AdminSession): String {
        val words = session.agentWords
        return agentJoined(
            session.adminText("agentStore.publish.sharingInstructions"),
            if (documents.isEmpty()) null
            else words.adminCount("agentStore.publish.sharingDocuments", documents.size),
            if (memories.isEmpty()) null else words.adminCount("agentStore.publish.sharingLearned", memories.size),
            if (checklists.isEmpty()) null
            else words.adminCount("agentStore.publish.sharingChecklists", checklists.size),
            if (schedules.isEmpty()) null
            else words.adminCount("agentStore.publish.sharingSchedules", schedules.size),
            separator = ", ",
        )
    }

    companion object {
        fun of(inventory: JSONObject) = AdminAgentTravel(
            inventory.rows("documents").filter { it.optBoolean("selectable") && it.optBoolean("defaultOn") }
                .map { it.id }.toSet(),
            inventory.rows("memories").map { it.id }.toSet(),
            inventory.rows("checklists").map { it.id }.toSet(),
            inventory.rows("schedules").filter { it.optBoolean("selectable") }.map { it.id }.toSet(),
        )
    }
}

/** One thing that may travel, or why it may not. */
private class AdminAgentTraveller(
    val id: String, val title: String, val detail: String, val refusal: String? = null,
)

/** The first step: the listing, who can add the agent, and what it takes along. */
@Composable
internal fun AdminAgentPublishChoices(
    session: AdminSession, agentId: String, inventory: JSONObject, audiences: List<String>, prepared: () -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    val given = inventory.obj("listing")
    val next = inventory.agentWhole("nextVersion")
    var listing by remember { mutableStateOf(AdminAgentListing.of(given)) }
    var audience by remember {
        mutableStateOf(given.text("audience").takeIf { it in audiences } ?: audiences.firstOrNull() ?: "team")
    }
    var showPublisher by remember { mutableStateOf(given.optBoolean("showPublisher")) }
    var travel by remember { mutableStateOf(AdminAgentTravel.of(inventory)) }
    var tried by remember { mutableStateOf(false) }

    AdminAgentLine(session.adminText("agentStore.publish.step1"))
    AdminAgentListingFields(session, listing, next, if (tried) listing.problems(next) else emptySet()) { listing = it }
    NessieSection(title = session.adminText("agentStore.publish.audienceHeading")) {
        for (name in listOf("team", "organization", "global")) key(name) {
            AudienceRow(session, inventory, name, name in audiences, audience == name) { audience = name }
        }
    }
    if (audience == "global") NessieSection {
        NessieSwitchRow(
            session.adminText(
                "agentStore.publish.showPublisher", "organization" to inventory.text("organizationName"),
            ),
            showPublisher, { showPublisher = it },
            detail = if (showPublisher) null else session.adminText("agentStore.publish.showPublisherOff"),
        )
    }
    NessieSection(title = session.adminText("agentStore.publish.travelsHeading")) {
        NessieListRow(
            session.adminText("agentStore.publish.groupInstructions"),
            subtitle = session.adminText("agentStore.publish.alwaysIncluded"),
            leading = NessieRowLeading.Icon(NessieIconName.FileText), accessory = NessieRowAccessory.Check,
        )
    }
    TravelGroup(
        session, session.adminText("agentStore.publish.groupDocuments"), documents(session, inventory),
        travel.documents, session.adminText("agentStore.publish.knowledgeHelp"),
    ) { travel = travel.copy(documents = it) }
    TravelGroup(
        session, session.adminText("agentStore.publish.groupLearned"), memories(session, inventory),
        travel.memories,
    ) { travel = travel.copy(memories = it) }
    TravelGroup(
        session, session.adminText("agentStore.publish.groupChecklists"), checklists(session, inventory),
        travel.checklists,
    ) { travel = travel.copy(checklists = it) }
    TravelGroup(
        session, session.adminText("agentStore.publish.groupSchedules"), schedules(session, inventory),
        travel.schedules, session.adminText("agentStore.publish.schedulesHelp"),
    ) { travel = travel.copy(schedules = it) }
    TravelPicture(session, inventory.optBoolean("hasPicture"), travel, tried) { travel = it }
    AdminAgentLine(
        session.adminText("agentStore.publish.sharing", "list" to travel.words(session)),
        color = NessieColorRole.Ink,
    )
    AdminAgentLine(
        session.adminText("agentStore.publish.staying", "list" to staying(session, inventory.obj("staying"))),
    )
    AdminAgentProblem(actions)
    AdminAgentButton(
        if (actions.busy == null) session.adminText("agentStore.publish.prepare")
        else session.adminText("agentStore.publish.preparing"),
        variant = NessieButtonVariant.Primary, busy = actions.busy != null, enabled = audience in audiences,
    ) {
        tried = true
        if (listing.problems(next).isEmpty() && (!travel.picture || travel.pictureAffirmed)) {
            val body = agentBody(
                "audience" to audience, "listing" to listing.body(next), "selection" to travel.body,
                "showPublisher" to (audience == "global" && showPublisher),
            )
            actions.run("prepare") {
                adminAgentStore(session, session.adminText("agentStore.publish.prepareError")) {
                    session.post(AdminAgentPath.agent(agentId, "/store/versions"), body)
                }
                prepared()
            }
        }
    }
}

@Composable
private fun AudienceRow(
    session: AdminSession, inventory: JSONObject, name: String, allowed: Boolean, selected: Boolean,
    choose: () -> Unit,
) {
    val organization = "organization" to inventory.text("organizationName")
    val detail = when {
        name == "team" ->
            session.adminText("agentStore.publish.audienceTeamHelp", "team" to inventory.text("teamName"))
        name == "organization" -> session.adminText("agentStore.publish.audienceOrganizationHelp", organization)
        allowed -> session.adminText("agentStore.publish.audienceGlobalHelp")
        else -> session.adminText("agentStore.publish.audienceGlobalRefused", organization)
    }
    NessieChoiceRow(
        AdminAgentStoreWords.audience(session, name), selected, choose, detail = detail.takeIf { allowed },
        lockedReason = detail.takeIf { !allowed },
    )
}

/** One kind of thing that may travel, folded until somebody wants to choose. */
@Composable
private fun TravelGroup(
    session: AdminSession, title: String, items: List<AdminAgentTraveller>, chosen: Set<String>,
    help: String? = null, choose: (Set<String>) -> Unit,
) {
    if (items.isEmpty()) return NessieSection {
        NessieListRow(
            title, subtitle = session.adminText("agentStore.publish.nothingHere"),
            leading = NessieRowLeading.Icon(NessieIconName.Minus),
        )
    }
    var open by remember { mutableStateOf(false) }
    val allowed = items.filter { it.refusal == null }.map { it.id }.toSet()
    val count = allowed.count { it in chosen }
    NessieDisclosure(
        title, open, { open = it },
        detail = session.adminText(
            "agentStore.publish.selectedOf", "selected" to session.agentWords.number(count),
            "total" to session.agentWords.number(items.size),
        ),
    ) {
        AdminAgentStack {
            if (help != null) AdminAgentLine(help)
            NessieSection {
                if (allowed.size > 1) NessieSwitchRow(
                    title, count == allowed.size, { choose(if (it) allowed else emptySet()) },
                )
                for (item in items) key(item.id) {
                    val on = item.id in chosen
                    NessieChoiceRow(
                        item.title, on, { choose(if (on) chosen - item.id else chosen + item.id) },
                        detail = item.detail, kind = NessieChoiceKind.Multiple, lockedReason = item.refusal,
                    )
                }
            }
        }
    }
}

@Composable
private fun TravelPicture(
    session: AdminSession, has: Boolean, travel: AdminAgentTravel, tried: Boolean,
    change: (AdminAgentTravel) -> Unit,
) {
    NessieSection(title = session.adminText("agentStore.publish.groupPicture")) {
        if (!has) {
            NessieListRow(
                session.adminText("agentStore.publish.noPicture"),
                leading = NessieRowLeading.Icon(NessieIconName.Image),
            )
        } else {
            NessieSwitchRow(
                session.adminText("agentStore.publish.usePicture"), travel.picture,
                { change(travel.copy(picture = it, pictureAffirmed = false)) },
            )
            if (travel.picture) NessieChoiceRow(
                session.adminText("agentStore.publish.pictureAffirm"), travel.pictureAffirmed,
                { change(travel.copy(pictureAffirmed = !travel.pictureAffirmed)) },
                detail = if (tried && !travel.pictureAffirmed) session.adminText("agentStore.publish.required")
                else null,
                kind = NessieChoiceKind.Multiple,
            )
        }
    }
}

private fun documents(session: AdminSession, inventory: JSONObject): List<AdminAgentTraveller> =
    inventory.rows("documents").map { entry ->
        AdminAgentTraveller(
            entry.id, entry.text("title"), agentJoined(role(session, entry.text("role")), entry.text("folder")),
            if (entry.optBoolean("selectable")) null else when (entry.text("refusal")) {
                "private_source" -> session.adminText("agentStore.publish.refusalPrivateSource")
                "too_large" -> session.adminText("agentStore.publish.refusalTooLarge")
                else -> session.adminText("agentStore.publish.refusalNotText")
            },
        )
    }

private fun memories(session: AdminSession, inventory: JSONObject): List<AdminAgentTraveller> =
    inventory.rows("memories").map { entry ->
        val kind = entry.text("kind")
        val name = if (kind == "experience") session.adminText("agentStore.listing.learnedLessons")
        else role(session, kind)
        AdminAgentTraveller(
            entry.id, entry.text("text"), agentJoined(name, session.agentWords.day(entry.text("learnedAt"))),
        )
    }

private fun checklists(session: AdminSession, inventory: JSONObject): List<AdminAgentTraveller> =
    inventory.rows("checklists").map { entry ->
        AdminAgentTraveller(
            entry.id, entry.text("name"),
            session.agentWords.adminCount("agentStore.publish.steps", entry.agentWhole("steps")),
        )
    }

private fun schedules(session: AdminSession, inventory: JSONObject): List<AdminAgentTraveller> =
    inventory.rows("schedules").map { entry ->
        val every = entry.agentWhole("intervalMinutes")
        val cron = entry.text("cron")
        AdminAgentTraveller(
            entry.id, entry.text("name"),
            when {
                every > 0 -> session.agentWords.adminCount("agentStore.publish.everyMinutes", every)
                cron.isEmpty() -> ""
                else -> TriggerFacts.schedule(cron, null, session.page.triggerSpeech())
            },
            if (entry.optBoolean("selectable")) null
            else session.adminText("agentStore.publish.refusalBoundHere"),
        )
    }

private fun role(session: AdminSession, name: String): String = when (name) {
    "example" -> session.adminText("agentStore.listing.roleExample")
    "experience" -> session.adminText("agentStore.listing.roleExperience")
    "procedure" -> session.adminText("agentStore.listing.roleProcedure")
    "template" -> session.adminText("agentStore.listing.roleTemplate")
    else -> session.adminText("agentStore.listing.roleKnowledge")
}

private fun staying(session: AdminSession, kept: JSONObject): String {
    val words = session.agentWords
    val memories = kept.agentWhole("memories")
    val documents = kept.agentWhole("privateDocuments")
    val files = kept.agentWhole("files")
    return agentJoined(
        if (memories > 0) words.adminCount("agentStore.publish.stayingMemories", memories) else null,
        if (documents > 0) words.adminCount("agentStore.publish.stayingPrivate", documents) else null,
        if (files > 0) words.adminCount("agentStore.publish.stayingFiles", files) else null,
        session.adminText("agentStore.publish.stayingAlways"), separator = ", ",
    )
}
