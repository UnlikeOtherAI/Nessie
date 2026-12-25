package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** A child as their page needs them: who the rules, the hours and the reading are about. */
internal data class FamilyChild(val userId: String, val name: String) {
    fun path(rest: String): String = "/api/v1/identity/people/${segment(userId)}/$rest"
}

internal val familyAgeBandChoices = listOf("under-6", "6-7", "8-9", "10-12", "13-15", "16-17")

private val familyChildTabs = listOf("chats", "rules", "helpers", "settings")

/**
 * `/family/parents/children/:userId` — one child: their chats with helpers, read only; the house
 * rules; the helpers they may use and when those answer; and the child's own settings. A chat,
 * and what helpers remembered, is a pushed screen of its own. `tab` is the one a link asked for.
 */
@Composable
internal fun FamilyChildPage(session: PageSession, userId: String, tab: String) {
    val actions = rememberActions()
    var chosen by remember { mutableStateOf<String?>(null) }
    val read = familyUncachedRead(session.route.owner to userId, actions.version) {
        listOfNotNull(session.familyPeople().children.firstOrNull { it.userId == userId && userId.isNotEmpty() })
    }
    val found = read.value
    val member = found?.firstOrNull()
    val shown = chosen ?: tab.takeIf { it in familyChildTabs } ?: "chats"
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(member?.name ?: session.fam("shell.sections.parents"), leading = familyLeading(session))
        },
    ) {
        when {
            found == null && read.failed -> NessieErrorState(session.fam("parents.error"), onRetry = actions::refresh)
            found == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            member == null -> NessieEmptyState(
                session.fam("parents.child.missingTitle"), message = session.fam("parents.child.missing"),
            ) { NessieButton(session.fam("parents.backToParents"), { session.open(FamilyPaths.PARENTS) }) }
            else -> {
                val child = FamilyChild(member.userId, member.name)
                NessieRowLayout(leading = { NessieAvatar(member.name) }) {
                    NessieText(member.name, role = NessieTextRole.Title)
                    NessieText(session.memberAge(member), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
                }
                val label = session.fam("parents.child.tabsLabel", "name" to member.name)
                NessieTabStrip(
                    shown, { chosen = it },
                    familyChildTabs.map { NessieTab(it, session.fam("parents.child.tabs.$it")) },
                    Modifier.semantics { contentDescription = label },
                )
                key(child, shown) {
                    when (shown) {
                        "rules" -> FamilyChildRules(session, child)
                        "helpers" -> FamilyChildHelpers(session, child)
                        "settings" -> FamilyChildSettings(session, child, changed = actions::refresh)
                        else -> FamilyChildChats(session, child)
                    }
                }
            }
        }
    }
}

/** A chat's own title, or who it is with. */
internal fun PageSession.childChatTitle(chat: JSONObject): String =
    chat.text("title").trim().ifEmpty { FamilySupervision.helpers(this, chat) }.ifEmpty { fam("parents.child.chatTitle") }

internal fun PageSession.childChatLine(chat: JSONObject): String? {
    val helpers = FamilySupervision.helpers(this, chat)
    if (helpers.isEmpty()) return null
    return fam(
        if (chat.text("kind") == "group") "shell.supervision.reader.group" else "shell.supervision.reader.withAgents",
        "agents" to helpers)
}

/** A child's chats with helpers, newest first, and the way to what helpers remembered. */
@Composable
private fun FamilyChildChats(session: PageSession, child: FamilyChild) {
    val actions = rememberActions()
    val read = familyUncachedRead(child.userId, actions.version) { FamilySupervision.conversations(session, child.userId) }
    val answer = read.value
    NessiePageMargin {
        NessieNotice(
            session.fam("shell.supervision.reader.readOnly", "name" to child.name),
            title = session.fam("shell.supervision.reader.readOnlyBadge"), tone = NessieTone.Info,
        )
    }
    when {
        answer == null && read.failed -> NessieErrorState(
            session.fam("shell.supervision.reader.loadFailed"), layout = NessieStateLayout.Inline,
            onRetry = actions::refresh)
        answer == null -> NessieSkeleton()
        else -> {
            val chats = answer.rows("items").sortedByDescending { it.text("lastMessageAt") }
            NessieSection(
                Modifier.testTag("family.child.chats"), title = session.fam("shell.supervision.reader.conversations"),
                footer = if (answer.optBoolean("truncated")) session.fam("shell.supervision.reader.truncated") else null,
            ) {
                if (chats.isEmpty()) {
                    FamilyCardBlock {
                        NessieText(
                            session.fam("shell.supervision.reader.empty", "name" to child.name),
                            color = NessieColorRole.InkMuted,
                        )
                    }
                }
                chats.forEach { chat ->
                    NessieListRow(
                        session.childChatTitle(chat), subtitle = session.childChatLine(chat),
                        meta = FamilySupervision.said(session, chat.text("lastMessageAt")),
                        leading = NessieRowLeading.Icon(NessieIconName.Message, NessieTone.Accent),
                        accessory = if (chat.optBoolean("unchecked")) {
                            NessieRowAccessory.Pill(session.fam("shell.supervision.reader.unchecked"), NessieTone.Warning)
                        } else {
                            NessieRowAccessory.Chevron
                        },
                        onClick = { session.open(FamilyPaths.childChat(child.userId, chat.text("threadId"))) },
                    )
                }
            }
            NessieSection {
                NessieListRow(
                    session.fam("shell.supervision.reader.memories"),
                    subtitle = session.fam("shell.supervision.reader.memoriesHint", "name" to child.name),
                    leading = NessieRowLeading.Icon(NessieIconName.Sparkles, NessieTone.Accent),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open(FamilyPaths.childMemories(child.userId)) },
                )
            }
        }
    }
}

