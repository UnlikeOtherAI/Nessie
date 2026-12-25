package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** The words of one recruit: a template's own store text, or the app's words for one Nessie ships. */
private data class StoreRecruitCopy(val name: String, val summary: String, val unavailable: String)

private fun AdminSession.storeRecruitCopy(recruit: JSONObject): StoreRecruitCopy? {
    val listing = recruit.optJSONObject("listing")
    if (listing != null) {
        val name = listing.text("name")
        return StoreRecruitCopy(
            name, listing.text("summary"), adminText("recruits.shelf.unavailable", "name" to name),
        )
    }
    return when (recruit.text("key")) {
        "advertising-agent" -> {
            val name = adminText("recruits.recruit.advertising.name")
            StoreRecruitCopy(
                name, adminText("recruits.recruit.advertising.summary"),
                adminText("recruits.shelf.unavailable", "name" to name),
            )
        }
        "sales-director" -> StoreRecruitCopy(
            adminText("recruits.recruit.salesDirector.name"),
            adminText("recruits.recruit.salesDirector.summary"),
            adminText("recruits.recruit.salesDirector.unavailable"),
        )
        else -> null
    }
}

/** "Comes with N sub-agents", as the recruit shelf and the template list both say it. */
internal fun AdminSession.storeComesWith(count: Int): String =
    if (count == 1) adminText("recruits.shelf.comesWith_one", "count" to count)
    else adminText("recruits.shelf.comesWith", "count" to count)

private val storeRecruitAccess = mapOf(
    "lists" to "lists", "calendar_read" to "calendarRead", "calendar_write" to "calendarWrite",
    "browser" to "browser", "email_read" to "emailRead", "email_subscribers" to "emailSubscribers",
)

private fun AdminSession.storeRecruitDetail(recruit: JSONObject, copy: StoreRecruitCopy): String {
    val lines = mutableListOf(copy.summary)
    val count = recruit.optInt("agentCount")
    if (count > 1) lines.add(storeComesWith(count - 1))
    val available = recruit.opt("available") == true
    val canHire = recruit.opt("canHire") == true
    lines.add(
        when {
            recruit.opt("hireAccessRequired") == true -> adminText("recruits.shelf.accessRequired")
            !available -> copy.unavailable
            !canHire -> adminText("recruits.shelf.cannotHire")
            recruit.optJSONObject("listing") != null || recruit.text("key") != "sales-director" ->
                adminText("recruits.shelf.beforeHireGeneric")
            else -> adminText("recruits.shelf.beforeHire")
        },
    )
    val offers = recruit.rows("access")
    if (canHire && available && offers.isNotEmpty()) {
        lines.add(adminText("recruits.access.heading"))
        for (offer in offers) {
            val word = storeRecruitAccess[offer.text("access")] ?: offer.text("access")
            val line = "• " + adminText("recruits.access." + word + ".offer")
            lines.add(
                if (offer.opt("canGrant") == true) line
                else line + " " + adminText("recruits.access.adminLater"),
            )
        }
        if (offers.any { it.opt("canGrant") != true }) lines.add(adminText("recruits.access.whoCanGive"))
    }
    return lines.joinToString("\n")
}

