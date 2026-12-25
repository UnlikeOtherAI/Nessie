package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The team as the lead sees it: each agent, who hands it work and what it may do. */
@Composable
internal fun AgentTemplateTeam(session: AdminSession, detail: JSONObject) {
    val draft = detail.obj("draft")
    val templateKey = detail.text("key")
    StoreNote(
        session.adminText("agentStore.templates.team.description." + draft.text("placement")) + "\n" +
            session.adminText("agentStore.templates.team.openHint"),
    )
    StoreBlock {
        NessieButton(
            session.adminText("agentStore.templates.team.addAgent"),
            { session.open(agentTemplatePath(templateKey) + "/add-agent") },
            icon = NessieIconName.Plus, fullWidth = true,
        )
    }
    NessieSection {
        for (agent in agentTemplateInOrder(draft)) key(agent.id) {
            val lead = agent.id == draft.text("lead")
            NessieListRow(
                agent.text("name"), subtitle = session.agentTemplateTeamLines(draft, agent, lead),
                meta = if (lead) session.adminText("agentStore.templates.team.lead") else null,
                leading = NessieRowLeading.Avatar(agent.text("name"), shape = NessieAvatarShape.Tile),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 20,
                onClick = { session.open(agentTemplateMemberPath(templateKey, agent.id)) },
            )
        }
    }
}

private fun AdminSession.agentTemplateTeamLines(draft: JSONObject, agent: JSONObject, lead: Boolean): String {
    val from = if (lead) {
        adminText("agentStore.templates.team.leadFrom." + draft.text("placement"))
    } else {
        agentTemplateLinks(draft, agent.id).joinToString("\n") {
            agentTemplateName(draft, it.text("from")) + " · " + it.text("purpose")
        }
    }
    val level = when (val chosen = agent.text("level")) {
        "" -> adminText("agentStore.templates.agent.levelDefault")
        "lowest" -> adminText("agentStore.templates.agent.levelLowest")
        else -> adminText("modelTiers.tiers." + chosen + ".name")
    }
    val lines = mutableListOf(
        agent.text("role"), adminText("agentStore.templates.team.handedWorkBy") + " · " + from, level,
        agentTemplateTeamTools(agent),
    )
    val documents = agent.rows("documents").size
    if (documents > 0) {
        lines.add(
            if (documents == 1) adminText("agentStore.templates.team.documents_one", "count" to documents)
            else adminText("agentStore.templates.team.documents", "count" to documents),
        )
    }
    val checklists = agent.rows("checklists").size
    if (checklists > 0) {
        lines.add(
            if (checklists == 1) adminText("agentStore.templates.team.checklists_one", "count" to checklists)
            else adminText("agentStore.templates.team.checklists", "count" to checklists),
        )
    }
    return storeJoined(lines, "\n")
}

private fun AdminSession.agentTemplateTeamTools(agent: JSONObject): String {
    if (!agent.isNull("tools") || !agent.isNull("apps")) return adminText("agentStore.templates.team.toolsExact")
    val categories = agent.optJSONArray("toolCategories")
        ?: return adminText("agentStore.templates.team.toolsOrdinary")
    val count = categories.length()
    return if (count == 1) adminText("agentStore.templates.team.toolsOnly_one", "count" to count)
    else adminText("agentStore.templates.team.toolsOnly", "count" to count)
}

private val agentTemplateCriteria = mapOf(
    "secret.material" to "secretMaterial", "enc.bidi" to "bidi", "enc.zero-width" to "zeroWidth",
    "enc.tag-chars" to "tagChars", "enc.blob" to "encoded", "enc.hidden-markup" to "hiddenMarkup",
    "integrity.path" to "invalidPath", "integrity.dependencies" to "incomplete",
    "integrity.complete_size" to "tooLarge", "integrity.answer" to "invalidAnswer", "override" to "override",
    "exfiltration" to "exfiltration", "credentials" to "credentials", "concealment" to "concealment",
    "remote_instructions" to "remoteInstructions", "unauthorized_actions" to "unauthorizedActions",
    "private_material" to "privateMaterial", "uncertain" to "uncertain",
)

/** The catalogue's words for what the safety check objected to. */
private fun AdminSession.agentTemplateCriterion(criterion: String): String {
    val word = agentTemplateCriteria[criterion] ?: return adminText("common.catalogueCheck.unknown")
    return adminText("common.catalogueCheck.criteria." + word)
}

