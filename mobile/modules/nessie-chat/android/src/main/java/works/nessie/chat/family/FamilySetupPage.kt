package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The family's first run, one screen a step (`admin/src/family/setup/steps.ts`). Which steps a
 * person gets depends only on who they are in the family; where they are is their own setting
 * (`person.firstRun`), so they come back to the next step on any device.
 */
internal object FamilySetup {
    val all = listOf("welcome", "email", "helpers", "people", "done")

    /** The steps that may wait: each offers "Do this later". */
    val canWait = setOf("email", "helpers", "people")

    /** Without answers from the family's website: the three household helpers. */
    val suggested = listOf("basil", "tick", "clip")

    /**
     * The parent who made the family gets all five; a grown-up who joined, their own email and
     * calendar; a child, a welcome.
     */
    fun steps(viewer: FamilyViewer): List<String> = when {
        viewer.supervised -> listOf("welcome", "done")
        viewer.madeTheFamily && viewer.parent -> all
        else -> listOf("welcome", "email", "done")
    }

    fun passed(progress: JSONObject): Map<String, String> {
        val steps = progress.optJSONObject("steps") ?: return emptyMap()
        return steps.keys().asSequence().mapNotNull { step ->
            steps.text(step).takeIf { it == "done" || it == "later" }?.let { step to it }
        }.toMap()
    }

    /** Whether the person has passed every step of their setup, Done included. */
    fun finished(progress: JSONObject, viewer: FamilyViewer): Boolean {
        val passed = passed(progress)
        return steps(viewer).all { it in passed }
    }

    /** "Step 2 of 4": Done is the end, not a step to count, and one counted step shows no count. */
    fun count(session: PageSession, steps: List<String>, step: String): String? {
        val counted = steps.filter { it != "done" }
        val index = counted.indexOf(step)
        if (index < 0 || counted.size <= 1) return null
        return session.fam("setup.count", "number" to index + 1, "total" to counted.size)
    }
}

private data class FamilySetupState(
    val viewer: FamilyViewer, val steps: List<String>, val passed: Map<String, String>, val visibility: String,
)

/**
 * `/family/setup` and `/family/setup/:step` — the first steps. With no step named it opens on the
 * first one the person has neither finished nor put off; when every one is passed it was reopened
 * on purpose, from Me, and starts again at the welcome.
 */
