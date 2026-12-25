package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private data class SourceDetail(
    val source: JSONObject,
    val people: List<JSONObject>,
    val definitions: List<JSONObject>,
)

/** One source: its health and what fixes it, what its states, fields and people mean here, and disconnecting. */
@Composable
internal fun ProjectSourceDetail(
    settings: BoardSettings, source: JSONObject, canModify: Boolean, close: () -> Unit,
) {
    val session = settings.session
    // A source can belong to another project whose board shows it.
    val projectPath = "/api/v1/tasks/projects/${segment(source.text("projectId"))}"
    val path = "$projectPath/sources/${segment(source.id)}"
    var confirming by remember(source.id) { mutableStateOf(false) }

    val read = readPage("source" to source.id, settings.actions.version) {
        SourceDetail(
            session.projObj(path), session.projRows("/api/v1/tasks/assignees"),
            session.projRows("$projectPath/fields"),
        )
    }

    fun act(action: String, failure: String) =
        settings.change(failure) { session.exchange("$path/$action", "POST", JSONObject()) }

    val health = source.text("healthState")
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        NessiePageMargin {
            NessieNotice(
                session.projSourceSummary(source),
                tone = if (health == "active") NessieTone.Info else NessieTone.Warning,
            )
        }
        if (canModify) {
            NessieSection {
                // The one thing that fixes a health state from here, as on the web.
                val remedy = mapOf("active" to "pause", "paused" to "resume", "error" to "retryNow")[health]
                if (remedy != null) {
                    NessieListRow(
                        session.proj("sourceSettings.remedy.$remedy"),
                        onClick = {
                            act(if (remedy == "retryNow") "retry" else remedy, "sourceSettings.changeError")
                        },
                    )
                }
                val syncing = projectSourceSyncing(source)
                NessieListRow(
                    session.proj(if (syncing) "sourceSettings.syncing" else "sourceSettings.syncNow"),
                    onClick = { act("sync", "sourceSettings.syncError") }.takeUnless { syncing },
                )
            }
        }
        val detail = read.value
        when {
            detail == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            detail == null -> NessieErrorState(
                session.proj("boardSettings.sourcesError"), onRetry = settings.actions::refresh,
            )
            else -> SourceMappings(settings, path, detail, canModify)
        }
        if (canModify && source.text("provider") == "linear") {
            // Only the person who connected the Linear account configures its boards.
            if (source.text("connectionOwnerUserId") == session.route.user) {
                key(source.id) { ProjectLinearBoards(settings, source.id, source.text("projectId")) }
            } else {
                NessiePageMargin { NessieNotice(session.proj("linearBoards.ownerOnly")) }
            }
        }
        if (canModify) {
            NessieSection {
                NessieListRow(
                    session.proj("sourceSettings.remove"),
                    leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
                    destructive = true, onClick = { confirming = true },
                )
            }
        }
    }
    NessieConfirm(
        isPresented = confirming,
        title = session.proj(
            "sourceSettings.removeTitle", "provider" to projectsProviderName(source.text("provider")),
            "name" to source.text("name"),
        ),
        confirmTitle = session.proj("sourceSettings.remove"), cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            confirming = false
            settings.change("sourceSettings.removeError") {
                session.exchange(path, "DELETE")
                close()
            }
        },
        onDismiss = { confirming = false },
        message = session.proj("sourceSettings.removeBody"),
    )
}

/** The three tables depend on each other, so the server takes them as one document. */
private fun saveMappings(
    settings: BoardSettings, path: String, held: JSONObject, states: List<JSONObject> = held.rows("stateMapping"),
    fields: List<JSONObject> = held.rows("fieldMappings"), person: Pair<String, String>? = null,
) {
    val links = held.rows("members").map { member ->
        val id = member.text("externalUserId")
        val existing = held.rows("identityLinks").firstOrNull { it.text("externalUserId") == id }
        val user = if (person?.first == id) person.second else existing?.text("userId").orEmpty()
        val agent = existing?.text("agentId").orEmpty()
        // An agent's link is kept until a person is chosen: saving another row never severs it.
        JSONObject().put("externalUserId", id).put("externalDisplayName", member.text("displayName"))
            .put("userId", user.ifEmpty { null } ?: JSONObject.NULL)
            .put("agentId", agent.takeIf { user.isEmpty() && it.isNotEmpty() } ?: JSONObject.NULL)
    }
    val body = JSONObject().put("stateMapping", JSONArray(states)).put("fieldMappings", JSONArray(fields))
        .put("identityLinks", JSONArray(links))
    settings.change("sourceSettings.mappingSaveError") { settings.session.exchange("$path/mappings", "PUT", body) }
}

