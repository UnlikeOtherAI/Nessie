package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The sharing read and its writes. */
internal object AdminComputerSharing {
    suspend fun read(session: AdminSession, id: String): JSONObject {
        val sharing = session.get(adminComputerPath(id, "/sharing?teamId=${adminQuery(session.viewer.teamId)}"))
        check(sharing.text("executorId") == id && sharing.text("teamId") == session.viewer.teamId)
        return sharing
    }

    suspend fun change(session: AdminSession, id: String, change: JSONObject) {
        session.put(
            adminComputerPath(id, "/sharing"),
            JSONObject().put("teamId", session.viewer.teamId).put("change", change),
        )
    }

    fun team(enabled: Boolean): JSONObject = JSONObject().put("kind", "team").put("enabled", enabled)

    /** A null role takes the person off. */
    fun person(userId: String, role: String?): JSONObject =
        JSONObject().put("kind", "person").put("userId", userId).put("role", role ?: JSONObject.NULL)

    fun project(projectId: String, enabled: Boolean): JSONObject =
        JSONObject().put("kind", "project").put("projectId", projectId).put("enabled", enabled)
}

internal fun AdminSession.computerAccessWords(access: JSONObject): String = when (access.text("kind")) {
    "owner" -> adminText("computersHome.access.yours")
    "person" -> adminText(
        "computersHome.access.person", "name" to access.obj("owner").text("name").ifEmpty { unknownUser() },
    )
    "project" -> adminText(
        "computersHome.access.project",
        "project" to access.rows("projects").firstOrNull()?.text("name").orEmpty()
            .ifEmpty { adminText("computersHome.access.privateProject") },
    )
    else -> adminText("computersHome.access.team", "team" to viewer.teamName)
}

private fun AdminSession.computerAudience(access: JSONObject, sharing: JSONObject): String {
    if (sharing.optBoolean("everyone")) return adminText("computersHome.access.team", "team" to viewer.teamName)
    val named = sharing.rows("people").count { it.text("userId") != sharing.text("ownerUserId") }
    val includesReader = access.text("kind") in listOf("owner", "person")
    val people = if (includesReader) named else named + 1
    val projects = sharing.rows("projects").size
    if (people == 0 && projects == 0) return adminText("computersHome.sharing.onlyYou")
    val peopleWords = adminText("computersHome.sharing.people_${computerForm(people)}", "count" to people)
    val projectWords = adminText("computersHome.sharing.projects_${computerForm(projects)}", "count" to projects)
    val pair = arrayOf<Pair<String, Any?>>("people" to peopleWords, "projects" to projectWords)
    val both = people > 0 && projects > 0
    val others = if (both) adminText("computersHome.sharing.both", *pair)
    else if (projects > 0) projectWords else peopleWords
    if (!includesReader) return others
    return if (both) adminText("computersHome.sharing.youAndBoth", *pair)
    else adminText("computersHome.sharing.youAnd", "others" to others)
}

/** One computer in the list: its state, and who can use it with the two fast changes. */
@Composable
internal fun AdminComputerRow(
    session: AdminSession,
    record: JSONObject,
    running: Int,
    syncing: Boolean,
    actions: PageActions,
) {
    var attempt by remember { mutableIntStateOf(0) }
    val revision = LocalGrantRevision.current
    var access by remember(attempt, actions.version, revision) { mutableStateOf(Read<JSONObject>()) }
    LaunchedEffect(attempt, actions.version, revision) {
        access = if (session.viewer.teamId.isEmpty()) Read(loading = false, denied = true)
        else try {
            Read(value = AdminComputerSharing.read(session, record.id), loading = false)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val refused = (error as? PageFailure)?.code == "HTTP_403"
            Read(loading = false, denied = refused, failed = !refused)
        }
    }
    val presence = adminComputerPresence(record)
    val os = record.obj("platformFacts").obj("platform").text("os")
    val detail = devDetails(
        session.computerOs(os),
        session.computerPresenceLabel(presence),
        if (adminComputerConnected(presence)) "" else session.adminText(
            "computersHome.table.lastSeen", "when" to session.computerAgo(record.text("lastSeenAt")),
        ),
        if (running == 0) "" else session.adminText(
            "computersHome.table.running_${session.computerForm(running)}", "count" to running,
        ),
        if (syncing) session.adminText("computersHome.table.syncing") else "",
    )
    val read = access.value
    val summary = when {
        access.denied -> session.computerAccessWords(record.obj("viewerAccess"))
        access.failed -> session.adminText("computersHome.sharing.loadFailed")
        read == null -> session.adminText("computersHome.sharing.loading")
        else -> session.computerAudience(record.obj("viewerAccess"), read)
    }
    Row(verticalAlignment = Alignment.CenterVertically) {
        AdminComputerRowBody(session, record, detail, summary, presence)
        if (access.failed) {
            NessieButton(
                session.adminText("computersHome.sharing.retry"), { attempt++ },
                variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact,
            )
        } else if (read != null && actions.busy == null) {
            NessieMoreButton(listOf(session.computerChoices(record, read, actions)))
        }
    }
}

@Composable
private fun RowScope.AdminComputerRowBody(
    session: AdminSession, record: JSONObject, detail: String, summary: String, presence: String,
) {
    NessieListRow(
        record.text("label"), Modifier.weight(1f), subtitle = "$detail\n$summary",
        leading = NessieRowLeading.Dot(adminComputerTone(presence)), accessory = NessieRowAccessory.Chevron,
        subtitleLines = 5, onClick = { session.open("/admin/computers/${segment(record.id)}") },
    )
}

private fun AdminSession.computerChoices(
    record: JSONObject, sharing: JSONObject, actions: PageActions,
): List<NessieMenuItem> {
    val everyone = sharing.optBoolean("everyone")
    val others = sharing.rows("people").filter { it.text("userId") != sharing.text("ownerUserId") }
    val projects = sharing.rows("projects")
    val alone = !everyone && projects.isEmpty() && others.isEmpty()
    fun write(work: suspend () -> Unit) =
        actions.computerWrite(record.id, adminText("computersHome.sharing.saveFailed"), work)
    val items = mutableListOf<NessieMenuItem>()
    if (record.obj("viewerAccess").text("kind") == "owner") {
        items += NessieMenuItem(adminText("computersHome.sharing.justMe"), isSelected = alone) {
            if (!alone) write {
                // The team, every named person and every project come off, one write each.
                if (everyone) AdminComputerSharing.change(this, record.id, AdminComputerSharing.team(false))
                others.forEach {
                    AdminComputerSharing.change(
                        this, record.id, AdminComputerSharing.person(it.text("userId"), null),
                    )
                }
                projects.forEach {
                    AdminComputerSharing.change(
                        this, record.id, AdminComputerSharing.project(it.text("projectId"), false),
                    )
                }
            }
        }
    }
    items += NessieMenuItem(
        adminText("computersHome.access.team", "team" to viewer.teamName), isSelected = everyone,
    ) {
        if (!everyone) write { AdminComputerSharing.change(this, record.id, AdminComputerSharing.team(true)) }
    }
    items += NessieMenuItem(adminText("computersHome.sharing.manage")) {
        open("/admin/computers/${segment(record.id)}?tab=people")
    }
    return items
}
