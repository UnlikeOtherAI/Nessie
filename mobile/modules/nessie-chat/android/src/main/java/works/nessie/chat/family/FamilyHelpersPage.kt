package works.nessie.chat

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** A helper on Nessie's shelf the family has not added yet. */
internal class FamilyShelfOffer(val recruit: JSONObject) {
    val key: String get() = recruit.text("key")

    companion object {
        /**
         * What the family can still add: a listing this app has words for, not hired yet, and whose
         * job needs nothing the family could not give it.
         */
        fun shelf(recruits: List<JSONObject>): List<FamilyShelfOffer> = recruits.filter {
            it.text("key") in FamilyHelpers.keys && it.text("hiredAgentId").isEmpty() &&
                !it.optBoolean("hireAccessRequired")
        }.map(::FamilyShelfOffer)

        /**
         * An access starts allowed when this person may give it, except using websites, which a
         * parent switches on later (`accessStartsAllowed`).
         */
        fun startsAllowed(access: JSONObject): Boolean =
            access.optBoolean("canGrant") && access.text("access") != "browser"
    }
}

internal fun PageSession.offerName(offer: FamilyShelfOffer): String = fam("shell.helpers.${offer.key}")
internal fun PageSession.offerJob(offer: FamilyShelfOffer): String = fam("helpers.helper.${offer.key}.job")

private class FamilyHelpersData(
    val viewer: FamilyViewer,
    val helpers: List<FamilyHelper>,
    /** Null when the shelf could not be read. */
    val shelf: List<FamilyShelfOffer>?,
)

private suspend fun PageSession.familyHelpersData(): FamilyHelpersData = coroutineScope {
    val listings = async { familyOptional { familyRecruits() } }
    val reader = async { familyViewer() }
    val agents = projRows("/api/v1/agents")
    val recruits = listings.await()
    FamilyHelpersData(
        reader.await(), FamilyHelpers.build(agents, recruits.orEmpty()), recruits?.let(FamilyShelfOffer::shelf))
}

/**
 * `/family/helpers` — the helpers the family has, and for a grown-up the shelf to add more from. A
 * child gets no shelf: they see the helpers they may use, one tap from each chat. `tab` `add`
 * opens on the shelf.
 */
@Composable
internal fun FamilyHelpersPage(session: PageSession, tab: String) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    var chosen by remember { mutableStateOf<String?>(null) }
    var opened by remember { mutableStateOf<FamilyHelper?>(null) }
    var offer by remember { mutableStateOf<FamilyShelfOffer?>(null) }
    var opening by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    val read = readPage(session.route.owner, actions.version) { session.familyHelpersData() }
    // Read again when the person comes back to this screen: what it shows may have changed.
    RefreshVisiblePage(session, read.loading) { actions.refresh() }
    val data = read.value
    val shown = chosen ?: if (tab == "add") "add" else "mine"

    fun open(name: String, find: suspend () -> String) {
        if (opening) return
        opening = true
        refusal = null
        scope.launch {
            val channel = familyOptional { find() }.orEmpty()
            opening = false
            if (channel.isEmpty()) refusal = session.fam("helpers.card.chatFailed", "name" to name)
            else session.open(FamilyPaths.conversation(channel))
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = { NessieTopBar(session.fam("helpers.title"), leading = familyLeading(session)) },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        when {
            data == null && read.failed -> NessieErrorState(session.fam("helpers.error"), onRetry = actions::refresh)
            data == null -> NessieSkeleton()
            else -> {
                if (!data.viewer.supervised) {
                    FamilyStack {
                        NessieText(
                            session.famCount("helpers.subtitle", data.helpers.size + 1), role = NessieTextRole.Label,
                            color = NessieColorRole.InkMuted,
                        )
                        NessieSegmentedControl(
                            session.fam("helpers.tabs.label"), shown, { chosen = it },
                            listOf(
                                NessieOption("mine", session.fam("helpers.tabs.mine")),
                                NessieOption("add", session.fam("helpers.tabs.add")),
                            ),
                        )
                    }
                }
                refusal?.let { FamilyRefusalLine(it) }
                if (shown == "add" && !data.viewer.supervised) {
                    FamilyShelf(session, data.shelf, retry = actions::refresh) { offer = it }
                } else {
                    NessieSection(Modifier.testTag("family.helpers.mine")) {
                        FamilyHelperRow(
                            session, session.fam("chat.nessie"), session.fam("helpers.nessie.job"), enabled = !opening,
                            portrait = { FamilyNessieAvatar(session, NessieAvatarSize.Lg) }, detail = null,
                        ) { open(session.fam("chat.nessie")) { session.familyAssistantChat().id } }
                        data.helpers.forEach { helper ->
                            key(helper.id) {
                                FamilyHelperRow(
                                    session, helper.name, session.helperJob(helper), enabled = !opening,
                                    portrait = { FamilyHelperAvatar(helper.name, helper.key, NessieAvatarSize.Lg) },
                                    detail = { opened = helper },
                                ) { open(helper.name) { session.familyHelperChat(helper.id) } }
                            }
                        }
                    }
                }
            }
        }
    }
    opened?.let { helper ->
        key(helper.id) {
            FamilyHelperSheet(session, helper, parent = data?.viewer?.parent == true) { changed ->
                opened = null
                if (changed) actions.refresh()
            }
        }
    }
    offer?.let { asked ->
        key(asked.key) {
            FamilyAddHelperSheet(session, asked) { added ->
                offer = null
                if (added != null) {
                    toast = NessieToast(session.fam("helpers.store.added", "name" to added))
                    chosen = "mine"
                    actions.refresh()
                }
            }
        }
    }
}