private fun copyOf(entry: JSONObject) = JSONObject(entry.toString())

@Composable
private fun SourceMappings(settings: BoardSettings, path: String, detail: SourceDetail, canModify: Boolean) {
    val session = settings.session
    val held = detail.source
    val provider = projectsProviderName(held.text("provider"))
    val editable = canModify && !settings.busy
    if (!held.optBoolean("managedBoards")) SourceStates(settings, path, held, canModify, editable)
    SourceFields(settings, path, detail, editable)

    NessiePageMargin {
        NessieNotice(
            session.proj("sourceSettings.peopleDescription", "provider" to provider),
        )
    }
    val members = held.rows("members")
    if (members.isEmpty()) {
        NessiePageMargin {
            NessieNotice(session.proj("sourceSettings.waitingPeople"))
        }
    }
    members.forEach { member ->
        val id = member.text("externalUserId")
        val link = held.rows("identityLinks").firstOrNull { it.text("externalUserId") == id }
        val byEmail = link?.text("matchedBy") == "email" && link.text("userId").isNotEmpty()
        NessiePageMargin {
            NessieFormField(
                member.text("displayName"),
                help = projDetails(
                    member.text("email"), if (byEmail) session.proj("sourceSettings.matchedByEmail") else "",
                ),
            ) {
                NessieSelect(
                    session.proj("sourceSettings.identityFor", "name" to member.text("displayName")),
                    value = link?.text("userId").orEmpty(),
                    onChange = { user -> saveMappings(settings, path, held, person = id to user) },
                    options = listOf(NessieOption("", session.proj("sourceSettings.notLinked"))) +
                        detail.people.map { NessieOption(it.id, it.text("displayName")) },
                    enabled = editable,
                )
            }
        }
    }

    val owner = held.text("connectionOwnerDisplayName")
    val readOnly = held.text("writeMode") == "read_only"
    NessiePageMargin {
        NessieFormField(
            session.proj("sourceSettings.writeMode"),
            help = if (readOnly) {
                session.proj("sourceSettings.readOnlyDescription", "provider" to provider)
            } else {
                session.proj(
                    "sourceSettings.readWriteDescription", "provider" to provider,
                    "owner" to owner.ifEmpty { session.proj("sourceSettings.connectionOwner") },
                )
            },
        ) {
            NessieSegmentedControl(
                session.proj("sourceSettings.writeMode"),
                value = held.text("writeMode"),
                onChange = { mode ->
                    if (editable) {
                        settings.change("sourceSettings.writeModeError") {
                            session.exchange(path, "PATCH", JSONObject().put("writeMode", mode))
                        }
                    }
                },
                options = listOf(
                    NessieOption("read_only", session.proj("sourceSettings.readOnly")),
                    NessieOption("read_write", session.proj("sourceSettings.readWrite")),
                ),
            )
        }
    }
}

