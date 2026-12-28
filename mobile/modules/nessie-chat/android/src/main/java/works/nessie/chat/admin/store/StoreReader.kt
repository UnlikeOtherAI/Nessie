package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

/** The listing's trust mark in full: public versions say "Reviewed" only once a person has read them. */
private fun AdminSession.storeDetailTrust(listing: JSONObject): String = when (listing.text("audience")) {
    "global" ->
        if (listing.obj("checks").text("reviewedAt").isEmpty()) adminText("agentStore.trust.pendingFull")
        else adminText("agentStore.trust.reviewedFull")
    "organization" -> adminText("agentStore.trust.organization")
    "team" -> adminText("agentStore.trust.team")
    else -> adminText("agentStore.trust.notListed")
}

/** The sentence for one finding, in the voice of whoever is reading it. */
internal fun AdminSession.storeFindingSentence(detector: String, voice: String, match: String = ""): String {
    var name = detector.replace(".", "_").replace("-", "_")
    if (name == "private_identifier" || name == "private_possible") name += "_$voice"
    return adminText("agentStore.finding." + name, "match" to match)
}

private fun storeItemGroup(item: JSONObject): String = when (item.text("kind")) {
    "identity", "working_rules" -> "instructions"
    "memory" -> "learned"
    "document" -> "documents"
    "checklist" -> "checklists"
    "schedule" -> "schedules"
    else -> "listing"
}

private fun AdminSession.storeGroupLabel(group: String): String = when (group) {
    "instructions" -> adminText("agentStore.listing.groupInstructions")
    "documents" -> adminText("agentStore.listing.groupDocuments")
    "learned" -> adminText("agentStore.listing.groupLearned")
    "checklists" -> adminText("agentStore.listing.groupChecklists")
    "schedules" -> adminText("agentStore.listing.groupSchedules")
    else -> adminText("agentStore.publish.groupListing")
}

private fun AdminSession.storeItemDetail(item: JSONObject): String = when (item.text("kind")) {
    "identity" -> adminText("agentStore.listing.kindIdentity")
    "working_rules" -> adminText("agentStore.listing.kindWorkingRules")
    "document" -> {
        val role = when (item.text("documentRole")) {
            "knowledge" -> adminText("agentStore.listing.roleKnowledge")
            "procedure" -> adminText("agentStore.listing.roleProcedure")
            "template" -> adminText("agentStore.listing.roleTemplate")
            "example" -> adminText("agentStore.listing.roleExample")
            "experience" -> adminText("agentStore.listing.roleExperience")
            else -> ""
        }
        storeJoined(listOf(role, item.text("folder")))
    }
    else -> ""
}

private fun storeLearnedSection(item: JSONObject): String = when (item.text("memoryKind")) {
    "example", "template" -> "examples"
    "experience" -> "lessons"
    else -> "procedures"
}

/** Name, role, what it does and who has checked it. */
@Composable
internal fun StoreListingHeader(session: AdminSession, listing: JSONObject, showTrust: Boolean = true) {
    val description = listing.text("description")
    NessieSection {
        StorePortraitRow(
            listing.text("name"), listing.text("avatarUrl"),
            subtitle = storeJoined(
                listOf(listing.text("role"), description.ifEmpty { listing.text("summary") }), "\n",
            ),
        )
        if (showTrust) NessieListRow(
            session.storeDetailTrust(listing),
            leading = NessieRowLeading.Icon(NessieIconName.Check, NessieTone.Info), titleLines = 4,
        )
    }
}

private data class StoreComesRow(
    val id: String, val label: String, val help: String?, val count: Int, val group: String,
)

