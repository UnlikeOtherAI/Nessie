package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private class AdvancedAuditRecord(
    val entry: JSONObject, val actors: AdvancedActors, val team: String, val project: String,
)

/** One record of the trail: what happened, exactly as it was written, and the way to what belongs with it. */
@Composable
internal fun AdvancedAuditEntry(session: AdminSession, id: String) {
    var version by remember { mutableIntStateOf(0) }
    var name by remember(id) { mutableStateOf("") }
    val words = remember(session) { AdvancedAuditWords(session) }
    AdminScreen(
        session.page, name.ifEmpty { session.adminText("operations.audit.title") }, onRefresh = { version++ },
    ) {
        if (!session.viewer.isOwnerOrAdmin) NessieEmptyState(session.adminText("common.adminAccessRequired"))
        else AdvancedRead(
            session, id, session.adminText("operations.audit.entryLoadFailed"), version = version,
            load = {
                val entry = session.get("/api/v1/workflows/audit-log/" + segment(id))
                name = words.action(entry.text("action"))
                AdvancedAuditRecord(
                    entry, AdvancedActors.read(session),
                    title(session, entry.text("teamId"), "/api/v1/identity/teams"),
                    title(session, entry.text("projectId"), "/api/v1/tasks/projects"),
                )
            },
        ) { found -> AuditDetails(session, words, found) }
    }
}

private suspend fun title(session: AdminSession, id: String, path: String): String {
    if (id.isEmpty()) return ""
    val known = advancedQuietly { session.envelope(path) }.rows("data").firstOrNull { it.id == id }
    return known?.text("name").orEmpty().ifEmpty { id }
}

@Composable
private fun AuditDetails(session: AdminSession, words: AdvancedAuditWords, found: AdvancedAuditRecord) {
    val copy = rememberAdvancedCopy(session)
    val entry = found.entry
    val who = found.actors.name(entry.text("actorType"), entry.text("actorId"))
    val action = words.action(entry.text("action"))
    val facts = listOf(
        session.adminText("operations.audit.when") to copy.dateTime(entry.text("createdAt")),
        session.adminText("operations.audit.who") to
            who + " · " + AdvancedActors.kind(session, entry.text("actorType")),
        session.adminText("operations.audit.what") to action,
        session.adminText("operations.audit.outcomeLabel") to words.outcome(entry.text("outcome")).first,
        session.adminText("operations.audit.why") to entry.text("reason"),
        session.adminText("operations.audit.record") to
            listOf(entry.text("resourceType"), entry.text("resourceId")).filter { it.isNotEmpty() }.joinToString(" "),
        session.adminText("operations.audit.team") to found.team,
        session.adminText("operations.audit.project") to found.project,
        session.adminText("operations.audit.conversation") to entry.text("channelId"),
    )
    NessieSection(title = session.adminText("operations.audit.whatHappened")) {
        facts.filter { it.second.isNotEmpty() }.forEach { (label, value) ->
            key(label) { NessieValueRow(label, value) }
        }
    }
    val metadata = entry.optJSONObject("metadata")
    if (metadata != null && metadata.length() > 0) {
        NessieSectionHeader(session.adminText("operations.audit.details"))
        metadata.keys().asSequence().sorted().forEach { field ->
            key(field) { AdvancedCopyField(session, field, metadata.advancedReadable(field)) }
        }
    }
    val record = listOf(
        session.adminText("operations.audit.actionCode") to entry.text("action"),
        session.adminText("operations.audit.actor") to entry.text("actorType") + " " + entry.text("actorId"),
        session.adminText("operations.audit.request") to entry.text("requestId"),
        session.adminText("operations.audit.ipAddress") to entry.text("ipAddress"),
        session.adminText("operations.audit.browserOrApp") to entry.text("userAgent"),
        session.adminText("operations.audit.entry") to entry.id,
    )
    NessieSectionHeader(session.adminText("operations.audit.theRecord"))
    record.filter { it.second.isNotEmpty() }.forEach { (label, value) ->
        key(label) { AdvancedCopyField(session, label, value) }
    }
    fun trail(filter: String, value: String) =
        session.open(advancedPath("/admin/security", "tab" to "audit", filter to value))
    NessieSection(title = session.adminText("operations.audit.related")) {
        NessieListRow(
            session.adminText("operations.audit.everythingNameDid", "name" to who), titleLines = 3,
            accessory = NessieRowAccessory.Chevron, onClick = { trail("actor", entry.text("actorId")) },
        )
        NessieListRow(
            session.adminText("operations.audit.everyActionEntry", "action" to action), titleLines = 3,
            accessory = NessieRowAccessory.Chevron, onClick = { trail("action", entry.text("action")) },
        )
    }
}

/** Text as it is; anything else as the record keeps it. */
internal fun JSONObject.advancedReadable(name: String): String = when (val value = opt(name)) {
    is JSONObject -> value.toString(2)
    is JSONArray -> value.toString(2)
    null -> ""
    else -> value.toString()
}
