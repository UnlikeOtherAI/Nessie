package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Puts an agent into the Agent Store: first what travels with it, then a read of exactly what will be published. */
@Composable
internal fun AdminAgentPublish(session: AdminSession, agentId: String) {
    var name by remember { mutableStateOf("") }
    var version by remember { mutableIntStateOf(0) }
    val refused = session.adminText("agentStore.publish.loadError")
    val explain: (PageFailure) -> String = { AdminAgentStoreWords.refusal(session, it, refused) }
    AdminScreen(
        session.page,
        if (name.isEmpty()) session.adminText("agentStore.publish.titleFallback")
        else session.adminText("agentStore.publish.title", "name" to name),
        onRefresh = { version++ },
    ) {
        AdminAgentLoad(
            session, AdminAgentPath.agent(agentId, "/store"), version, failure = refused, explain = explain,
        ) { answer ->
            val publication = answer.obj("data")
            val open = publication.obj("openVersion").id
            val audiences = publication.agentTexts("audiences")
            when {
                open.isNotEmpty() -> key(open) {
                    AdminAgentStack {
                        AdminAgentPublishReview(session, agentId, open, version, onName = { name = it }) { version++ }
                    }
                }
                publication.optBoolean("publishable") && audiences.isNotEmpty() -> AdminAgentLoad(
                    session, AdminAgentPath.agent(agentId, "/store/inventory"), version, failure = refused,
                    explain = explain,
                ) { read ->
                    val inventory = read.obj("data")
                    val listed = inventory.obj("listing").text("name")
                    LaunchedEffect(listed) { name = listed }
                    AdminAgentStack {
                        AdminAgentPublishChoices(session, agentId, inventory, audiences) { version++ }
                    }
                }
                else -> NessieEmptyState(
                    AdminAgentStoreWords.unpublishable(session, publication.text("notPublishableReason"))
                        ?: session.adminText("agentStore.publish.notPublishable"),
                    icon = NessieIconName.AgentStore,
                )
            }
        }
    }
}

/** Does something in the store, and says why it was refused in the store's own words. */
internal suspend fun <T> adminAgentStore(session: AdminSession, fallback: String, work: suspend () -> T): T = try {
    work()
} catch (failure: PageFailure) {
    val error = JSONObject().put("code", failure.agentCode)
        .put("message", AdminAgentStoreWords.refusal(session, failure, fallback))
    throw PageFailure(failure.code, JSONObject().put("error", error), failure.settled)
}

/** What people read about an agent in the store. */
internal data class AdminAgentListing(
    val name: String, val role: String, val summary: String, val description: String, val category: String,
    val changeNote: String,
) {
    enum class Problem { Name, Summary, Description, ChangeNote }

    /** The number of the version decides whether people are told what changed. */
    fun problems(version: Int): Set<Problem> = buildSet {
        if (name.isBlank()) add(Problem.Name)
        if (summary.isBlank()) add(Problem.Summary)
        if (description.isBlank()) add(Problem.Description)
        if (version >= 2 && changeNote.isBlank()) add(Problem.ChangeNote)
    }

    fun body(version: Int): Map<String, Any?> = mapOf(
        "name" to name.trim(), "role" to role.trim(), "summary" to summary.trim(),
        "description" to description.trim(), "category" to category,
        "changeNote" to if (version >= 2) changeNote.trim().ifEmpty { null } else null,
    )

    companion object {
        fun of(value: JSONObject) = AdminAgentListing(
            value.text("name"), value.text("role"), value.text("summary"), value.text("description"),
            value.text("category"), value.text("changeNote"),
        )
    }
}

@Composable
internal fun AdminAgentListingFields(
    session: AdminSession, listing: AdminAgentListing, version: Int, problems: Set<AdminAgentListing.Problem>,
    change: (AdminAgentListing) -> Unit,
) {
    val required = session.adminText("agentStore.publish.required")
    ListingField(
        session.adminText("agentStore.publish.fieldName"), listing.name, 60,
        error = required.takeIf { AdminAgentListing.Problem.Name in problems },
    ) { change(listing.copy(name = it)) }
    ListingField(
        session.adminText("agentStore.publish.fieldRole"), listing.role, 80, required = false,
    ) { change(listing.copy(role = it)) }
    ListingField(
        session.adminText("agentStore.publish.fieldSummary"), listing.summary, 120,
        help = session.adminText("agentStore.publish.fieldSummaryHelp"),
        error = required.takeIf { AdminAgentListing.Problem.Summary in problems },
    ) { change(listing.copy(summary = it)) }
    ListingField(
        session.adminText("agentStore.publish.fieldDescription"), listing.description, 2000, lines = 4..14,
        help = session.adminText("agentStore.publish.fieldDescriptionHelp"),
        error = required.takeIf { AdminAgentListing.Problem.Description in problems },
    ) { change(listing.copy(description = it)) }
    val category = session.adminText("agentStore.publish.fieldCategory")
    AdminAgentField(category) {
        NessieSelect(
            category, listing.category, { change(listing.copy(category = it)) },
            options = AdminAgentStoreWords.categories.map {
                NessieOption(it, AdminAgentStoreWords.category(session, it))
            },
        )
    }
    if (version >= 2) ListingField(
        session.adminText("agentStore.publish.fieldChangeNote"), listing.changeNote, 500, lines = 3..8,
        help = session.adminText("agentStore.publish.fieldChangeNoteHelp"),
        error = required.takeIf { AdminAgentListing.Problem.ChangeNote in problems },
    ) { change(listing.copy(changeNote = it)) }
}

/** One text of a listing, on one line or over several. */
@Composable
private fun ListingField(
    label: String, text: String, limit: Int, required: Boolean = true, lines: IntRange? = null,
    help: String? = null, error: String? = null, change: (String) -> Unit,
) {
    val write: (String) -> Unit = { change(it.take(limit)) }
    AdminAgentField(label, required = required, help = help, error = error) {
        if (lines == null) NessieTextField(text, write, placeholder = "", hasError = error != null)
        else NessieTextArea(
            text, write, placeholder = "", minLines = lines.first, maxLines = lines.last, hasError = error != null,
        )
    }
}