@Composable
internal fun FamilySetupPage(session: PageSession, step: String) {
    val scope = rememberCoroutineScope()
    var phase by remember { mutableStateOf<NessieLoadPhase<FamilySetupState>>(NessieLoadPhase.Loading) }
    var revision by remember { mutableIntStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }

    LaunchedEffect(session.route.owner, revision, LocalGrantRevision.current) {
        val read = familyOptional {
            coroutineScope {
                val kept = async { session.familyStoredSettings("person.firstRun", "calendar.teamVisibility") }
                val viewer = session.familyViewer()
                val settings = kept.await()
                FamilySetupState(
                    viewer, FamilySetup.steps(viewer),
                    FamilySetup.passed(settings["person.firstRun"] as? JSONObject ?: JSONObject()),
                    settings["calendar.teamVisibility"] as? String ?: "")
            }
        }
        if (read != null) phase = NessieLoadPhase.Loaded(read)
        else if (phase !is NessieLoadPhase.Loaded) phase = NessieLoadPhase.Failed(session.fam("setup.loadFailed"))
    }

    fun now(): FamilySetupState? = (phase as? NessieLoadPhase.Loaded)?.value

    /** Records a step; every write carries all the steps recorded so far. */
    suspend fun record(step: String, state: String): Boolean {
        val loaded = now() ?: return false
        busy = true
        failed = false
        val passed = loaded.passed + (step to state)
        val saved = familyTry {
            session.familyWriteSetting("person.firstRun", JSONObject().put("steps", JSONObject(passed)))
        }
        failed = !saved
        if (saved) now()?.let { phase = NessieLoadPhase.Loaded(it.copy(passed = passed)) }
        busy = false
        return saved
    }

    fun pass(step: String, state: String) {
        scope.launch {
            val steps = now()?.steps ?: return@launch
            if (!record(step, state)) return@launch
            steps.getOrNull(steps.indexOf(step) + 1)?.let { session.replace(FamilyPaths.setupStep(it)) }
        }
    }

    /** Done is the end: the setup is remembered as passed and the family chat opens. */
    fun finish() {
        scope.launch {
            if (!record("done", "done")) return@launch
            val rooms = familyOptional { session.projRows("/api/v1/messaging/channels") }.orEmpty()
            session.replace(familyMainChat(rooms)?.let { FamilyPaths.conversation(it.id) } ?: FamilyPaths.CHATS)
        }
    }

    fun share(choice: String) {
        val before = now() ?: return
        phase = NessieLoadPhase.Loaded(before.copy(visibility = choice))
        failed = false
        scope.launch {
            if (familyTry { session.familyWriteSetting("calendar.teamVisibility", choice) }) return@launch
            now()?.let { phase = NessieLoadPhase.Loaded(it.copy(visibility = before.visibility)) }
            failed = true
        }
    }

    NessieScreen(
        Modifier.testTag("family.setup"),
        surface = NessieScreenSurface.Grouped,
        topBar = { NessieTopBar(session.fam("setup.title"), leading = familyLeading(session)) },
    ) {
        NessieLoadState(phase, skeleton = NessieSkeletonVariant.Detail, onRetry = { revision++ }) { loaded ->
            val current = if (step in loaded.steps) step
                else loaded.steps.firstOrNull { it !in loaded.passed } ?: loaded.steps.firstOrNull() ?: "welcome"
            FamilySetup.count(session, loaded.steps, current)?.let {
                NessiePageMargin {
                    NessieText(it, role = NessieTextRole.CaptionStrong, color = NessieColorRole.InkSubtle)
                }
            }
            when (current) {
                "email" -> FamilySetupEmail(session, loaded.visibility, ::share)
                "helpers" -> FamilySetupHelpers(session)
                "people" -> FamilySetupPeople(session)
                "done" -> {
                    FamilySetupHero(session, session.fam("setup.done.title"))
                    FamilyStack {
                        NessieText(session.fam("setup.done.lede"))
                        if ("later" in loaded.passed.values) {
                            NessieText(
                                session.fam("setup.done.putOff"), role = NessieTextRole.Footnote,
                                color = NessieColorRole.InkMuted,
                            )
                        }
                    }
                }
                else -> FamilySetupWelcome(session, loaded.viewer)
            }
            if (failed) FamilyRefusalLine(session.fam("setup.saveFailed"))
            val index = loaded.steps.indexOf(current).coerceAtLeast(0)
            FamilyStack {
                if (current == "done") {
                    NessieButton(
                        session.fam("setup.done.open"), ::finish, icon = NessieIconName.Conversations,
                        variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = busy, enabled = !busy,
                    )
                } else {
                    NessieButton(
                        session.fam(if (current == "welcome") "setup.welcome.start" else "setup.continue"),
                        { pass(current, "done") }, variant = NessieButtonVariant.Primary, fullWidth = true,
                        isLoading = busy, enabled = !busy,
                    )
                    if (current in FamilySetup.canWait) {
                        NessieButton(
                            session.fam("setup.later"), { pass(current, "later") }, variant = NessieButtonVariant.Plain,
                            fullWidth = true, enabled = !busy,
                        )
                    }
                }
                if (index > 0) {
                    NessieButton(
                        session.fam("setup.back"), { session.replace(FamilyPaths.setupStep(loaded.steps[index - 1])) },
                        variant = NessieButtonVariant.Plain, fullWidth = true, enabled = !busy,
                    )
                }
            }
        }
    }
}

@Composable
private fun FamilySetupHero(session: PageSession, title: String) {
    NessieRowLayout(leading = { FamilyNessieAvatar(session, NessieAvatarSize.Xl) }) {
        NessieText(title, role = NessieTextRole.Title, isHeading = true)
    }
}

/** What each line of the welcome is about. Nothing on it is done yet, so no line has a tick. */
private val familyWelcomeIcons = mapOf(
    "maker" to listOf(NessieIconName.Calendar, NessieIconName.Sparkles, NessieIconName.Users),
    "joined" to listOf(NessieIconName.Calendar, NessieIconName.Message, NessieIconName.Person),
    "child" to listOf(NessieIconName.Message, NessieIconName.Sparkles, NessieIconName.ShieldCheck),
)

@Composable
private fun FamilySetupWelcome(session: PageSession, viewer: FamilyViewer) {
    val kind = when {
        viewer.supervised -> "child"
        viewer.madeTheFamily && viewer.parent -> "maker"
        else -> "joined"
    }
    FamilySetupHero(
        session,
        if (viewer.teamName.isEmpty()) session.fam("setup.welcome.titleNoName")
        else session.fam("setup.welcome.title", "name" to viewer.teamName),
    )
    NessieSection {
        familyWelcomeIcons.getValue(kind).forEachIndexed { index, icon ->
            NessieListRow(
                session.fam("setup.welcome.$kind.${index + 1}"),
                leading = NessieRowLeading.Icon(icon, NessieTone.Accent), titleLines = 4,
            )
        }
    }
}

/**
 * Setup's "Your email and calendar", for grown-ups only: connect Google or Microsoft with mail and
 * the calendar in one consent; once an account is connected, what the family sees of the calendar,
 * with Everything suggested and nothing chosen for the person.
 */
@Composable
private fun FamilySetupEmail(session: PageSession, visibility: String, save: (String) -> Unit) {
    var connected by remember { mutableStateOf(false) }
    NessieSection(
        Modifier.testTag("family.setup.email"), title = session.fam("setup.email.title"),
        footer = session.fam("setup.email.private"),
    ) {
        FamilyCardBlock { NessieText(session.fam("setup.email.lede")) }
        FamilyAccounts(session, setup = true) { connected = it }
        FamilySetupMailbox(session)
    }
    FamilyCalendarSharing(
        session, "setup.sharing", visibility,
        footer = session.fam(if (connected) "setup.sharing.suggested" else "setup.sharing.noCalendarYet"), save = save,
    )
}

