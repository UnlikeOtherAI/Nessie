package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.unit.dp
import java.time.Duration
import java.time.Instant
import org.json.JSONObject
import works.nessie.ui.*

internal class DevModelRowActions(
    val replace: (JSONObject) -> Unit, val move: (Int) -> Unit, val duplicate: () -> Unit,
    val restore: () -> Unit, val delete: () -> Unit,
)

internal fun devModelWorkType(session: PageSession, row: JSONObject): String =
    if (row.isNull("workTypeKey")) row.text("workTypeCustom")
    else session.devWord("modelPreferences.workTypes", row.text("workTypeKey"))

private fun devModelBadge(
    row: JSONObject, model: JSONObject?, noComputers: Boolean,
): Pair<String, NessieTone>? {
    val slug = row.text("modelSlug")
    if (slug.isEmpty()) return null
    if (model == null) {
        if (DevModelPreferences.preset(row)?.slug != slug) return "customSlug" to NessieTone.Warning
        return (if (noComputers) "notChecked" else "notReported") to NessieTone.Neutral
    }
    return when {
        noComputers -> "notChecked" to NessieTone.Neutral
        !model.optBoolean("online") -> "offline" to NessieTone.Warning
        model.text("kind") == "alias" -> "alias" to NessieTone.Neutral
        else -> "live" to NessieTone.Success
    }
}

/** One priority of the table: what it is, what is wrong with it, and its fields when the reader may edit. */
@Composable
internal fun DevModelRow(
    session: PageSession, row: JSONObject, index: Int, count: Int, models: List<JSONObject>,
    editable: Boolean, noComputers: Boolean, hint: String?, actions: DevModelRowActions,
) {
    val model = DevModelPreferences.model(row, models)
    val origin = when {
        row.isNull("presetKey") -> "custom" to NessieTone.Neutral
        row.optBoolean("editedFromDefault") -> "edited" to NessieTone.Accent
        else -> "default" to NessieTone.Neutral
    }
    val name = DevModelPreferences.name(row, models)
        .ifEmpty { session.dev("modelPreferences.picker.chooseModel") }
    val effort = row.text("effort")
    val limit = row.text("maxEffort")
    NessieCard {
        NessieListRow("${index + 1}. $name",
            subtitle = devDetails(devModelWorkType(session, row), if (editable) "" else row.text("notes")),
            meta = when {
                editable || effort.isEmpty() -> null
                limit.isEmpty() -> effort
                else -> session.dev("modelPreferences.effort.readonlyRange", "effort" to effort, "max" to limit)
            }, subtitleLines = 4,
            leading = row.text("modelSlug").takeIf(String::isNotEmpty)?.let { slug ->
                modelVendorMark(DevModelPreferences.vendor(slug, models), name)?.let(NessieRowLeading::Mark)
                    ?: NessieRowLeading.Avatar(name, shape = NessieAvatarShape.Tile)
            })
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            devModelBadge(row, model, noComputers)?.let { (badge, tone) ->
                NessiePill(session.dev("modelPreferences.badges.$badge"), tone = tone)
            }
            NessiePill(session.dev("modelPreferences.badges.${origin.first}"), tone = origin.second)
        }
        DevModelWarnings(session, row, model, models, noComputers, editable, hint, actions.replace)
        if (!editable) return@NessieCard
        DevModelFields(session, row, models, actions.replace)
        val number = index + 1
        NessieMoreButton(listOf(listOfNotNull(
            if (index > 0) NessieMenuItem(session.dev("modelPreferences.reorder.up", "index" to number),
                id = "up") { actions.move(-1) } else null,
            if (index < count - 1) NessieMenuItem(session.dev("modelPreferences.reorder.down", "index" to number),
                id = "down") { actions.move(1) } else null,
            NessieMenuItem(session.dev("modelPreferences.actions.duplicate"), id = "copy") { actions.duplicate() },
            if (origin.first == "edited" && DevModelPreferences.preset(row) != null) {
                NessieMenuItem(session.dev("modelPreferences.actions.resetRow"), id = "reset") { actions.restore() }
            } else null,
            NessieMenuItem(session.dev("modelPreferences.actions.delete"), id = "delete", destructive = true) {
                actions.delete()
            },
        )))
    }
}