/** "Provided by Nessie": agents made for a job, which a team hires as its own. */
@Composable
internal fun StoreRecruits(session: AdminSession, query: String) {
    var recruits by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var failed by remember { mutableStateOf(false) }
    var hiring by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(LocalGrantRevision.current) {
        try {
            recruits = session.get("/api/v1/agents/recruits").rows("recruits")
            failed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        }
    }

    fun hire(recruit: JSONObject, copy: StoreRecruitCopy) {
        if (hiring.isNotEmpty()) return
        val name = recruit.text("key")
        hiring = name
        error = null
        val access = recruit.rows("access").filter { it.opt("canGrant") == true }.map { it.text("access") }
        scope.launch {
            try {
                val body = JSONObject()
                if (access.isNotEmpty()) body.put("access", JSONArray(access))
                val result = session.post("/api/v1/agents/recruits/" + segment(name) + "/hire", body)
                val created = result.opt("created") == true
                if (created) {
                    val count = result.optInt("subAgentCount")
                    notice = when {
                        count == 0 -> session.adminText("recruits.shelf.hired")
                        count == 1 -> session.adminText("recruits.shelf.hiredWith_one", "count" to count)
                        else -> session.adminText("recruits.shelf.hiredWith", "count" to count)
                    }
                }
                val agent = result.text("agentId")
                if (created && result.opt("afterImport") == true) {
                    storeFirstConversation(session, agent)
                } else {
                    session.open("/admin/agents/" + segment(agent))
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                error = when ((refused as? PageFailure)?.detail?.text("code")) {
                    "RECRUIT_NAME_TAKEN" -> session.adminText("recruits.shelf.nameTaken", "name" to copy.name)
                    "RECRUIT_UNAVAILABLE" -> copy.unavailable
                    else -> session.adminText("recruits.shelf.hireError")
                }
            } finally {
                hiring = ""
            }
        }
    }

    val needle = query.trim().lowercase()
    val shown = recruits.mapNotNull { recruit ->
        session.storeRecruitCopy(recruit)?.let { recruit to it }
    }.filter { (_, copy) -> needle.isEmpty() || needle in (copy.name + " " + copy.summary).lowercase() }

    if (failed) {
        StoreBlock { NessieNotice(session.adminText("recruits.shelf.error"), tone = NessieTone.Danger) }
    } else if (shown.isNotEmpty()) {
        NessieSection(
            title = session.adminText("recruits.shelf.title"),
            footer = session.adminText("recruits.shelf.description"),
        ) {
            for ((recruit, copy) in shown) key(recruit.text("key")) {
                StoreRecruitEntry(session, recruit, copy, hiring) { hire(recruit, copy) }
            }
        }
    }
    error?.let { StoreBlock { NessieNotice(it, tone = NessieTone.Danger) } }
    notice?.let {
        StoreBlock { NessieNotice(it, tone = NessieTone.Success, onDismiss = { notice = null }) }
    }
}

@Composable
private fun StoreRecruitEntry(
    session: AdminSession, recruit: JSONObject, copy: StoreRecruitCopy, hiring: String, hire: () -> Unit,
) {
    val existing = recruit.text("hiredAgentId")
    val leading = NessieRowLeading.Avatar(copy.name, shape = NessieAvatarShape.Tile)
    if (existing.isNotEmpty()) {
        NessieListRow(
            copy.name, subtitle = copy.summary, meta = session.adminText("recruits.shelf.inTeam"),
            leading = leading, accessory = NessieRowAccessory.Chevron, subtitleLines = 6,
            onClick = { session.open("/admin/agents/" + segment(existing)) },
        )
        return
    }
    NessieListRow(
        copy.name, subtitle = session.storeRecruitDetail(recruit, copy), leading = leading, subtitleLines = 30,
    )
    val name = recruit.text("key")
    val available = recruit.opt("available") == true
    if (recruit.opt("canHire") == true && available) {
        StoreBlock {
            val label = if (hiring == name) session.adminText("recruits.shelf.hiring")
            else session.adminText("recruits.shelf.hire")
            NessieButton(
                label, hire, size = NessieButtonSize.Compact, isLoading = hiring == name,
                enabled = hiring.isEmpty(),
            )
        }
    }
    val review = recruit.optJSONObject("skillReview")
    if (recruit.opt("hireAccessRequired") != true && !available && review != null) {
        val skill = review.text("skillId")
        StoreBlock {
            NessieLink(session.adminText("recruits.shelf.openSkill"), {
                session.open("/admin/advanced/skills" + if (skill.isEmpty()) "" else "/" + segment(skill))
            })
        }
    }
}

/**
 * An agent that came with notes goes through them with the person who added it, in their direct
 * conversation. If that cannot be opened, the person lands on the agent.
 */
private suspend fun storeFirstConversation(session: AdminSession, agent: String) {
    val channel = try {
        session.post(
            "/api/v1/messaging/channels/conversations",
            JSONObject().put("agentIds", JSONArray(listOf(agent))).put("userIds", JSONArray()),
        )
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        session.open("/admin/agents/" + segment(agent))
        return
    }
    try {
        val conversation = session.post(
            "/api/v1/agents/" + segment(agent) + "/conversations",
            JSONObject().put("channelId", channel.id)
                .put("message", session.adminText("recruits.shelf.firstMessage")),
        ).obj("conversation")
        session.open(
            "/channels/" + segment(conversation.obj("channel").id) + "/threads/" + segment(conversation.id),
        )
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        session.open("/channels/" + segment(channel.id))
    }
}

/** The agents that come with Nessie, under the store: each row opens the agent's own page. */
@Composable
internal fun StoreBuiltInAgents(session: AdminSession) {
    var agents by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    LaunchedEffect(LocalGrantRevision.current) {
        agents = try {
            session.storeRows("/api/v1/agents?listTab=built-in&scope=all&limit=100")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The store stands without this shelf; the person's own agents page lists them too.
            emptyList()
        }
    }
    if (agents.isEmpty()) return
    NessieSection(
        title = session.adminText("agentStore.store.builtInTitle"),
        footer = session.adminText("agentStore.store.builtInDescription"),
    ) {
        for (agent in agents) key(agent.id) { StoreBuiltInRow(session, agent) }
    }
}

private fun storeBlueprint(agent: JSONObject): String? {
    if (agent.opt("systemManaged") != true) return null
    return when (agent.text("systemSlug")) {
        "app-release-agent" -> "appReleaseAgent"
        "agent-designer" -> "agentDesigner"
        "dashboard-designer" -> "dashboardDesigner"
        "delivery-manager" -> "deliveryManager"
        "cfo" -> "cfo"
        else -> null
    }
}

@Composable
private fun StoreBuiltInRow(session: AdminSession, agent: JSONObject) {
    val assistant = agent.text("agentKind") == "personal_assistant"
    val owned = !assistant || agent.text("ownerUserId") == session.viewer.userId
    val attachment = agent.text("avatarAttachmentId")
    val picture = if (!owned || attachment.isEmpty()) "" else "/api/attachments/" + segment(attachment)
    val blueprint = storeBlueprint(agent)
    val name = when {
        blueprint != null -> session.adminText("agents.identity.blueprints." + blueprint)
        assistant -> session.adminText("agents.personalAssistant.title")
        else -> agent.text("name")
    }
    val role = when {
        blueprint != null -> session.adminText("agents.identity.roles." + blueprint)
        assistant -> session.adminText("agents.identity.roles.personalAssistant")
        else -> agent.text("role")
    }
    StorePortraitRow(
        name, picture, subtitle = role, accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("/admin/agents/" + segment(agent.id)) },
    )
}