@Composable
private fun SourceStates(
    settings: BoardSettings, path: String, held: JSONObject, canModify: Boolean, editable: Boolean,
) {
    val session = settings.session
    val mapping = held.rows("stateMapping")
    NessiePageMargin {
        NessieNotice(
            session.proj("sourceSettings.statesDescription", "provider" to projectsProviderName(held.text("provider"))),
        )
    }
    if (mapping.isEmpty()) {
        NessiePageMargin {
            NessieNotice(session.proj("sourceSettings.waitingStates"))
        }
    }
    mapping.forEach { entry ->
        val stateId = entry.text("externalStateId")
        val category = entry.text("category")
        NessiePageMargin {
            NessieFormField(entry.text("externalStateName")) {
                NessieSelect(
                    session.proj("sourceSettings.categoryFor", "name" to entry.text("externalStateName")),
                    value = category,
                    onChange = { next ->
                        val states = mapping.map { row ->
                            val value = copyOf(row)
                            if (row.text("externalStateId") != stateId) return@map value
                            value.put("category", next.ifEmpty { null } ?: JSONObject.NULL)
                            // Moving a status to another column must not quietly make it a second default there.
                            if (category != next) value.put("isDefaultForCategory", false)
                            value
                        }
                        saveMappings(settings, path, held, states = states)
                    },
                    options = listOf(NessieOption("", session.proj("sourceSettings.notMapped"))) +
                        listOf("todo", "in_progress", "review", "done").map {
                            NessieOption(it, session.proj("boardSettings.stage.$it"))
                        } + NessieOption("archived", session.proj("sourceSettings.archived")),
                    enabled = editable,
                )
            }
        }
        if (category.isNotEmpty() && category != "archived") {
            NessieSwitchRow(
                session.proj("sourceSettings.default"),
                value = entry.optBoolean("isDefaultForCategory"),
                onChange = { on ->
                    if (on) {
                        val states = mapping.map { row ->
                            val value = copyOf(row)
                            if (row.text("category") == category) {
                                value.put("isDefaultForCategory", row.text("externalStateId") == stateId)
                            }
                            value
                        }
                        saveMappings(settings, path, held, states = states)
                    }
                },
                lockedReason = if (canModify) null else "",
            )
        }
    }
}

@Composable
private fun SourceFields(
    settings: BoardSettings, path: String, detail: SourceDetail, editable: Boolean,
) {
    val session = settings.session
    val held = detail.source
    var rows = held.rows("fields").map { Triple(it.text("key"), it.text("label"), it.text("type")) }
    val carriesLabels = !(held.text("provider") == "github" && held.obj("container").text("kind") == "project")
    if (carriesLabels && rows.none { it.first == "labels" }) {
        rows = rows + Triple("labels", session.proj("sourceSettings.nativeLabels"), "labels")
    }
    NessiePageMargin {
        NessieNotice(
            session.proj("sourceSettings.fieldsDescription", "provider" to projectsProviderName(held.text("provider"))),
        )
    }
    if (rows.isEmpty()) {
        NessiePageMargin {
            NessieNotice(session.proj("sourceSettings.waitingFields"))
        }
    }
    rows.forEach { (key, label, type) ->
        val mapped = held.rows("fieldMappings").firstOrNull { it.text("externalKey") == key }?.text("target").orEmpty()
        val labels = key == "labels"
        val native = if (labels) {
            listOf(NessieOption("native:labels", session.proj("sourceSettings.nativeLabels")))
        } else {
            listOf(
                NessieOption("native:priority", session.proj("taskDialog.priority.label")),
                NessieOption("native:dueDate", session.proj("taskDialog.deadline")),
                NessieOption("native:storyPoints", session.proj("backlog.storyPoints")),
                NessieOption("native:detail", session.proj("taskDialog.details")),
            )
        }
        // A labels row that still names a custom field keeps it, so an older mapping is shown as it is.
        val custom = detail.definitions.filter { !labels || mapped == "field:${it.id}" }
        NessiePageMargin {
            NessieFormField(label, help = type) {
                NessieSelect(
                    session.proj("sourceSettings.targetFor", "name" to label),
                    value = mapped,
                    onChange = { target ->
                        var next = held.rows("fieldMappings").filter { it.text("externalKey") != key }
                        if (target.isNotEmpty()) {
                            next = next + JSONObject().put("externalKey", key).put("externalLabel", label)
                                .put("target", target)
                        }
                        saveMappings(settings, path, held, fields = next)
                    },
                    options = listOf(NessieOption("", session.proj("sourceSettings.notImported"))) + native +
                        custom.map { NessieOption("field:${it.id}", it.text("name")) },
                    enabled = editable,
                )
            }
        }
    }
}