@Composable
private fun DevModelWarnings(
    session: PageSession, row: JSONObject, model: JSONObject?, models: List<JSONObject>, noComputers: Boolean,
    editable: Boolean, hint: String?, replace: (JSONObject) -> Unit,
) {
    fun warning(key: String, vararg values: Pair<String, Any?>) =
        session.dev("modelPreferences.warnings.$key", *values)
    val slug = row.text("modelSlug")
    val name = model?.text("displayName").orEmpty()
    if (!noComputers && model != null && !model.optBoolean("online")) {
        NessieNotice(warning("modelOffline", "name" to name), tone = NessieTone.Warning)
    }
    val stale = DevModelPreferences.stale(row, models)
    if (stale.isNotEmpty()) {
        val offered = DevModelPreferences.efforts(model)
        val effort = row.text("effort")
        val primary = effort in stale
        NessieNotice(
            warning(if (primary) "stalePrimary" else "staleEscalation",
                "name" to name, "levels" to stale.joinToString(", "), "kept" to effort),
            tone = NessieTone.Warning)
        if (editable) {
            val fix = when {
                !primary -> warning("removeLevel", "level" to stale.first())
                offered.isNotEmpty() -> warning("useLevel", "level" to offered.last())
                else -> warning("clearEffort")
            }
            NessieButton(fix, size = NessieButtonSize.Compact, onClick = {
                val kept = if (effort in offered) effort else offered.lastOrNull().orEmpty()
                replace(DevModelPreferences.withEffort(row, kept, offered).apply {
                    if (!row.isNull("presetKey")) put("editedFromDefault", true)
                })
            })
        }
    }
    if (slug.isNotEmpty() && model == null) {
        if (DevModelPreferences.preset(row)?.slug != slug) {
            NessieNotice(warning("customSlug"), tone = NessieTone.Warning)
        } else if (!noComputers) NessieNotice(warning("presetNotReported"))
    }
    if (!DevModelPreferences.isComplete(row)) {
        val missing = when {
            slug.isNotEmpty() -> "workType"
            devModelWorkType(session, row).isEmpty() -> "both"
            else -> "model"
        }
        NessieNotice(warning("incomplete.$missing"))
    }
    if (hint != null) NessieNotice(hint, tone = NessieTone.Warning)
}

@Composable
private fun DevModelFields(
    session: PageSession, row: JSONObject, models: List<JSONObject>, change: (JSONObject) -> Unit,
) {
    val slug = row.text("modelSlug")
    val efforts = DevModelPreferences.efforts(DevModelPreferences.model(row, models))
    fun apply(next: JSONObject) {
        change(next.apply { if (!row.isNull("presetKey")) put("editedFromDefault", true) })
    }
    fun copy() = JSONObject(row.toString())
    fun pick(value: String) = apply(DevModelPreferences.withModel(row, value, models))
    DevChoice(session.dev("modelPreferences.columns.model"), slug,
        (models.map { it.text("slug") } + slug).distinct()
            .map { it to it.ifBlank { session.dev("modelPreferences.picker.chooseModel") } },
        true, ::pick)
    // A model no computer reports is typed, not picked.
    NessieTextField(slug, ::pick, session.dev("modelPreferences.picker.modelPlaceholder"))
    val presets = DevModelPreferences.workTypeKeys.map {
        it to session.devWord("modelPreferences.workTypes", it)
    }
    val custom = "__custom"
    DevChoice(session.dev("modelPreferences.columns.workType"),
        if (row.isNull("workTypeKey")) custom else row.text("workTypeKey"),
        presets + (custom to session.dev("modelPreferences.picker.workTypePlaceholder")), true) { value ->
        apply(if (value == custom) copy().put("workTypeKey", JSONObject.NULL)
        else copy().put("workTypeKey", value).put("workTypeCustom", ""))
    }
    if (row.isNull("workTypeKey")) {
        NessieTextField(row.text("workTypeCustom"), { apply(copy().put("workTypeCustom", it)) },
            session.dev("modelPreferences.columns.workType"))
    }
    NessieTextField(row.text("notes"), { apply(copy().put("notes", it)) },
        session.dev("modelPreferences.columns.notes"))
    if (efforts.isEmpty()) return
    DevChoice(session.dev("modelPreferences.columns.effort"), row.text("effort"),
        listOf("" to session.dev("modelPreferences.effort.modelDefault")) + efforts.map { it to it }, true) {
        apply(DevModelPreferences.withEffort(row, it, efforts))
    }
    val higher = DevModelPreferences.higher(row.text("effort"), efforts)
    if (higher.isNotEmpty()) DevChoice(session.dev("modelPreferences.effort.upTo"), row.text("maxEffort"),
        listOf("" to session.dev("modelPreferences.effort.same")) + higher.map { it to it }, true) {
        apply(copy().put("maxEffort", it.ifEmpty { JSONObject.NULL }))
    }
}