private fun AdminSession.storeComesRows(listing: JSONObject): List<StoreComesRow> {
    val counts = listing.obj("counts")
    val kinds = listOf(
        Triple("documents", adminText("agentStore.listing.comesDocuments"), "documents"),
        Triple("procedures", adminText("agentStore.listing.comesProcedures"), "learned"),
        Triple("examples", adminText("agentStore.listing.comesExamples"), "learned"),
        Triple("lessons", adminText("agentStore.listing.comesLessons"), "learned"),
        Triple("checklists", adminText("agentStore.listing.comesChecklists"), "checklists"),
        Triple("schedules", adminText("agentStore.listing.comesSchedules"), "schedules"),
    )
    val instructions = StoreComesRow(
        "instructions", adminText("agentStore.listing.comesInstructions"),
        adminText("agentStore.listing.comesInstructionsHelp"), 0, "instructions",
    )
    return listOf(instructions) + kinds.filter { counts.optInt(it.first) > 0 }.map { (id, label, group) ->
        val help = if (id == "schedules") adminText("agentStore.listing.comesSchedulesHelp") else null
        StoreComesRow(id, label, help, counts.optInt(id), group)
    }
}

/** What the agent comes with and what it asks for. */
@Composable
internal fun StoreAboutSection(session: AdminSession, listing: JSONObject, showGroup: (String) -> Unit) {
    NessieSection(title = session.adminText("agentStore.listing.comesWith")) {
        for (row in session.storeComesRows(listing)) key(row.id) {
            NessieListRow(
                row.label, subtitle = row.help, meta = if (row.count > 0) row.count.toString() else null,
                accessory = NessieRowAccessory.Chevron, subtitleLines = 4, onClick = { showGroup(row.group) },
            )
        }
    }
    if (listing.opt("worksWithTeam") == true) {
        StoreNote(session.adminText("agentStore.listing.worksWithTeam"))
    }

    val needs = listing.obj("needs")
    val apps = needs.rows("apps")
    val grants = needs.strings("grants")
    NessieSection(
        title = session.adminText("agentStore.listing.asksFor"),
        footer = if (grants.isEmpty()) null else session.adminText("agentStore.listing.grantsHelp"),
    ) {
        if (apps.isEmpty() && grants.isEmpty()) {
            NessieListRow(session.adminText("agentStore.listing.asksNothing"))
        }
        for ((index, app) in apps.withIndex()) key(index) { StoreNeededApp(session, app) }
        for (grant in grants) key(grant) {
            NessieListRow(session.adminText("agentStore.grant." + grant), titleLines = 4)
        }
    }

    val hint = listing.optJSONObject("modelHint") ?: return
    val tier = hint.text("tier")
    val name = hint.text("displayName")
    val level = if (tier.isEmpty()) "" else session.adminText("modelTiers.tiers." + tier + ".name")
    val text = when {
        listing.text("publishedAt").isEmpty() -> storeJoined(listOf(name, level))
        level.isEmpty() -> session.adminText("agentStore.listing.modelHint", "model" to name)
        else -> session.adminText("agentStore.listing.modelHintTier", "model" to name, "tier" to level)
    }
    NessieSection {
        NessieListRow(session.adminText("agentStore.listing.model"), subtitle = text, subtitleLines = 4)
    }
}

@Composable
private fun StoreNeededApp(session: AdminSession, app: JSONObject) {
    val state = when (app.text("state")) {
        "connected" -> session.adminText("agentStore.listing.appConnected")
        "connectable" -> session.adminText("agentStore.listing.appConnectable")
        else -> session.adminText("agentStore.listing.appUnavailable")
    }
    val slug = app.text("appSlug")
    NessieListRow(
        app.text("name"), subtitle = state, subtitleLines = 3,
        accessory = if (slug.isEmpty()) null else NessieRowAccessory.Chevron,
        onClick = if (slug.isEmpty()) null else {
            { session.open("/admin/apps/" + segment(slug)) }
        },
    )
}

