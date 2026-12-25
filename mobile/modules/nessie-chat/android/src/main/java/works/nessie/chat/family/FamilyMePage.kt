package works.nessie.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.*
import works.nessie.ui.*

/** What the Me page reads once: the account, and the person's own settings. */
private data class FamilyMe(
    val account: JSONObject, val viewer: FamilyViewer, val settings: Map<String, Any?>,
    /** The one the family has given them while they have not chosen. */
    val given: FamPersonColour,
) {
    val userId: String get() = account.obj("user").id
    val name: String get() = account.obj("user").text("displayName")
    val chosen: FamPersonColour? get() = FamPersonColour.named(text("person.colour"))

    /** The two languages the family speaks; anything else reads as English. */
    val language: String
        get() = if (account.obj("user").obj("preferences").text("language") == "cs") "cs" else "en-GB"
    val families: List<JSONObject> get() = account.rows("uoaTeams").filter { it.text("interface") == "family" }

    fun text(key: String): String = settings[key] as? String ?: ""

    companion object {
        val keys = arrayOf("person.colour", "person.formOfAddress", "calendar.teamVisibility", "person.firstRun")
    }
}

/** A person's own settings as they were stored: a word, or an object. */
internal suspend fun PageSession.familyStoredSettings(vararg keys: String): Map<String, Any?> =
    projObj("/api/v1/workflows/settings/scoped?keys=${keys.joinToString(",")}&scope=user").rows("settings")
        .associate { it.text("key") to it.opt("value")?.takeIf { value -> value != JSONObject.NULL } }

/**
 * `/family/me` — how a person appears to the family and is spoken to: their picture, colour, what
 * helpers call them and their language; their own email and calendar; and their account. Everyone
 * has it, children included, and it only ever changes the signed-in person's own.
 */
