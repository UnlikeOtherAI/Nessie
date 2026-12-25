package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private fun agentTemplateShown(value: Any?): String =
    if (value == null || value == JSONObject.NULL) "" else value.toString()

/** What a template's agent comes with and this form does not edit. Each part opens on request. */
@Composable
internal fun AgentTemplateExtras(session: AdminSession, detail: JSONObject, agent: JSONObject) {
    var open by remember { mutableStateOf(emptySet<String>()) }

    fun toggle(id: String, expanded: Boolean) {
        open = if (expanded) open + id else open - id
    }

    val portraits = detail.rows("portraits").filter { it.text("agentId") == agent.id }
    val settings = buildList {
        if (!agent.isNull("thinking")) add("thinking" to agent.opt("thinking"))
        val fields = agent.obj("settings")
        for (name in fields.keys().asSequence().toList().sorted()) add(name to fields.opt(name))
    }
    val tools = !agent.isNull("tools") || agent.rows("apps").isNotEmpty() || agent.strings("needs").isNotEmpty()
    val policy = agent.optJSONObject("skillPolicy")
    val documents = agent.rows("documents")
    val checklists = agent.rows("checklists")
    if (portraits.isEmpty() && settings.isEmpty() && !tools && policy == null && documents.isEmpty() &&
        checklists.isEmpty()
    ) {
        return
    }

    StoreBlock {
        NessieNotice(
            session.adminText("agentStore.templates.extras.help"),
            title = session.adminText("agentStore.templates.extras.title"), tone = NessieTone.Neutral,
        )
    }
    if (portraits.isNotEmpty()) {
        NessieSection {
            for (picture in portraits) key(picture.text("style")) {
                AgentTemplatePortrait(session, detail.text("key"), agent.id, picture)
            }
        }
    }
    StoreBlock {
        if (settings.isNotEmpty()) {
            NessieDisclosure(
                session.adminText("agentStore.templates.extras.settings"), "settings" in open,
                { toggle("settings", it) }, detail = settings.size.toString(),
            ) {
                for ((name, value) in settings) key(name) {
                    NessieListRow(
                        session.adminText("agentStore.templates.extras.setting." + name),
                        subtitle = agentTemplateShown(value), subtitleLines = 20,
                    )
                }
            }
        }
        if (tools) {
            NessieDisclosure(
                session.adminText("agentStore.templates.extras.tools"), "tools" in open,
                { toggle("tools", it) },
            ) {
                AgentTemplateExactTools(session, agent)
            }
        }
        if (policy != null) {
            val selections = policy.rows("selections")
            NessieDisclosure(
                session.adminText("agentStore.templates.extras.skills"), "skills" in open,
                { toggle("skills", it) }, detail = selections.size.toString(),
            ) {
                NessieListRow(
                    session.adminText("agentStore.templates.extras.skillMode." + policy.text("mode")),
                    titleLines = 6,
                )
                for (row in selections) key(row.text("slug")) {
                    NessieListRow(
                        row.text("slug"),
                        subtitle = session.adminText(
                            "agentStore.templates.extras.skillLoad." + row.text("loadMode"),
                        ),
                    )
                }
            }
        }
        if (documents.isNotEmpty()) {
            NessieDisclosure(
                session.adminText("agentStore.templates.extras.documents"), "documents" in open,
                { toggle("documents", it) }, detail = documents.size.toString(),
            ) {
                for ((index, document) in documents.withIndex()) key(index) {
                    val id = "doc-$index"
                    NessieDisclosure(
                        document.text("title"), id in open, { toggle(id, it) }, detail = document.text("path"),
                    ) {
                        NessieCodeBlock(document.text("body"), wraps = true)
                    }
                }
            }
        }
        if (checklists.isNotEmpty()) {
            NessieDisclosure(
                session.adminText("agentStore.templates.extras.checklists"), "checklists" in open,
                { toggle("checklists", it) }, detail = checklists.size.toString(),
            ) {
                for ((index, checklist) in checklists.withIndex()) key(index) {
                    val id = "checklist-$index"
                    NessieDisclosure(checklist.text("name"), id in open, { toggle(id, it) }) {
                        AgentTemplateSteps(checklist)
                    }
                }
            }
        }
    }
}

@Composable
private fun AgentTemplatePortrait(
    session: AdminSession, templateKey: String, agentId: String, picture: JSONObject,
) {
    val style = picture.text("style")
    val base = "$AGENT_TEMPLATES_API/" + segment(templateKey) + "/portraits/" + segment(agentId) + "/" +
        segment(style)
    val version = Uri.parse(picture.text("url")).getQueryParameter("v").orEmpty()
    val label = if (style == "own") session.adminText("agentStore.templates.extras.ownPicture")
    else session.adminText("settings.portraits.styles." + style + ".name")
    StorePortraitRow(
        label, if (version.isEmpty()) base else base + "?v=" + adminQuery(version),
        subtitle = session.adminText("agentStore.templates.extras.pictureOrigin." + picture.text("origin")),
    )
}

@Composable
private fun AgentTemplateExactTools(session: AdminSession, agent: JSONObject) {
    val tools = agent.obj("tools")
    val lists = listOf(
        session.adminText("agentStore.templates.extras.toolsOn") to tools.strings("on"),
        session.adminText("agentStore.templates.extras.toolsOff") to tools.strings("off"),
        session.adminText("agentStore.templates.extras.apps") to agent.rows("apps").map {
            it.text("name") + " (" + it.strings("toolIds").size + ")"
        },
        session.adminText("agentStore.templates.extras.needs") to agent.strings("needs").map {
            session.adminText("agentStore.templates.extras.need." + it)
        },
    )
    for ((label, list) in lists.filter { it.second.isNotEmpty() }) key(label) {
        NessieListRow(label, subtitle = list.joinToString(", "), subtitleLines = 40)
    }
}

@Composable
private fun AgentTemplateSteps(checklist: JSONObject) {
    val description = checklist.text("description")
    if (description.isNotEmpty()) NessieListRow(description, titleLines = 20)
    for ((number, step) in checklist.rows("steps").withIndex()) key(number) {
        NessieListRow(
            (number + 1).toString() + ". " + step.text("title"),
            subtitle = step.text("instructions").ifEmpty { null }, titleLines = 6, subtitleLines = 40,
        )
    }
}