/**
 * Setup's "Pick your first helpers", for the parent who made the family: the three household
 * helpers, each added through the shelf's own sheet, which says what it will be able to do.
 */
@Composable
private fun FamilySetupHelpers(session: PageSession) {
    val actions = rememberActions()
    var offer by remember { mutableStateOf<FamilyShelfOffer?>(null) }
    val read = readPage(session.route.owner, actions.version) { session.familyRecruits() }
    val recruits = read.value
    NessieSection(
        Modifier.testTag("family.setup.helpers"), title = session.fam("setup.helpers.title"),
        footer = session.fam("setup.helpers.more"),
    ) {
        FamilyCardBlock { NessieText(session.fam("setup.helpers.ledeNoAnswers")) }
        when {
            recruits == null && read.failed -> NessieErrorState(
                session.fam("setup.helpers.loadFailed"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
            recruits == null -> NessieSkeleton(count = 3)
            else -> {
                val listed = FamilySetup.suggested.mapNotNull { key ->
                    recruits.firstOrNull { it.text("key") == key && !it.optBoolean("hireAccessRequired") }
                }.map(::FamilyShelfOffer)
                if (listed.isEmpty()) {
                    FamilyCardBlock { NessieText(session.fam("setup.helpers.none"), color = NessieColorRole.InkMuted) }
                }
                listed.forEach { asked ->
                    key(asked.key) {
                        val name = session.offerName(asked)
                        val hired = asked.recruit.text("hiredAgentId").isNotEmpty()
                        val ready = asked.recruit.optBoolean("available")
                        NessieListRow(
                            name,
                            subtitle = if (hired) session.fam("setup.helpers.added", "name" to name)
                                else session.offerJob(asked),
                            leading = familyHelperLeading(name, asked.key),
                            accessory = when {
                                hired -> NessieRowAccessory.Check
                                !ready -> NessieRowAccessory.Pill(session.fam("setup.helpers.notReady"), NessieTone.Neutral)
                                else -> NessieRowAccessory.Pill(session.fam("setup.helpers.add"), NessieTone.Accent)
                            },
                            onClick = if (!hired && ready) ({ offer = asked }) else null,
                        )
                    }
                }
            }
        }
    }
    offer?.let { asked ->
        key(asked.key) {
            FamilyAddHelperSheet(session, asked) { added ->
                offer = null
                if (added != null) actions.refresh()
            }
        }
    }
}

/**
 * Setup's "Add your family": who is in it, who is invited, and the same two forms the People page
 * has. The first grown-up a new family invites is usually the other parent.
 */
@Composable
private fun FamilySetupPeople(session: PageSession) {
    val actions = rememberActions()
    var inviting by remember { mutableStateOf<FamilyInviteKind?>(null) }
    val read = readPage(session.route.owner, actions.version) { session.familyHousehold() }
    val data = read.value
    NessieSection(
        Modifier.testTag("family.setup.people"), title = session.fam("setup.people.title"),
        footer = session.fam("setup.people.supervision"),
    ) {
        FamilyCardBlock { NessieText(session.fam("setup.people.lede")) }
        when {
            data == null && read.failed -> NessieErrorState(
                session.fam("setup.loadFailed"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
            data == null -> NessieSkeleton(count = 3)
            else -> {
                data.people.members.forEach { member ->
                    val role = when (member.role) {
                        FamilyRole.Parent -> "parent"
                        FamilyRole.GrownUp -> "grown-up"
                        FamilyRole.Child -> "child"
                    }
                    NessieListRow(
                        member.name, subtitle = session.fam("setup.people.roles.$role"),
                        leading = NessieRowLeading.Avatar(member.name),
                    )
                }
                data.waiting.forEach { invitation ->
                    NessieListRow(
                        session.invitationName(invitation),
                        subtitle = session.fam("parents.people.invitedAs.${invitation.role}"),
                        leading = NessieRowLeading.Icon(NessieIconName.Mail),
                    )
                }
                FamilyCardBlock {
                    NessieButtonRow {
                        NessieButton(
                            session.fam("parents.people.inviteGrownUp"), { inviting = FamilyInviteKind.GrownUp },
                            icon = NessieIconName.PersonAdd, variant = NessieButtonVariant.Tinted,
                        )
                        NessieButton(
                            session.fam("parents.people.addChild"), { inviting = FamilyInviteKind.Child },
                            icon = NessieIconName.Plus, variant = NessieButtonVariant.Tinted,
                        )
                    }
                }
            }
        }
    }
    inviting?.let { kind ->
        FamilyInviteSheet(session, kind, seats = data?.grownUps ?: 0, opensOnParent = true) { sent ->
            inviting = null
            if (sent) actions.refresh()
        }
    }
}