private val familyAlertKinds = listOf("safety", "distress", "guidance", "rule_workaround")
private val familyUsualAlerts = setOf("safety", "distress", "guidance")

/**
 * Whether this person is a child here, with their age, and which alerts this parent gets. Each
 * choice saves as it is made; the server decides who may be a child and says why not. `changed`
 * is told when the child's standing changed, so the page reads the family again.
 */
@Composable
private fun FamilyChildSettings(session: PageSession, child: FamilyChild, changed: () -> Unit) {
    val scope = rememberCoroutineScope()
    var mark by remember { mutableStateOf<JSONObject?>(null) }
    var alerts by remember { mutableStateOf<Set<String>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var save by remember { mutableStateOf(NessieSaveState.Idle) }

    LaunchedEffect(child.userId) {
        coroutineScope {
            val own = async { familyOptional { session.projObj("/api/auth/me") } }
            val read = familyOptional { session.projObj(child.path("supervision")) }
            mark = read
            failed = read == null
            val kept = own.await()?.obj("user")?.obj("preferences")?.optJSONArray("supervisorAlertKinds")
            alerts = kept?.let { list -> (0 until list.length()).mapNotNull { list.opt(it) as? String }.toSet() + "safety" }
                ?: familyUsualAlerts
        }
    }

    val supervised = mark?.optBoolean("supervised") == true
    val ageBand = mark?.text("ageBand").orEmpty().ifEmpty { null }
    val refusal = mark?.text("refusal").orEmpty().ifEmpty { null }
        ?.let { session.fam("shell.supervision.refusal.$it", "name" to child.name) }

    fun write(isChild: Boolean, band: String?) {
        scope.launch {
            save = NessieSaveState.Saving
            val body = JSONObject().put("supervised", isChild)
                .put("ageBand", if (isChild && band != null) band else JSONObject.NULL)
            val saved = familyOptional { session.exchange(child.path("supervision"), "PUT", body).obj("data") }
            if (saved == null) {
                save = NessieSaveState.Failed
                return@launch
            }
            mark = saved
            save = NessieSaveState.Saved
            if (!isChild) changed()
        }
    }

    fun choose(kind: String, isOn: Boolean) {
        if (kind == "safety") return
        val before = alerts
        val next = (if (isOn) (before ?: familyUsualAlerts) + kind else (before ?: familyUsualAlerts) - kind) + "safety"
        alerts = next
        scope.launch {
            save = NessieSaveState.Saving
            val done = familyTry {
                session.exchange(
                    "/api/auth/me/preferences", "PATCH",
                    JSONObject().put("supervisorAlertKinds", JSONArray(familyAlertKinds.filter { it in next })))
            }
            if (!done) alerts = before
            save = if (done) NessieSaveState.Saved else NessieSaveState.Failed
        }
    }

    if (failed) FamilyRefusalLine(session.fam("shell.supervision.loadFailed"))
    NessieSection(
        Modifier.testTag("family.child.supervision"), title = session.fam("shell.supervision.title"),
        footer = session.fam("shell.supervision.description", "name" to child.name),
    ) {
        NessieSwitchRow(
            session.fam("shell.supervision.switch"), supervised, { write(it, ageBand) },
            icon = NessieIconName.ShieldCheck, isBusy = mark == null && !failed, lockedReason = refusal,
        )
    }
    // A field is not a row: it stands under the card, at the page margin.
    if (supervised && refusal == null) {
        NessiePageMargin {
            NessieFormField(
                session.fam("shell.supervision.ageBand"), help = session.fam("shell.supervision.ageBandHint"),
            ) {
                NessieSelect(
                    session.fam("shell.supervision.ageBandNone"), ageBand, { write(true, it) },
                    familyAgeBandChoices.map { NessieOption(it, session.fam("shell.supervision.ageBands.$it")) },
                )
            }
        }
    }
    NessieSection(
        Modifier.testTag("family.child.alerts"), title = session.fam("shell.supervision.alertKinds.title"),
        footer = session.fam("shell.supervision.alertKinds.description"),
    ) {
        familyAlertKinds.forEach { kind ->
            // Safety cannot be switched off: its own line says so, shown as the reason it is locked.
            val about = session.fam("shell.supervision.alertKinds.kinds.$kind.description")
            NessieSwitchRow(
                session.fam("shell.supervision.alertKinds.kinds.$kind.label"),
                kind == "safety" || kind in (alerts ?: familyUsualAlerts), { choose(kind, it) },
                detail = about, isBusy = alerts == null && !failed, lockedReason = if (kind == "safety") about else null,
            )
        }
    }
    NessiePageMargin { NessieSaveStatus(save) }
}