/** Every item a version carries, grouped; the chosen group leads. */
@Composable
internal fun StoreInsideSection(
    session: AdminSession,
    items: List<JSONObject>,
    group: String,
    mark: (JSONObject) -> String? = { null },
    show: (JSONObject) -> Unit,
) {
    if (items.isEmpty()) NessieEmptyState(session.adminText("agentStore.listing.insideEmpty"))
    val order = listOf("listing", "instructions", "documents", "learned", "checklists", "schedules")
    val present = order.filter { name -> items.any { storeItemGroup(it) == name } }
    val groups = present.filter { it == group } + present.filter { it != group }

    @Composable
    fun entries(title: String, rows: List<JSONObject>) {
        NessieSection(title = title) {
            for (item in rows) key(item.id) {
                NessieListRow(
                    item.text("title"), subtitle = session.storeItemDetail(item).ifEmpty { null },
                    meta = mark(item), accessory = NessieRowAccessory.Chevron, onClick = { show(item) },
                )
            }
        }
    }

    for (name in groups) key(name) {
        val rows = items.filter { storeItemGroup(it) == name }
        if (name == "learned") {
            for (section in listOf("procedures", "examples", "lessons")) key(section) {
                val learned = rows.filter { storeLearnedSection(it) == section }
                val label = when (section) {
                    "examples" -> session.adminText("agentStore.listing.learnedExamples")
                    "lessons" -> session.adminText("agentStore.listing.learnedLessons")
                    else -> session.adminText("agentStore.listing.learnedProcedures")
                }
                if (learned.isNotEmpty()) entries(session.storeGroupLabel(name) + " · " + label, learned)
            }
        } else {
            entries(session.storeGroupLabel(name), rows)
        }
    }
}

/** What was checked, by whom, and what the publisher chose to keep. */
@Composable
internal fun StoreChecksSection(
    session: AdminSession,
    listing: JSONObject,
    reviewOutcome: String? = null,
    showItem: (String, String) -> Unit,
    showInstructions: () -> Unit,
) {
    val checks = listing.obj("checks")
    val checked = checks.text("checkedAt")
    val reviewed = checks.text("reviewedAt")
    val lines = listOf(
        session.adminText("agentStore.listing.checkHidden"),
        session.adminText("agentStore.listing.checkSecrets"),
        session.adminText("agentStore.listing.checkLinks"),
        session.adminText("agentStore.listing.checkNames"),
        session.adminText("agentStore.listing.checkInstaller"),
        session.adminText("agentStore.listing.checkIntent"),
    )
    NessieSection {
        val title = if (checked.isEmpty()) session.adminText("agentStore.listing.notChecked")
        else session.adminText("agentStore.listing.checkedOn", "date" to session.storeDate(checked))
        NessieListRow(title, subtitle = lines.joinToString("\n"), subtitleLines = 20)
        val review = when {
            reviewed.isNotEmpty() ->
                session.adminText("agentStore.listing.reviewedOn", "date" to session.storeDate(reviewed))
            listing.text("audience") == "global" -> reviewOutcome ?: session.adminText("agentStore.trust.pendingFull")
            listing.text("audience") == "team" -> session.adminText("agentStore.listing.notReviewedTeam")
            else -> session.adminText("agentStore.listing.notReviewedOrganization")
        }
        NessieListRow(review, titleLines = 4)
    }
    val kept = checks.rows("kept")
    if (kept.isNotEmpty()) {
        NessieSection(title = session.adminPlural("agentStore.listing.kept", kept.size)) {
            for ((index, entry) in kept.withIndex()) key(index) {
                NessieListRow(
                    entry.text("itemTitle"),
                    subtitle = session.storeFindingSentence(entry.text("detector"), "reader"),
                    accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
                    onClick = { showItem(entry.text("itemId"), entry.text("itemTitle")) },
                )
            }
        }
    }
    StoreBlock {
        NessieNotice(session.adminText("agentStore.listing.notGuarantee"), tone = NessieTone.Warning)
        NessieLink(session.adminText("agentStore.listing.readInstructions"), showInstructions)
    }
}

/** A text exactly as it was written, with a way to copy it. */
@Composable
internal fun StoreCodeText(session: AdminSession, text: String) {
    val context = LocalContext.current
    var copied by remember(text) { mutableStateOf(false) }
    StoreBlock {
        NessieCodeBlock(text)
        val label = if (copied) session.adminText("common.copied") else session.adminText("common.copy")
        NessieButton(
            label,
            {
                context.getSystemService(ClipboardManager::class.java)
                    ?.setPrimaryClip(ClipData.newPlainText(label, text))
                copied = true
            },
            icon = if (copied) NessieIconName.Check else NessieIconName.Copy, size = NessieButtonSize.Compact,
        )
    }
}