/** What the safety check read, what it found and the skills the template still needs. */
@Composable
internal fun AgentTemplateCheck(session: AdminSession, detail: JSONObject, openNotes: () -> Unit) {
    val draft = detail.obj("draft")
    val check = detail.optJSONObject("check")
    StoreNote(session.adminText("agentStore.templates.check.description"))
    if (agentTemplatePublishBlock(detail) == "nothing_to_publish") {
        val status = when {
            detail.optInt("revision") == 0 -> "shipped"
            check == null -> "none"
            check.text("state") == "clean" -> "clean"
            else -> "found"
        }
        StoreNote(session.adminText("agentStore.templates.check.state." + status))
    }
    val units = if (check == null || check.text("state") == "clean") emptyList()
    else check.rows("units").filter { it.text("state") != "clean" }
    if (units.isNotEmpty()) {
        NessieSection {
            for ((index, unit) in units.withIndex()) key(index) {
                AgentTemplateFinding(session, detail.text("key"), draft, unit, openNotes)
            }
        }
    }

    val missing = detail.rows("skills").filter { it.opt("published") != true }
    if (missing.isNotEmpty()) {
        NessieSection(
            title = session.adminText("agentStore.templates.check.skillsTitle"),
            footer = session.adminText("agentStore.templates.check.skillsMissing"),
        ) {
            for (entry in missing) key(entry.text("slug")) {
                val id = entry.text("skillId")
                val state = if (entry.opt("required") == true) {
                    session.adminText("agentStore.templates.check.skillNotPublished")
                } else {
                    session.adminText("agentStore.templates.check.skillOptional")
                }
                NessieListRow(
                    entry.text("slug"), subtitle = state,
                    meta = session.adminText("agentStore.templates.check.openSkill"),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = {
                        session.open("/admin/advanced/skills" + if (id.isEmpty()) "" else "/" + segment(id))
                    },
                )
            }
        }
    }
}

@Composable
private fun AgentTemplateFinding(
    session: AdminSession, templateKey: String, draft: JSONObject, unit: JSONObject, openNotes: () -> Unit,
) {
    val path = unit.text("path")
    val part = agentTemplateCheckedPart(path, draft)
    val member = part?.agent.orEmpty()
    val what = when {
        part == null && path == "bundle" -> session.adminText("agentStore.templates.check.wholePackage")
        part == null -> path
        part.name.isEmpty() -> session.adminText("agentStore.templates.check.parts." + part.kind)
        else -> part.name
    }
    val label = if (member.isEmpty()) what else agentTemplateName(draft, member) + " · " + what
    val openable = part != null && path in agentTemplateCheckedTextPaths(draft)
    NessieListRow(
        label, subtitle = session.agentTemplateCriterion(unit.text("criterion")),
        accessory = if (openable) NessieRowAccessory.Chevron else null, titleLines = 4, subtitleLines = 8,
        onClick = if (openable) {
            {
                if (member.isEmpty()) openNotes()
                else session.open(agentTemplateMemberPath(templateKey, member))
            }
        } else null,
    )
}

/** What publishing would change for teams. */
@Composable
internal fun AgentTemplateChangesList(session: AdminSession, detail: JSONObject) {
    var expanded by remember { mutableStateOf<Int?>(null) }
    val live = detail.optJSONObject("livePackage")
    val changes = remember(detail) { agentTemplateChanges(live, detail.obj("draft")) }
    val description = if (live == null) session.adminText("agentStore.templates.changes.descriptionNew")
    else session.adminText("agentStore.templates.changes.description")
    StoreNote(description)
    if (detail.opt("hasUnpublishedChanges") != true || changes.isEmpty()) {
        NessieEmptyState(session.adminText("agentStore.templates.changes.none"))
        return
    }
    NessieSection {
        for ((index, change) in changes.withIndex()) key(index) {
            when (change) {
                is AgentTemplateChange.Added -> NessieListRow(
                    session.adminText("agentStore.templates.changes.agentAdded", "name" to change.name),
                )
                is AgentTemplateChange.Removed -> NessieListRow(
                    session.adminText("agentStore.templates.changes.agentRemoved", "name" to change.name),
                )
                is AgentTemplateChange.Setting -> {
                    val empty = session.adminText("agentStore.templates.changes.empty")
                    NessieListRow(
                        storeJoined(
                            listOf(
                                change.agent,
                                session.adminText("agentStore.templates.changes.fields." + change.field),
                            ),
                        ),
                        subtitle = change.before.ifEmpty { empty } + " → " + change.after.ifEmpty { empty },
                        subtitleLines = 20,
                    )
                }
                is AgentTemplateChange.Text -> {
                    val part = change.name.ifEmpty {
                        session.adminText("agentStore.templates.check.parts." + change.which)
                    }
                    NessieListRow(
                        storeJoined(listOf(change.agent, part)), accessory = NessieRowAccessory.Chevron,
                        onClick = { expanded = if (expanded == index) null else index },
                    )
                    if (expanded == index) {
                        StoreBlock {
                            AdminTextDiff(session.page, agentTemplateLineDiff(change.before, change.after))
                        }
                    }
                }
            }
        }
    }
}