@Composable
internal fun FamilyMePage(session: PageSession) {
    val scope = rememberCoroutineScope()
    var phase by remember { mutableStateOf<NessieLoadPhase<FamilyMe>>(NessieLoadPhase.Loading) }
    var revision by remember { mutableIntStateOf(0) }
    var address by remember { mutableStateOf("") }
    var addressState by remember { mutableStateOf(NessieSaveState.Idle) }
    var refusal by remember { mutableStateOf<String?>(null) }
    var leaving by remember { mutableStateOf(false) }
    val mine = (phase as? NessieLoadPhase.Loaded)?.value

    suspend fun load() {
        val read = familyOptional {
            coroutineScope {
                val kept = async { familyOptional { session.familyStoredSettings(*FamilyMe.keys) } }
                val users = async { familyOptional { session.familyUsers() }.orEmpty() }
                val account = session.projObj("/api/auth/me")
                val given = FamilyColours.of(users.await())[account.obj("user").id]
                FamilyMe(
                    account, session.familyViewer(account), kept.await().orEmpty(), given ?: FamPersonColour.Family)
            }
        }
        if (read == null) {
            if (phase !is NessieLoadPhase.Loaded) phase = NessieLoadPhase.Failed(session.fam("me.loadFailed"))
            return
        }
        if (phase !is NessieLoadPhase.Loaded) address = read.text("person.formOfAddress")
        phase = NessieLoadPhase.Loaded(read)
    }

    LaunchedEffect(session.route.owner, revision, LocalGrantRevision.current) { load() }

    /** One of the person's own settings, saved as it is chosen; a refusal puts the page back. */
    fun write(key: String, value: String, failed: String) {
        val now = (phase as? NessieLoadPhase.Loaded)?.value ?: return
        val before = now.settings[key]
        phase = NessieLoadPhase.Loaded(now.copy(settings = now.settings + (key to value)))
        refusal = null
        scope.launch {
            if (familyTry { session.familyWriteSetting(key, value) }) return@launch
            (phase as? NessieLoadPhase.Loaded)?.value?.let {
                phase = NessieLoadPhase.Loaded(it.copy(settings = it.settings + (key to before)))
            }
            refusal = session.fam(failed)
        }
    }

    // A pause in typing saves what helpers call the person; nothing else is needed.
    LaunchedEffect(address, mine != null) {
        val now = (phase as? NessieLoadPhase.Loaded)?.value ?: return@LaunchedEffect
        val wanted = address.trim()
        if (wanted == now.text("person.formOfAddress")) return@LaunchedEffect
        delay(900)
        if (wanted.length > 60 || wanted.any { it == '\n' || it == '\r' }) {
            addressState = NessieSaveState.Failed
            return@LaunchedEffect
        }
        addressState = NessieSaveState.Saving
        val saved = familyTry {
            session.familyWriteSetting("person.formOfAddress", if (wanted.isEmpty()) JSONObject.NULL else wanted)
        }
        if (saved) {
            (phase as? NessieLoadPhase.Loaded)?.value?.let {
                phase = NessieLoadPhase.Loaded(
                    it.copy(settings = it.settings + ("person.formOfAddress" to wanted.ifEmpty { null })))
            }
        }
        addressState = if (saved) NessieSaveState.Saved else NessieSaveState.Failed
    }

    /** The language is the account's: saved there, then the whole app is drawn in it. */
    fun speak(language: String) {
        if (mine == null || mine.language == language) return
        refusal = null
        scope.launch {
            val saved = familyTry {
                session.exchange("/api/auth/me/preferences", "PATCH", JSONObject().put("language", language))
            }
            if (saved) {
                session.emit("account")
                revision++
            } else {
                refusal = session.fam("me.loadFailed")
            }
        }
    }

    FamilyScreen(
        session, session.fam("me.title"), Modifier.testTag("family.me"), note = session.fam("me.subtitle"),
        spacing = FamSpace.pad, onRefresh = { load() },
    ) {
        if (mine == null) {
            FamilyStack { FamilyLoad(session, phase, rows = 6, retry = { revision++ }) {} }
        } else {
            val me = mine
            refusal?.let { NessiePageMargin { FamilyRefusal(it) } }
            FamilyMePicture(session, me.userId, me.name, me.chosen ?: me.given)
            FamilyStack(Modifier.padding(top = FamSpace.inner)) {
                FamSection(session.fam("me.colour.title"), Modifier.testTag("family.me.colour")) {
                    FamText(session.fam("me.colour.hint"), FamType.Note, colour = LocalFamPalette.current.inkMuted)
                    FamColourChoice(
                        me.chosen, { session.fam("me.colour.names.${it.name.lowercase()}") },
                        { write("person.colour", it.name.lowercase(), "me.colour.saveFailed") },
                    )
                }
            }
            NessieSection(title = session.fam("me.address.title")) {
                FamilyCardBlock {
                    NessieFormField(session.fam("me.address.label"), help = session.fam("me.address.hint")) {
                        NessieTextField(
                            address, { address = it }, session.fam("me.address.placeholder"),
                            hasError = addressState == NessieSaveState.Failed,
                        )
                    }
                    if (addressState == NessieSaveState.Saved) {
                        NessieText(
                            session.fam("me.address.saved"), role = NessieTextRole.Footnote,
                            color = NessieColorRole.InkMuted,
                        )
                    }
                }
                if (addressState == NessieSaveState.Failed) FamilyRefusalLine(session.fam("me.address.saveFailed"), inCard = true)
            }
            NessieSection(title = session.fam("me.language.title")) {
                FamilyCardBlock {
                    NessieSegmentedControl(
                        session.fam("me.language.title"), me.language, ::speak,
                        listOf(NessieOption("en-GB", "English"), NessieOption("cs", "Čeština")),
                    )
                }
            }
            if (!me.viewer.supervised) {
                NessieSection(Modifier.testTag("family.me.connections"), title = session.fam("me.connections.title")) {
                    FamilyAccounts(session)
                }
                FamilyCalendarSharing(session, "me.sharing", me.text("calendar.teamVisibility")) {
                    write("calendar.teamVisibility", it, "me.sharing.saveFailed")
                }
            }
            FamilyMeSetup(session, me)
            FamilyMeAccount(session, me) { leaving = true }
        }
    }
    NessieConfirm(
        isPresented = leaving,
        title = session.fam("me.account.signOut"),
        confirmTitle = session.fam("me.account.signOut"),
        cancelTitle = session.fam("parents.invite.cancel"),
        onConfirm = {
            leaving = false
            session.emit("logout")
        },
        onDismiss = { leaving = false },
        destructive = false,
    )
}

/** "Setting up": the way back into the first steps, finished or not. */
@Composable
private fun FamilyMeSetup(session: PageSession, me: FamilyMe) {
    val finished = FamilySetup.finished(me.settings["person.firstRun"] as? JSONObject ?: JSONObject(), me.viewer)
    NessieSection(title = session.fam("setup.me.title")) {
        NessieListRow(
            session.fam(if (finished) "setup.me.again" else "setup.me.finish"),
            subtitle = session.fam(if (finished) "setup.me.finished" else "setup.me.unfinished"),
            leading = NessieRowLeading.Icon(
                NessieIconName.Checklist, if (finished) NessieTone.Neutral else NessieTone.Accent),
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(FamilyPaths.SETUP) },
        )
    }
}

