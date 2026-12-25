package works.nessie.chat

import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.family.ui.*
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

    FamilyScreen(
        session, session.fam("helpers.title"), isWide = true, spacing = FamSpace.pad, onRefresh = { actions.refresh() },
        note = data?.takeIf { !it.viewer.supervised }
            ?.let { session.famCount("helpers.subtitle", it.helpers.size + 1) },
        toast = toast, onDismissToast = { toast = null },
    ) {
        FamilyStack(spacing = FamSpace.pad) {
            if (data != null && !data.viewer.supervised) {
                NessieSegmentedControl(
                    session.fam("helpers.tabs.label"), shown, { chosen = it },
                    listOf(
                        NessieOption("mine", session.fam("helpers.tabs.mine")),
                        NessieOption("add", session.fam("helpers.tabs.add")),
                    ),
                    Modifier.widthIn(max = 420.dp),
                )
            }
            refusal?.let { FamilyRefusal(it) }
            FamilyLoad(session, read, session.fam("helpers.error"), rows = 6, retry = actions::refresh) { loaded ->
                if (shown == "add" && !loaded.viewer.supervised) {
                    FamilyShelf(session, loaded.shelf, retry = actions::refresh) { offer = it }
                } else {
                    // The person's own Nessie first, then the family's helpers.
                    FamGrid(
                        listOf(null) + loaded.helpers, HELPER_CARD, Modifier.testTag("family.helpers.mine"),
                        gap = FamSpace.pad,
                    ) { helper ->
                        if (helper == null) {
                            FamilyNessieCard(session, opening) {
                                open(session.fam("chat.nessie")) { session.familyAssistantChat().id }
                            }
                        } else key(helper.id) {
                            FamilyHelperCard(
                                session, helper, parent = loaded.viewer.parent, opening = opening,
                                chat = { open(helper.name) { session.familyHelperChat(helper.id) } },
                                changed = actions::refresh,
                            )
                        }
                    }
                }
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

/** The narrowest a helper's card is drawn; as many stand beside each other as have room. */
private val HELPER_CARD = 300.dp

@Composable
private fun FamilyNessieCard(session: PageSession, opening: Boolean, chat: () -> Unit) {
    val nessie = session.fam("chat.nessie")
    FamCard(Modifier.testTag("family.helper.nessie")) {
        FamilyHelperHead(
            nessie, session.fam("helpers.nessie.job"), portrait = { FamilyNessieAvatar(session, NessieAvatarSize.Lg) },
        ) {
            FamButton(
                session.fam("helpers.card.chat"), chat, tone = FamButtonTone.Quiet, isCompact = true,
                enabled = !opening, label = session.fam("helpers.card.chatWith", "name" to nessie),
            )
        }
    }
}

@Composable
private fun FamilyShelf(
    session: PageSession, shelf: List<FamilyShelfOffer>?, retry: () -> Unit, add: (FamilyShelfOffer) -> Unit,
) {
    when {
        shelf == null ->
            FamFailed(session.fam("helpers.storeError"), retryLabel = session.copy("Try again"), retry = retry)
        shelf.isEmpty() -> FamEmpty(session.fam("helpers.store.allAdded"), icon = NessieIconName.CheckCircle)
        else -> FamGrid(shelf, HELPER_CARD, Modifier.testTag("family.helpers.shelf"), gap = FamSpace.pad) { offer ->
            FamilyShelfCard(session, offer) { add(offer) }
        }
    }
}

@Composable
private fun FamilyShelfCard(session: PageSession, offer: FamilyShelfOffer, add: () -> Unit) {
    val name = session.offerName(offer)
    val muted = LocalFamPalette.current.inkMuted
    FamCard(Modifier.testTag("family.helper.offer.${offer.key}")) {
        FamilyHelperHead(
            name, session.offerJob(offer), portrait = { FamilyHelperAvatar(name, offer.key, NessieAvatarSize.Lg) },
        ) {
            if (!offer.recruit.optBoolean("available")) {
                FamText(session.fam("helpers.store.notReady"), FamType.Note, colour = muted)
            } else if (offer.recruit.optBoolean("canHire")) {
                FamButton(
                    session.fam("helpers.store.add"), add, isCompact = true,
                    label = session.fam("helpers.store.addNamed", "name" to name),
                )
            }
        }
        FamText(session.fam("helpers.helper.${offer.key}.about"), FamType.Note, colour = muted)
        FamText(session.helperAudience(offer.recruit), FamType.Small, colour = muted, weight = FontWeight.W500)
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
