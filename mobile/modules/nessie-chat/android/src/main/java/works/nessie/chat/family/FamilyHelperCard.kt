package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.*
import works.nessie.ui.*

/**
 * The top of a helper's card, in the family and on the shelf: its portrait, its name and its job
 * with the one thing to do with it beside them.
 */
@Composable
internal fun FamilyHelperHead(
    name: String, job: String, portrait: @Composable () -> Unit, action: @Composable () -> Unit,
) = Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
    portrait()
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
        FamText(name, FamType.Section, Modifier.semantics { heading() })
        if (job.isNotEmpty()) FamText(job, FamType.Note, colour = LocalFamPalette.current.inkMuted)
    }
    action()
}

/**
 * One of the family's helpers on its card: Chat, what it has been allowed to do, whether it emails
 * this person what it finds, and for a parent its name and the way to remove it. Each switch saves
 * when pressed. The access rows are the helper's own setup list, so someone who may not change one
 * sees how it stands and that a parent can. `opening` is true while any helper's chat is being
 * opened, and `changed` is called when this one was renamed or removed.
 */
@Composable
internal fun FamilyHelperCard(
    session: PageSession, helper: FamilyHelper, parent: Boolean, opening: Boolean, chat: () -> Unit,
    changed: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val agent = segment(helper.id)
    var access by remember { mutableStateOf(emptyList<JSONObject>()) }
    var accessFailed by remember { mutableStateOf(false) }
    var emails by remember { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(emptySet<String>()) }
    var renaming by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }

    suspend fun readAccess() {
        val setup = familyOptional { session.projObj("/api/v1/agents/recruits/agents/$agent/setup") }
        if (setup != null) access = setup.rows("items").filter { it.text("kind") == "access" }
        accessFailed = setup == null && access.isEmpty()
    }

    LaunchedEffect(helper.id) {
        launch { emails = familyOptional { session.projObj("/api/v1/comms/agents/$agent/email-subscription") } }
        if (helper.key != null) readAccess()
    }

    fun allow(kind: String, enabled: Boolean) {
        busy = busy + kind
        refusal = null
        scope.launch {
            val done = familyTry {
                session.exchange(
                    "/api/v1/agents/recruits/agents/$agent/access/${segment(kind)}", "PUT",
                    JSONObject().put("enabled", enabled))
            }
            if (!done) refusal = session.fam("helpers.access.failed")
            readAccess()
            busy = busy - kind
        }
    }

    fun subscribe(subscribed: Boolean) {
        busy = busy + "emails"
        refusal = null
        scope.launch {
            val answer = familyOptional {
                session.exchange(
                    "/api/v1/comms/agents/$agent/email-subscription", "PUT", JSONObject().put("subscribed", subscribed),
                ).obj("data")
            }
            if (answer != null) emails = answer else refusal = session.fam("helpers.emails.failed")
            busy = busy - "emails"
        }
    }

    fun remove() {
        scope.launch {
            val removed = familyTry { session.exchange("/api/v1/agents/$agent?deleteDocuments=true", "DELETE") }
            if (removed) changed() else refusal = session.fam("helpers.remove.failed", "name" to helper.name)
        }
    }

    // Shown when the helper can email its finds, or already does.
    val finds = emails?.takeIf { it.isNull("unavailable") || it.optBoolean("subscribed") }
    val muted = LocalFamPalette.current.inkMuted
    FamCard(Modifier.testTag("family.helper.${helper.key ?: helper.id}")) {
        FamilyHelperHead(
            helper.name, session.helperJob(helper),
            portrait = { FamilyHelperAvatar(helper.name, helper.key, NessieAvatarSize.Lg) },
        ) {
            FamButton(
                session.fam("helpers.card.chat"), chat, tone = FamButtonTone.Quiet, isCompact = true,
                enabled = !opening, label = session.fam("helpers.card.chatWith", "name" to helper.name),
            )
        }
        if (accessFailed) FamText(session.fam("helpers.access.error"), FamType.Note, colour = muted)
        if (access.isNotEmpty() || finds != null) {
            Column(verticalArrangement = Arrangement.spacedBy(FamSpace.hair)) {
                if (access.isNotEmpty()) {
                    FamText(
                        session.fam("helpers.access.cardHeading", "name" to helper.name), FamType.Small, colour = muted)
                }
                // Null is the row for emails, after what the helper may do.
                FamRows(if (finds != null) access + null else access) { row ->
                    if (row != null) {
                        val kind = row.text("access")
                        val allowed = row.optBoolean("done")
                        val mine = row.optBoolean("canAct")
                        FamSwitchRow(
                            session.helperAccessLine(kind), allowed,
                            note = if (mine) null
                                else session.fam(if (allowed) "helpers.access.allowed" else "helpers.access.askParent"),
                            isBusy = kind in busy, onChange = if (mine) ({ allow(kind, it) }) else null,
                        )
                    } else {
                        val isOn = finds?.optBoolean("subscribed") == true
                        FamSwitchRow(
                            session.fam("helpers.emails.label", "name" to helper.name), isOn,
                            note = if (isOn) session.fam("helpers.emails.on")
                                else session.fam("helpers.emails.off", "name" to helper.name),
                            isBusy = "emails" in busy, onChange = ::subscribe,
                        )
                    }
                }
            }
        }
        refusal?.let { FamilyRefusal(it) }
        if (parent) {
            Row(horizontalArrangement = Arrangement.spacedBy(FamSpace.page)) {
                FamLink(
                    session.fam("helpers.card.rename"), { renaming = true },
                    label = session.fam("helpers.card.renameNamed", "name" to helper.name),
                )
                FamLink(
                    session.fam("helpers.card.remove"), { confirmRemove = true },
                    label = session.fam("helpers.card.removeNamed", "name" to helper.name),
                )
            }
        }
    }
    if (renaming) {
        FamilyHelperRename(session, helper) { renamed ->
            renaming = false
            if (renamed) changed()
        }
    }
    NessieConfirm(
        isPresented = confirmRemove,
        title = session.fam("helpers.remove.title", "name" to helper.name),
        confirmTitle = session.fam("helpers.remove.confirm"),
        cancelTitle = session.fam("helpers.remove.cancel"),
        onConfirm = {
            confirmRemove = false
            remove()
        },
        onDismiss = { confirmRemove = false },
        message = session.fam("helpers.remove.body", "name" to helper.name),
    )
}

/** A helper's new name; `close` gets true when it was saved. */
@Composable
private fun FamilyHelperRename(session: PageSession, helper: FamilyHelper, close: (Boolean) -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf(helper.name) }
    var saving by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    val wanted = name.trim().take(80)
    NessieSheet(
        session.fam("helpers.card.renameNamed", "name" to helper.name), isPresented = true,
        onClose = { if (!saving) close(false) },
        confirm = NessieSheetAction(
            session.fam(if (saving) "helpers.rename.saving" else "helpers.rename.save"),
            enabled = !saving && wanted.isNotEmpty() && wanted != helper.name, isLoading = saving,
        ) {
            saving = true
            refusal = null
            scope.launch {
                val saved = familyTry {
                    session.exchange("/api/v1/agents/${segment(helper.id)}", "PUT", JSONObject().put("name", wanted))
                }
                saving = false
                if (saved) close(true) else refusal = session.fam("helpers.rename.failed")
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.fam("helpers.rename.label"), error = refusal) {
                NessieTextField(name, { name = it }, helper.name)
            }
        }
    }
}