/** The person's families, Help and signing out. Another family is one press away. */
@Composable
private fun FamilyMeAccount(session: PageSession, me: FamilyMe, leave: () -> Unit) {
    NessieSection(Modifier.testTag("family.me.account"), title = session.fam("me.account.title")) {
        if (me.families.size > 1) {
            me.families.forEach { family ->
                val team = family.text("teamId")
                val here = team == session.route.team || family.optBoolean("active")
                NessieListRow(
                    family.text("label"),
                    leading = NessieRowLeading.Icon(NessieIconName.Home, if (here) NessieTone.Accent else NessieTone.Neutral),
                    accessory = if (here) NessieRowAccessory.Check else null, isSelected = here,
                    onClick = { if (!here) session.emit("family", team) },
                )
            }
        }
        if (me.viewer.presentation != FamilyPresentation.Young) {
            NessieListRow(
                session.fam("shell.sections.help"), leading = NessieRowLeading.Icon(NessieIconName.CircleHelp),
                accessory = NessieRowAccessory.Chevron, onClick = { session.open(FamilyPaths.HELP) },
            )
        }
        NessieListRow(
            session.fam("me.account.signOut"), leading = NessieRowLeading.Icon(NessieIconName.SignOut), onClick = leave,
        )
    }
}

/**
 * Which chapters of the family's help a person is shown, and where each one opens
 * (`admin/src/family/help/chapters.ts`).
 */
internal object FamilyHelp {
    /**
     * `id` is the heading on the website's help page and `key` the chapter's words in the app. A
     * chapter with a `section` is listed only to a person who has that section in reach, and one
     * for `grownUps` only to the grown-ups of a family.
     */
    class Chapter(val id: String, val key: String, val section: FamilyTab? = null, val grownUps: Boolean = false)

    val chapters = listOf(
        Chapter("starting", "starting", FamilyTab.Parents),
        Chapter("who-is-in-a-family", "who"),
        Chapter("what-parents-can-see", "parents"),
        Chapter("about-helpers", "helpers", FamilyTab.Helpers),
        Chapter("home", "home"),
        Chapter("chat", "chat"),
        Chapter("lists", "lists", FamilyTab.Lists),
        Chapter("calendar", "calendar", FamilyTab.Calendar),
        Chapter("notes", "notes", FamilyTab.Notes),
        Chapter("the-safe", "safe", FamilyTab.Safe),
        Chapter("keeping-children-safe", "safety", grownUps = true),
        Chapter("me", "me"),
        Chapter("plans", "plans", FamilyTab.Parents),
    )

    fun shown(viewer: FamilyViewer, menu: FamilyMenu): List<Chapter> = chapters.filter { chapter ->
        (!chapter.grownUps || !viewer.supervised) && (chapter.section?.let(menu::holds) ?: true)
    }

    /** The website serves each language at its own address. */
    fun page(chapter: Chapter, language: String): String {
        val page = if (language.lowercase().startsWith("cs")) "/cs/napoveda" else "/help"
        return "https://family.nessie.works$page#${chapter.id}"
    }
}

/**
 * `/family/help` — how Nessie Family works. Each chapter is a page of the family's website, opened
 * in the phone's browser: the app shows none of it itself. A person is listed the chapters about
 * what they can open.
 */
@Composable
internal fun FamilyHelpPage(session: PageSession) {
    val browser = LocalUriHandler.current
    val chapters = readPage(session.route.owner, 0) {
        val viewer = session.familyViewer()
        FamilyHelp.shown(viewer, FamilyMenu.of(viewer, session.familyKeepsSafe(viewer)))
    }.value.orEmpty()
    val muted = LocalFamPalette.current.inkMuted
    FamilyScreen(session, session.fam("help.title"), note = session.fam("help.subtitle")) {
        FamilyStack {
            FamRows(chapters, Modifier.testTag("family.help")) { chapter ->
                FamRow(
                    session.fam("help.chapters.${chapter.key}.title"),
                    line = session.fam("help.chapters.${chapter.key}.line"), lines = 3,
                    onClick = {
                        runCatching { browser.openUri(FamilyHelp.page(chapter, session.copy.locale.toLanguageTag())) }
                    },
                    trailing = { NessieIcon(NessieIconName.ExternalLink, size = NessieIconSize.Sm, tint = muted) },
                )
            }
            FamText(session.fam("help.opensSite"), FamType.Note, colour = muted)
        }
    }
}
