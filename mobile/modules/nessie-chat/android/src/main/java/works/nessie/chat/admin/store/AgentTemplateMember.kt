package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardCapitalization
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** `/admin/advanced/agent-templates/:key/add-agent` and `.../agents/:memberId`: one agent of a template. */
@Composable
internal fun AgentTemplateMemberScreen(session: AdminSession, templateKey: String, memberId: String?) {
    var detail by remember { mutableStateOf<JSONObject?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }

    // Read once: a later answer must never put another writer's revision under an open form.
    LaunchedEffect(attempt, LocalGrantRevision.current) {
        if (detail != null) return@LaunchedEffect
        try {
            detail = session.get("$AGENT_TEMPLATES_API/" + segment(templateKey))
            failure = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (refused: Exception) {
            failure = if ((refused as? PageFailure)?.code == "HTTP_404") {
                session.adminText("agentStore.templates.notFound")
            } else {
                session.adminText("agentStore.templates.loadError")
            }
        }
    }

    val answer = detail
    val member = if (memberId == null) null
    else answer?.obj("draft")?.rows("agents")?.firstOrNull { it.id == memberId }
    val title = if (memberId == null) session.adminText("agentStore.templates.agent.addTitle")
    else member?.text("name") ?: session.adminText("agentStore.templates.title")

    AdminScreen(session.page, title) {
        val problem = failure
        when {
            answer != null && memberId != null && member == null ->
                NessieEmptyState(session.adminText("agentStore.templates.agent.notFound"))
            answer != null -> AgentTemplateMemberForm(session, answer, member)
            problem != null -> NessieErrorState(problem, onRetry = { attempt++ })
            else -> NessieSpinner()
        }
    }
}

private data class AgentTemplateMemberLink(val id: Int, val from: String, val purpose: String)

private data class AgentTemplateMemberDraft(
    val name: String,
    val role: String,
    val instructions: String,
    val personality: String,
    val level: String,
    val skill: String,
    val pageSkills: String,
    val limitTools: Boolean,
    val categories: List<String>,
    val links: List<AgentTemplateMemberLink>,
) {
    fun missing(lead: Boolean): Set<String> = buildSet {
        if (name.isBlank()) add("name")
        if (role.isBlank()) add("role")
        if (instructions.isBlank()) add("instructions")
        if (!lead) {
            for (link in links) {
                if (link.from.isEmpty()) add("from-" + link.id)
                if (link.purpose.isBlank()) add("purpose-" + link.id)
            }
        }
    }

    /** The package with this agent; everything the form does not edit travels on as it came. */
    fun written(draft: JSONObject, member: JSONObject?): JSONObject {
        val agent = member?.let { JSONObject(it.toString()) } ?: JSONObject()
        val taken = draft.rows("agents").map { it.id }.toSet()
        agent.put("id", member?.id ?: agentTemplateSlug(name, taken, 30))
        agent.put("instructions", instructions.trim()).put("name", name.trim())
        agent.put("personality", personality.trim()).put("role", role.trim())
        // A cleared choice is an absent field, never an empty one.
        for (field in listOf("level", "skill", "pageSkills", "toolCategories")) agent.remove(field)
        if (level.isNotEmpty()) agent.put("level", level)
        if (member?.isNull("skillPolicy") != false && skill.isNotBlank()) {
            agent.put("skill", skill.trim())
            val pages = pageSkills.split(Regex("[\\s,]+")).filter { it.isNotEmpty() }
            if (pages.isNotEmpty()) agent.put("pageSkills", JSONArray(pages))
        }
        val exactTools = member != null && (!member.isNull("tools") || !member.isNull("apps"))
        if (!exactTools && limitTools) agent.put("toolCategories", JSONArray(categories))
        val handedBy = if (member != null && member.id == draft.text("lead")) emptyList()
        else links.map { it.from to it.purpose.trim() }
        return agentTemplateWriting(draft, agent, handedBy)
    }

    companion object {
        fun of(draft: JSONObject, member: JSONObject?): AgentTemplateMemberDraft {
            val agent = member ?: JSONObject()
            val links = if (member == null) {
                listOf(AgentTemplateMemberLink(0, draft.text("lead"), ""))
            } else {
                agentTemplateLinks(draft, member.id).mapIndexed { index, link ->
                    AgentTemplateMemberLink(index, link.text("from"), link.text("purpose"))
                }
            }
            return AgentTemplateMemberDraft(
                agent.text("name"), agent.text("role"), agent.text("instructions"), agent.text("personality"),
                if (member == null) "lowest" else agent.text("level"), agent.text("skill"),
                agent.strings("pageSkills").joinToString(", "), !agent.isNull("toolCategories"),
                agent.strings("toolCategories"), links,
            )
        }
    }
}

@Composable
private fun AgentTemplateMemberForm(session: AdminSession, detail: JSONObject, member: JSONObject?) {
    val draft = detail.obj("draft")
    var form by remember { mutableStateOf(AgentTemplateMemberDraft.of(draft, member)) }
    var serial by remember { mutableIntStateOf(form.links.size) }
    var errors by remember { mutableStateOf(emptySet<String>()) }
    var problem by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    val lead = member != null && member.id == draft.text("lead")
    val path = agentTemplatePath(detail.text("key"))

    fun send(next: JSONObject) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                session.put(
                    "$AGENT_TEMPLATES_API/" + segment(detail.text("key")),
                    JSONObject().put("package", next).put("revision", detail.optInt("revision")),
                )
                session.open(path)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                problem = agentTemplateProblems(refused, session.adminText("agentStore.templates.saveFailed"))
            } finally {
                busy = false
            }
        }
    }

    fun submit() {
        problem = null
        errors = form.missing(lead)
        if (errors.isEmpty()) send(form.written(draft, member))
    }

    StoreNote(
        if (member == null) session.adminText("agentStore.templates.agent.addIntro")
        else session.adminText("agentStore.templates.agent.editIntro"),
    )
    StoreBlock {
        val nameLabel = session.adminText("agentStore.templates.agent.name")
        NessieFormField(nameLabel, isRequired = true, error = session.agentTemplateMissing("name", errors)) {
            NessieTextField(
                form.name, { form = form.copy(name = it) }, nameLabel, hasError = "name" in errors,
                maxLength = 80,
            )
        }
        val roleLabel = session.adminText("agentStore.templates.agent.role")
        NessieFormField(
            roleLabel, isRequired = true, help = session.adminText("agentStore.templates.agent.roleHelp"),
            error = session.agentTemplateMissing("role", errors),
        ) {
            NessieTextField(
                form.role, { form = form.copy(role = it) }, roleLabel, hasError = "role" in errors,
                maxLength = 200,
            )
        }
    }
    if (!lead) {
        val coordinators = if (member == null) draft.rows("agents")
        else agentTemplateCoordinators(draft, member.id)
        AgentTemplateHandedBy(
            session, coordinators, form.links, errors, busy,
            change = { form = form.copy(links = it) },
            add = {
                form = form.copy(links = form.links + AgentTemplateMemberLink(serial, "", ""))
                serial++
            },
        )
    }
    StoreBlock {
        val instructions = session.adminText("agentStore.templates.agent.instructions")
        NessieFormField(
            instructions, isRequired = true,
            help = session.adminText("agentStore.templates.agent.instructionsHelp"),
            error = session.agentTemplateMissing("instructions", errors),
        ) {
            NessieTextArea(
                form.instructions, { form = form.copy(instructions = it.take(20_000)) }, instructions,
                minLines = 4, maxLines = 16, hasError = "instructions" in errors,
            )
        }
        val personality = session.adminText("agentStore.templates.agent.personality")
        NessieFormField(personality, help = session.adminText("agentStore.templates.agent.personalityHelp")) {
            NessieTextArea(
                form.personality, { form = form.copy(personality = it.take(20_000)) }, personality,
                minLines = 4, maxLines = 16,
            )
        }
        val level = session.adminText("agentStore.templates.agent.level")
        NessieFormField(level, help = session.adminText("agentStore.templates.agent.levelHelp")) {
            NessieSelect(
                level, form.level, { form = form.copy(level = it) },
                listOf(
                    NessieOption("", session.adminText("agentStore.templates.agent.levelDefault")),
                    NessieOption("lowest", session.adminText("agentStore.templates.agent.levelLowest")),
                ) + listOf("low", "medium", "high", "xhigh", "max", "ultra").map {
                    NessieOption(it, session.adminText("modelTiers.tiers." + it + ".name"))
                },
            )
        }
    }
    if (member == null || (member.isNull("tools") && member.isNull("apps"))) {
        NessieSection(
            title = session.adminText("agentStore.templates.agent.tools"),
            footer = session.adminText("agentStore.templates.agent.toolsHelp"),
        ) {
            NessieSwitchRow(
                session.adminText("agentStore.templates.agent.toolsLimit"), form.limitTools,
                { if (!busy) form = form.copy(limitTools = it) },
            )
            if (form.limitTools) {
                for (category in agentTemplateToolCategories) key(category.id) {
                    NessieSwitchRow(
                        category.label, category.id in form.categories,
                        { on ->
                            val kept = form.categories - category.id
                            if (!busy) form = form.copy(categories = if (on) kept + category.id else kept)
                        },
                        detail = category.detail,
                    )
                }
            }
        }
    }
    if (member == null || member.isNull("skillPolicy")) {
        StoreBlock {
            val plain = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)
            val skill = session.adminText("agentStore.templates.agent.skill")
            NessieFormField(skill, help = session.adminText("agentStore.templates.agent.skillHelp")) {
                NessieTextField(form.skill, { form = form.copy(skill = it) }, skill, keyboardOptions = plain)
            }
            val pages = session.adminText("agentStore.templates.agent.pageSkills")
            NessieFormField(pages, help = session.adminText("agentStore.templates.agent.pageSkillsHelp")) {
                NessieTextField(
                    form.pageSkills, { form = form.copy(pageSkills = it) }, pages, keyboardOptions = plain,
                )
            }
        }
    }
    if (member != null) AgentTemplateExtras(session, detail, member)

    StoreBlock {
        val shown = if (errors.isEmpty()) problem else session.adminText("agentStore.templates.required")
        shown?.let { NessieNotice(it, tone = NessieTone.Danger) }
        val label = when {
            busy -> session.adminText("agentStore.templates.saving")
            member == null -> session.adminText("agentStore.templates.agent.add")
            else -> session.adminText("agentStore.templates.save")
        }
        NessieButton(
            label, { submit() }, variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = busy,
            enabled = !busy,
        )
        NessieButton(
            session.adminText("agentStore.templates.cancel"), { session.open(path) },
            variant = NessieButtonVariant.Plain, fullWidth = true, enabled = !busy,
        )
        if (member != null && !lead) {
            NessieButton(
                session.adminText("agentStore.templates.agent.remove"), { removing = true },
                variant = NessieButtonVariant.Plain, destructive = true, fullWidth = true, enabled = !busy,
            )
        }
    }
    if (member != null) {
        NessieConfirm(
            isPresented = removing, title = session.adminText("agentStore.templates.agent.remove"),
            confirmTitle = session.adminText("agentStore.templates.agent.remove"),
            cancelTitle = session.adminText("agentStore.templates.cancel"),
            onConfirm = {
                removing = false
                errors = emptySet()
                problem = null
                send(agentTemplateRemoving(draft, member.id))
            },
            onDismiss = { removing = false },
            message = session.adminText(
                "agentStore.templates.confirm.removeAgent", "name" to member.text("name"),
            ),
        )
    }
}

