package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** `/family/setup` and each step: the first run. The root shows the person's next step. */
@Composable
internal fun FamilySetupPage(session: PageSession) {
    val actions = rememberActions()
    var version by remember { mutableIntStateOf(0) }
    val read = familyUncachedRead("${session.route.owner}:family-setup", version) { session.familySetupState() }
    // The step this screen is, settled on first read so going back to it shows the same one.
    var step by rememberSaveable(session.route.owner) { mutableStateOf("") }
    val state = read.value
    val asked = session.uri.pathSegments.getOrNull(2).orEmpty()
    LaunchedEffect(state != null) {
        if (state != null && step.isEmpty()) step = if (asked in state.steps) asked else state.next
    }

    /** Records the step, then runs [then]. Every write carries every step passed so far. */
    fun record(value: String, then: suspend () -> Unit) {
        val current = step
        actions.submit("family-setup", session.famHouse("setup.saveFailed")) {
            // Read again first: another screen or device may have passed a step since.
            val passed = withContext(PageReadMode(forceNetwork = true)) { session.familySetupState().passed }
            session.familyRecordSetup(passed + (current to value))
            version++
            then()
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            val title = session.famHouse("setup.title")
            NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
    ) {
        when {
            state == null && read.failed ->
                NessieErrorState(session.famHouse("setup.loadFailed"), onRetry = { version++ })
            state == null || step.isEmpty() -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            step == "done" -> FamilySetupDone(session, state, actions.busy != null) { open ->
                record("done", open)
            }
            else -> FamilySetupStep(session, state, step, actions.busy != null) { value ->
                val next = state.after(step)
                record(value) { if (next != null) session.open(familySetupPath(next)) }
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
    }
}

/** One step: where the person is, its question, what it needs and the way on. */
@Composable
private fun FamilySetupStep(
    session: PageSession, state: FamilySetupState, step: String, busy: Boolean, pass: (String) -> Unit,
) {
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("setup.$key", *values)
    session.familySetupCount(state, step)?.let { FamilyPlanNote(it) }
    val title = when (step) {
        "email" -> word("email.title")
        "helpers" -> word("helpers.title")
        "people" -> word("people.title")
        else ->
            if (state.teamName.isEmpty()) word("welcome.titleNoName")
            else word("welcome.title", "name" to state.teamName)
    }
    NessiePageMargin { NessieText(title, role = NessieTextRole.Title) }
    when (step) {
        "email" -> {
            FamilyPlanNote(word("email.lede"))
            FamilySetupEmail(session, state.userId)
        }
        "helpers" -> FamilySetupHelpers(session)
        "people" -> {
            FamilyPlanNote(word("people.lede"))
            FamilySetupPeople(session)
        }
        else -> {
            val kind = if (state.supervised) "child" else if (state.madeTheFamily) "maker" else "joined"
            NessieSection {
                FamilySetupNessie(session)
                (1..3).forEach { NessieListRow(word("welcome.$kind.$it"), titleLines = 5) }
            }
        }
    }
    NessiePageMargin {
        val label = if (step == "welcome") word("welcome.start") else word("continue")
        NessieButton(label, { pass("done") }, fullWidth = true, enabled = !busy)
        state.before(step)?.let { back ->
            NessieButton(
                word("back"), { session.open(familySetupPath(back)) },
                variant = NessieButtonVariant.Secondary, fullWidth = true, enabled = !busy,
            )
        }
        if (step in familySetupCanWait) {
            NessieButton(
                word("later"), { pass("later") },
                variant = NessieButtonVariant.Plain, fullWidth = true, enabled = !busy,
            )
        }
    }
}

@Composable
private fun FamilySetupNessie(session: PageSession) {
    val name = session.famHouse("setup.welcome.nessie")
    NessieListRow(
        name, leading = NessieRowLeading.Avatar(name, familyHelperArt("nessie"), NessieIconName.Sparkles))
}

/** The end: what was put off waits in Me, and the one way on opens the family chat. */
@Composable
private fun FamilySetupDone(
    session: PageSession, state: FamilySetupState, busy: Boolean, finish: (suspend () -> Unit) -> Unit,
) {
    fun word(key: String) = session.famHouse("setup.done.$key")
    NessiePageMargin { NessieText(word("title"), role = NessieTextRole.Title) }
    NessieSection {
        FamilySetupNessie(session)
        NessieListRow(word("lede"), titleLines = 5)
        if ("later" in state.passed.values) NessieListRow(word("putOff"), titleLines = 5)
    }
    NessiePageMargin {
        NessieButton(word("open"), {
            finish {
                // Where there is no family chat yet, or it cannot be read, the list of chats opens.
                val chat = familyOptional { familyMainChat(session.projRows("/api/v1/messaging/channels")) }
                session.open(chat?.let { FamilyPaths.conversation(it.id) } ?: FamilyPaths.CHATS)
            }
        }, fullWidth = true, enabled = !busy)
    }
}
