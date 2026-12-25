package works.nessie.chat

import java.text.Collator

// The fields of a trigger that reads a space's documents as they change (`TriggerDocument.tsx`).

private fun AutoTriggerModel.document(typed: Boolean = false, edit: (AutoDocumentForm) -> AutoDocumentForm) =
    change(typed) { it.copy(document = edit(it.document)) }

internal fun AutoLines.documentFields(model: AutoTriggerModel) {
    val now = model.form.document
    val order = Collator.getInstance(session.page.copy.locale)
    val tree = AutoPageTree(model.pages.rows(model.pagesPath), now.spaceId, order)
    if (model.spacesPath != null && model.spaces.failure != null) pending(model.spaces, prefix = "spaces-")
    place(model, tree)
    pageFields(model, tree)
    labelFields(model, tree)
    kindFields(model, tree)
    select("fire", adminText("triggers.document.fireOnLabel"), now.fireOn, listOf(
        "save" to adminText("triggers.document.fireOn.save"),
        "publish" to adminText("triggers.document.fireOn.publish"))) { next ->
        model.document { it.copy(fireOn = next) }
    }
    toggle("edits", adminText("triggers.document.includeAgentEdits"), now.agentEdits,
        adminText("triggers.document.includeAgentEditsHelp")) {
        model.document { it.copy(agentEdits = !it.agentEdits) }
    }
    refused(model, "fireOn")
    refused(model, "includeAgentEdits")
    val seconds = now.quiet.trim().toIntOrNull() ?: 0
    field("quiet", adminText("triggers.document.quietWindow"), now.quiet, verbatim = true,
        detail = adminText("triggers.document.quietHelp", "window" to if (seconds > 0) quiet(seconds) else ""),
        error = model.errors["quietSeconds"]) { text -> model.document(typed = true) { it.copy(quiet = text) } }
    field("instructions", adminText("triggers.document.instructions"), now.instructions, area = true,
        placeholder = adminText("triggers.document.instructionsExample"),
        detail = adminText("triggers.document.instructionsHelp"), error = model.errors["instructions"]) { text ->
        model.document(typed = true) { it.copy(instructions = text) }
    }
}

/** "45 s", "1 h 30 min": a quiet window as a person says it (`formatQuietWindow`). */
internal fun AutoLines.quiet(seconds: Int): String = Auto.joined(
    (seconds / 3600).takeIf { it > 0 }?.let { adminText("triggers.document.duration.hours", "count" to it) },
    (seconds % 3600 / 60).takeIf { it > 0 }?.let { adminText("triggers.document.duration.minutes", "count" to it) },
    (seconds % 60).takeIf { it > 0 }?.let { adminText("triggers.document.duration.seconds", "count" to it) },
    separator = " ")

private fun AutoLines.place(model: AutoTriggerModel, tree: AutoPageTree) {
    val now = model.form.document
    val offered = model.spaces.rows(model.spacesPath)
        .filter { it.id == now.spaceId || autoNarrower(session, it) == null } +
        listOfNotNull(model.space.value(model.spacePath)?.takeIf { it.id == now.spaceId })
    select("space", adminText("triggers.document.space"), now.spaceId,
        offered.map { it.id to Auto.joined(it["name"].text, autoNarrower(session, it)) },
        adminText("triggers.document.noSpace")) { id ->
        model.pageFilter = ""
        model.document { it.copy(spaceId = id, folderId = "", pages = emptyList()) }
    }
    notice("space-help", adminText("triggers.document.spaceAudienceHelp"))
    refused(model, "spaceId")
    select("folder", adminText("triggers.document.folder"), now.folderId,
        listOf("" to adminText("triggers.document.wholeSpace")) + tree.folders) { id ->
        model.document { it.copy(folderId = id, pages = tree.keep(it.pages, id, it.kinds)) }
    }
    notice("folder-help", adminText("triggers.document.folderHelp"))
    refused(model, "folderPageId")
}