/** One helper: the row opens its chat, and the button at its end what it may do. */
@Composable
private fun FamilyHelperRow(
    session: PageSession, name: String, job: String, enabled: Boolean, portrait: @Composable () -> Unit,
    detail: (() -> Unit)?, chat: () -> Unit,
) {
    val more: (@Composable () -> Unit)? = if (detail == null) null else ({
        NessieIconButton(
            NessieIconName.Ellipsis, session.fam("helpers.access.cardHeading", "name" to name), detail,
            size = NessieButtonSize.Compact,
        )
    })
    NessieRowLayout(leading = portrait, trailing = more) {
        NessiePressable(
            chat, Modifier.fillMaxWidth(), feedback = NessieFeedback.Fade, enabled = enabled,
            label = session.fam("helpers.card.chatWith", "name" to name),
        ) {
            androidx.compose.foundation.layout.Column {
                NessieText(name, role = NessieTextRole.BodyStrong)
                if (job.isNotEmpty()) NessieText(job, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            }
        }
    }
}

@Composable
private fun FamilyShelf(
    session: PageSession, shelf: List<FamilyShelfOffer>?, retry: () -> Unit, add: (FamilyShelfOffer) -> Unit,
) {
    when {
        shelf == null ->
            NessieErrorState(session.fam("helpers.storeError"), layout = NessieStateLayout.Inline, onRetry = retry)
        shelf.isEmpty() -> NessieEmptyState(session.fam("helpers.store.allAdded"), icon = NessieIconName.CheckCircle)
        else -> NessieSection(Modifier.testTag("family.helpers.shelf")) {
            shelf.forEach { offer ->
                key(offer.key) {
                    val name = session.offerName(offer)
                    val ready = offer.recruit.optBoolean("available")
                    val hires = ready && offer.recruit.optBoolean("canHire")
                    NessieListRow(
                        name, subtitle = familyDetails(session.offerJob(offer), session.helperAudience(offer.recruit)),
                        leading = familyHelperLeading(name, offer.key),
                        accessory = when {
                            !ready -> NessieRowAccessory.Pill(session.fam("helpers.store.notReady"), NessieTone.Neutral)
                            hires -> NessieRowAccessory.Pill(session.fam("helpers.store.add"), NessieTone.Accent)
                            else -> null
                        },
                        onClick = if (hires) ({ add(offer) }) else null,
                    )
                }
            }
        }
    }
}

/**
 * Add a helper: who it is, what it will be able to do from the start, and what a parent can allow
 * later. Nothing is added until the person says so. `close` gets the new helper's name when it was
 * added.
 */
@Composable
internal fun FamilyAddHelperSheet(session: PageSession, offer: FamilyShelfOffer, close: (String?) -> Unit) {
    val scope = rememberCoroutineScope()
    var adding by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    val name = session.offerName(offer)
    val access = remember(offer) { offer.recruit.rows("access") }

    fun add() {
        adding = true
        refusal = null
        scope.launch {
            try {
                val allowed = access.filter(FamilyShelfOffer::startsAllowed).map { it.text("access") }
                val hired = session.post(
                    "/api/v1/agents/recruits/${segment(offer.key)}/hire", JSONObject().put("access", JSONArray(allowed)))
                close(hired.text("name").ifEmpty { name })
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                val taken = (failure as? PageFailure)?.detail?.text("code") == "RECRUIT_NAME_TAKEN"
                refusal = session.fam(if (taken) "helpers.store.nameTaken" else "helpers.store.addFailed", "name" to name)
            } finally {
                adding = false
            }
        }
    }

    NessieSheet(
        session.fam("helpers.access.title", "name" to name),
        isPresented = true,
        onClose = { if (!adding) close(null) },
        subtitle = session.offerJob(offer),
        confirm = NessieSheetAction(
            session.fam(if (adding) "helpers.store.adding" else "helpers.access.confirm", "name" to name),
            enabled = !adding, isLoading = adding,
        ) { add() },
    ) {
        NessieRowLayout(leading = { FamilyHelperAvatar(name, offer.key, NessieAvatarSize.Xl) }) {
            NessieText(session.fam("helpers.helper.${offer.key}.about"))
        }
        if (access.isNotEmpty()) {
            NessieSection(title = session.fam("helpers.access.willBeAble", "name" to name)) {
                access.forEach { line ->
                    val grants = line.optBoolean("canGrant")
                    NessieListRow(
                        session.helperAccessLine(line.text("access")),
                        subtitle = when {
                            !grants -> session.fam("helpers.access.parentLater")
                            FamilyShelfOffer.startsAllowed(line) -> null
                            else -> session.fam("helpers.access.offToStart")
                        },
                        leading = NessieRowLeading.Icon(if (grants) NessieIconName.Check else NessieIconName.Lock),
                        titleLines = 3, subtitleLines = 3,
                    )
                }
            }
        }
        if (access.any { !it.optBoolean("canGrant") }) {
            NessiePageMargin {
                NessieText(
                    session.fam("helpers.access.addWithoutRest", "name" to name), role = NessieTextRole.Footnote,
                    color = NessieColorRole.InkMuted,
                )
            }
        }
        refusal?.let { FamilyRefusalLine(it) }
    }
}

/**
 * One helper's card: what it does, what it has been allowed to do, whether it emails this person
 * what it finds, and for a parent its name and the way to remove it. Each switch saves when
 * pressed. The access rows are the helper's own setup list, so someone who may not change one sees
 * how it stands and that a parent can. `close` gets true when the helper was renamed or removed.
 */
@Composable
internal fun FamilyHelperSheet(session: PageSession, helper: FamilyHelper, parent: Boolean, close: (Boolean) -> Unit) {
    val scope = rememberCoroutineScope()
    val agent = segment(helper.id)
    var access by remember { mutableStateOf<NessieLoadPhase<List<JSONObject>>>(NessieLoadPhase.Loading) }
    var emails by remember { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(emptySet<String>()) }
    var name by remember { mutableStateOf(helper.name) }
    var saving by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    val job = session.helperJob(helper)
    val about = session.helperAbout(helper)
    val newName = name.trim().take(80)

    suspend fun readAccess() {
        val setup = familyOptional { session.projObj("/api/v1/agents/recruits/agents/$agent/setup") }
        if (setup != null) {
            access = NessieLoadPhase.Loaded(setup.rows("items").filter { it.text("kind") == "access" })
        } else if (access !is NessieLoadPhase.Loaded) {
            access = NessieLoadPhase.Failed(session.fam("helpers.access.error"))
        }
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

    fun rename() {
        saving = true
        refusal = null
        scope.launch {
            val saved = familyTry { session.exchange("/api/v1/agents/$agent", "PUT", JSONObject().put("name", newName)) }
            saving = false
            if (saved) close(true) else refusal = session.fam("helpers.rename.failed")
        }
    }

    fun remove() {
        scope.launch {
            val removed = familyTry { session.exchange("/api/v1/agents/$agent?deleteDocuments=true", "DELETE") }
            if (removed) close(true) else refusal = session.fam("helpers.remove.failed", "name" to helper.name)
        }
    }

    NessieSheet(
        helper.name, isPresented = true, onClose = { close(false) }, subtitle = job.ifEmpty { null },
    ) {
        if (about.isNotEmpty()) {
            NessieRowLayout(leading = { FamilyHelperAvatar(helper.name, helper.key, NessieAvatarSize.Xl) }) {
                NessieText(about)
            }
        }
        refusal?.let { FamilyRefusalLine(it) }
        if (helper.key != null) {
            when (val rows = access) {
                is NessieLoadPhase.Loading -> NessieSkeleton(count = 2)
                is NessieLoadPhase.Failed -> NessiePageMargin {
                    NessieText(rows.message, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
                }
                is NessieLoadPhase.Loaded -> if (rows.value.isNotEmpty()) {
                    NessieSection(title = session.fam("helpers.access.cardHeading", "name" to helper.name)) {
                        rows.value.forEach { row ->
                            val kind = row.text("access")
                            val done = row.optBoolean("done")
                            if (row.optBoolean("canAct")) {
                                NessieSwitchRow(
                                    session.helperAccessLine(kind), done, { allow(kind, it) },
                                    detail = session.fam(if (done) "helpers.access.allowed" else "helpers.access.notAllowed"),
                                    isBusy = kind in busy,
                                )
                            } else {
                                NessieListRow(
                                    session.helperAccessLine(kind),
                                    subtitle = session.fam(if (done) "helpers.access.allowed" else "helpers.access.askParent"),
                                    leading = NessieRowLeading.Icon(if (done) NessieIconName.Check else NessieIconName.Lock),
                                    titleLines = 3,
                                )
                            }
                        }
                    }
                }
            }
        }
        // Shown when the helper can email its finds, or already does.
        emails?.takeIf { it.isNull("unavailable") || it.optBoolean("subscribed") }?.let { finds ->
            val subscribed = finds.optBoolean("subscribed")
            NessieSection {
                NessieSwitchRow(
                    session.fam("helpers.emails.label", "name" to helper.name), subscribed, ::subscribe,
                    detail = if (subscribed) session.fam("helpers.emails.on")
                        else session.fam("helpers.emails.off", "name" to helper.name),
                    icon = NessieIconName.Mail, isBusy = "emails" in busy,
                )
            }
        }
        if (parent) {
            NessieSection {
                FamilyStack {
                    NessieFormField(session.fam("helpers.rename.label")) {
                        NessieTextField(name, { name = it }, helper.name)
                    }
                    NessieButton(
                        session.fam(if (saving) "helpers.rename.saving" else "helpers.rename.save"), ::rename,
                        isLoading = saving, enabled = !saving && newName.isNotEmpty() && newName != helper.name,
                    )
                }
            }
            NessiePageMargin {
                NessieButton(
                    session.fam("helpers.card.removeNamed", "name" to helper.name), { confirmRemove = true },
                    icon = NessieIconName.Trash, variant = NessieButtonVariant.Plain, destructive = true,
                )
            }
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