private fun devModelSeen(session: PageSession, model: JSONObject): String {
    fun models(key: String, count: Int) = session.devCount("modelPreferences.models.$key", count)
    if (model.optBoolean("online")) {
        return model.text("where").ifEmpty { models("computers", model.optInt("onlineComputers")) }
    }
    val seen = devInstant(model.text("lastSeenAt")) ?: return session.dev("modelPreferences.models.offline")
    val minutes = Duration.between(seen, Instant.now()).toMinutes().coerceAtLeast(0).toInt()
    return when {
        minutes < 1 -> session.dev("modelPreferences.models.offlineRecent")
        minutes < 60 -> models("offlineMinutes", minutes)
        minutes < 1_440 -> models("offlineHours", minutes / 60)
        else -> models("offlineDays", minutes / 1_440)
    }
}

/** What the team's computers can run now, or could when they were last seen. */
@Composable
internal fun DevModelCatalog(session: PageSession, view: JSONObject, canAdd: Boolean, add: (JSONObject) -> Unit) {
    val models = view.rows("availableModels")
    val computers = view.optInt("connectedComputers")
    NessieSection(title = session.dev("modelPreferences.models.title")) {
        if (view.optBoolean("discoveryIncomplete")) {
            NessieNotice(session.dev("modelPreferences.models.discoveryIncomplete"), tone = NessieTone.Warning)
        }
        if (computers == 0 && models.isEmpty()) {
            NessieNotice(session.dev("modelPreferences.empty.body"),
                title = session.dev("modelPreferences.empty.title"))
            NessieButton(session.dev("modelPreferences.empty.openComputers"),
                onClick = { session.open("/admin/computers") })
        } else {
            val online = models.count { it.optBoolean("online") }
            val kind = if (online == models.size) "summaryAll" else "summaryPartial"
            CardText(session.devCount("modelPreferences.models.$kind", computers)
                .replace("{{models}}", online.toString()).replace("{{online}}", online.toString())
                .replace("{{total}}", models.size.toString()))
        }
        models.forEach { model ->
            val efforts = DevModelPreferences.efforts(model)
            NessieListRow(model.text("displayName"),
                subtitle = devDetails(devModelSeen(session, model),
                    if (efforts.isEmpty()) session.dev("modelPreferences.models.fixedEffort")
                    else efforts.joinToString(", ")),
                leading = NessieRowLeading.Dot(
                    if (model.optBoolean("online")) NessieTone.Success else NessieTone.Neutral),
                subtitleLines = 3)
            if (canAdd) NessieButton(
                session.dev("modelPreferences.models.addRowFor", "name" to model.text("displayName")),
                size = NessieButtonSize.Compact, onClick = { add(model) })
        }
    }
}