private fun AutoLines.pageFields(model: AutoTriggerModel, tree: AutoPageTree) {
    val now = model.form.document
    val watched = tree.watched(now.folderId, now.kinds)
    val wanted = model.pageFilter.trim()
    field("page-filter", adminText("triggers.document.pages"), model.pageFilter, verbatim = true,
        placeholder = if (now.folderId.isEmpty()) adminText("triggers.document.everyPageSpace")
            else adminText("triggers.document.everyPageFolder"),
        detail = adminText("triggers.document.pagesHelp", "max" to AutoDocumentForm.MAX_PAGES)) {
        model.pageFilter = it
    }
    val found = watched.map { it.first }.toSet()
    val gone = now.pages.filter { it !in found }.map { it to adminText("triggers.document.unlistedPage") }
    val chosen = watched.filter { it.first in now.pages }
    val rest = watched.filter { it.first !in now.pages && it.second.contains(wanted, ignoreCase = true) }
    for ((id, title) in gone + chosen + rest) {
        val on = id in now.pages
        val flip = { model.document { it.copy(pages = Auto.toggled(it.pages, id, !on)) } }
        toggle("page-$id", title, on, run = if (on || now.pages.size < AutoDocumentForm.MAX_PAGES) flip else null)
    }
    refused(model, "pageIds")
}

private fun AutoLines.labelFields(model: AutoTriggerModel, tree: AutoPageTree) {
    val now = model.form.document
    val full = now.labels.size >= AutoDocumentForm.MAX_LABELS
    val typed = model.labelDraft.trim()
    field("label", adminText("triggers.document.labels"), model.labelDraft, verbatim = true, disabled = full,
        placeholder = adminText("triggers.document.anyLabel"),
        detail = adminText("triggers.document.labelsHelp")) { model.labelDraft = it }
    if (typed.isNotEmpty() && typed !in now.labels) {
        button("add-label", adminText("triggers.document.watchLabel", "label" to typed), disabled = full) {
            model.labelDraft = ""
            model.document { it.copy(labels = it.labels + typed) }
        }
    }
    for (name in (now.labels + tree.labels(now.folderId, now.kinds)).distinct()) {
        val on = name in now.labels
        val flip = { model.document { it.copy(labels = Auto.toggled(it.labels, name, !on)) } }
        toggle("label-$name", name, on, run = if (on || !full) flip else null)
    }
    refused(model, "labels")
}

private fun AutoLines.kindFields(model: AutoTriggerModel, tree: AutoPageTree) {
    fun kind(id: String, label: String, detail: String) {
        val on = id in model.form.document.kinds
        toggle("kind-$id", label, on, detail) {
            model.document {
                val kinds = Auto.toggled(it.kinds, id, !on)
                it.copy(kinds = kinds, pages = tree.keep(it.pages, it.folderId, kinds))
            }
        }
    }
    heading("kinds", adminText("triggers.document.wakeTitle"), adminText("triggers.document.spreadsheetHint"))
    kind("document", adminText("triggers.document.kinds.document.label"),
        adminText("triggers.document.kinds.document.description"))
    kind("file", adminText("triggers.document.kinds.file.label"),
        adminText("triggers.document.kinds.file.description"))
    refused(model, "kinds")
}

/** A space's pages by their path, as the pickers offer them (`documentPickerOptions`): an id and a title each. */
private class AutoPageTree(rows: List<AutoValue>, space: String, private val order: Collator) {
    private val pages = rows.filter { it["spaceId"].text == space }
    private val byId = pages.associateBy { it.id }

    private fun parents(page: AutoValue): List<AutoValue> {
        val above = mutableListOf<AutoValue>()
        val seen = mutableSetOf(page.id)
        var next = page["parentPageId"].text
        while (next.isNotEmpty() && seen.add(next)) {
            val folder = byId[next] ?: break
            above += folder
            next = folder["parentPageId"].text
        }
        return above
    }

    private fun listed(pages: List<AutoValue>): List<Pair<String, String>> = pages.map { page ->
        page.id to (listOf(page) + parents(page)).reversed().joinToString(" / ") { it["title"].text }
    }.sortedWith { one, two -> order.compare(one.second, two.second) }

    private fun inside(folder: String, kinds: List<String>): List<AutoValue> = pages.filter { page ->
        page["kind"].text in kinds && (folder.isEmpty() || parents(page).any { it.id == folder })
    }

    val folders: List<Pair<String, String>> = listed(pages.filter { it["kind"].text == "folder" })

    fun watched(folder: String, kinds: List<String>): List<Pair<String, String>> = listed(inside(folder, kinds))

    fun labels(folder: String, kinds: List<String>): List<String> =
        inside(folder, kinds).flatMap { it["labels"].strings }.distinct().sorted()

    /** A page outside what is watched never fires, so it leaves; one not listed here is for the server to name. */
    fun keep(ids: List<String>, folder: String, kinds: List<String>): List<String> {
        val still = inside(folder, kinds).map { it.id }.toSet()
        return ids.filter { it in still || it !in byId }
    }
}