private fun AdminSession.agentTemplateMissing(id: String, errors: Set<String>): String? =
    if (id in errors) adminText("agentStore.templates.required") else null

@Composable
private fun AgentTemplateHandedBy(
    session: AdminSession,
    coordinators: List<JSONObject>,
    links: List<AgentTemplateMemberLink>,
    errors: Set<String>,
    busy: Boolean,
    change: (List<AgentTemplateMemberLink>) -> Unit,
    add: () -> Unit,
) {
    StoreBlock {
        NessieNotice(
            session.adminText("agentStore.templates.agent.handedByHelp"),
            title = session.adminText("agentStore.templates.agent.handedBy"), tone = NessieTone.Neutral,
        )
    }
    for (link in links) key(link.id) {
        fun replace(written: AgentTemplateMemberLink) = change(links.map { if (it.id == link.id) written else it })
        val fromId = "from-" + link.id
        val purposeId = "purpose-" + link.id
        StoreBlock {
            val agent = session.adminText("agentStore.templates.agent.handedByAgent")
            NessieFormField(agent, isRequired = true, error = session.agentTemplateMissing(fromId, errors)) {
                NessieSelect(
                    session.adminText("agentStore.templates.agent.chooseAgent"),
                    link.from.ifEmpty { null }, { replace(link.copy(from = it)) },
                    coordinators.map { NessieOption(it.id, it.text("name")) }, hasError = fromId in errors,
                )
            }
            val purpose = session.adminText("agentStore.templates.agent.purpose")
            NessieFormField(
                purpose, isRequired = true,
                help = session.adminText("agentStore.templates.agent.purposeHelp"),
                error = session.agentTemplateMissing(purposeId, errors),
            ) {
                NessieTextArea(
                    link.purpose, { replace(link.copy(purpose = it.take(1000))) }, purpose, minLines = 2,
                    hasError = purposeId in errors,
                )
            }
            if (links.size > 1) {
                NessieLink(
                    session.adminText("agentStore.templates.agent.removeLink"),
                    { if (!busy) change(links.filter { it.id != link.id }) }, destructive = true,
                )
            }
        }
    }
    if (links.size < coordinators.size) {
        StoreBlock {
            NessieButton(
                session.adminText("agentStore.templates.agent.addLink"), add, icon = NessieIconName.Plus,
                fullWidth = true, enabled = !busy,
            )
        }
    }
}
