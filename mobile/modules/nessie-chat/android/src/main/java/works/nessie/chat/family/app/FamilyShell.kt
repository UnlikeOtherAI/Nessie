package works.nessie.chat

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.FamPersonColour
import works.nessie.family.ui.FamSize
import works.nessie.family.ui.LocalFamView

/** One screen of a section's stack. Its address can change in place (`?new=`), keeping the screen. */
@Stable
internal class FamilyEntry(val id: String, path: String) {
    var path by mutableStateOf(path)
}

/**
 * Where the person is: one stack of screens for each section, under a tab bar on a phone and
 * beside a side column on a tablet. Kept in step with `FamilyShellController.swift`.
 */
@Stable
internal class FamilyNavigation(
    private var menu: FamilyMenu, private var wide: Boolean, private val mayOpen: (FamilySection) -> Boolean,
) {
    private var serial = 0
    private val stacks = mutableStateMapOf<FamilyTab, List<FamilyEntry>>()

    /** The stack on screen. */
    var shown by mutableStateOf(FamilyTab.Home)
        private set

    /** The section the bar or the column marks. */
    var selection by mutableStateOf(FamilyTab.Home)
        private set

    /** Counts the person's moves, so what is waiting is read again. */
    var moves by mutableIntStateOf(0)
        private set

    init { select(FamilyTab.Home, userAsked = false) }

    /** Every screen that is kept, in a steady order, with whether it is the one on top. */
    val screens: List<Triple<FamilyEntry, Boolean, Boolean>>
        get() = stacks.entries.sortedBy { it.key.ordinal }.flatMap { (tab, stack) ->
            stack.mapIndexed { index, entry -> Triple(entry, index > 0, tab == shown && index == stack.lastIndex) }
        }

    val depth: Int get() = stacks[shown]?.size ?: 0

    /**
     * Whether the screen on top covers the tab bar. A section keeps the bar on its first screen,
     * also when a phone reaches it through More; what is opened from there covers it.
     */
    val covered: Boolean
        get() {
            val stack = stacks[shown] ?: return false
            if (stack.size <= 1) return false
            if (stack.size > 2 || shown != FamilyTab.More) return true
            val section = stack[1].path.substringBefore('?')
            return menu.more.none { it.path == section }
        }
    val top: FamilyEntry? get() = stacks[shown]?.lastOrNull()

    fun holds(entry: FamilyEntry): Boolean = stacks.values.any { stack -> stack.any { it === entry } }

    private fun entry(path: String) = FamilyEntry("family-${++serial}", path)

    fun moved() { moves++ }

    /** Between a phone's shape and a tablet's, the sections keep their stacks where both have them. */
    fun shape(menu: FamilyMenu, wide: Boolean) {
        if (menu == this.menu && wide == this.wide) return
        this.menu = menu
        this.wide = wide
        val kept = if (wide) menu.tabs + menu.more else menu.tabs + FamilyTab.More
        stacks.keys.filter { it !in kept }.forEach { stacks.remove(it) }
        if (selection !in kept || stacks[shown] == null) select(FamilyTab.Home, userAsked = false)
    }

    /** The stack a section lives in: its own, or the one behind More on a phone. */
    private fun home(tab: FamilyTab): FamilyTab =
        if (wide || tab == FamilyTab.More || tab in menu.tabs) tab else FamilyTab.More

    fun select(tab: FamilyTab, userAsked: Boolean) {
        val key = home(tab)
        var stack = stacks[key] ?: listOf(entry(key.path))
        // The tab already showing goes back to its first screen, as every tab bar does.
        if (shown == key && stacks[key] != null && (userAsked || key != tab)) stack = stack.take(1)
        if (key != tab) stack = stack + entry(tab.path)
        stacks[key] = stack
        shown = key
        selection = tab
        moved()
    }

    /**
     * Opens a family address from anywhere: a section's own address shows that section, and
     * anything else is pushed over the screen that asked.
     */
    fun open(address: String) {
        val path = FamilyAddresses.family(address) ?: return
        val section = FamilySection.at(path) ?: return
        // A screen that is not this person's lands on Home, as it does on the web.
        if (!mayOpen(section)) return select(FamilyTab.Home, userAsked = false)
        val pathname = path.substringBefore('?')
        val tab = FamilyTab.values().firstOrNull { it != FamilyTab.More && it.path == pathname }
        if (tab != null && section != FamilySection.More && (tab in menu.tabs || (wide && tab in menu.more))) {
            select(tab, userAsked = false)
            val first = stacks[shown]?.firstOrNull() ?: return
            stacks[shown] = listOf(first)
            if (path != tab.path) first.path = path
            return
        }
        val stack = stacks[shown] ?: return
        val last = stack.last()
        if (last.path.substringBefore('?') == pathname) {
            last.path = path
            return
        }
        stacks[shown] = stack + entry(path)
        moved()
    }

    /** One screen back; false when there is none to go back to. */
    fun back(): Boolean {
        val stack = stacks[shown] ?: return false
        if (stack.size > 1) {
            stacks[shown] = stack.dropLast(1)
            moved()
            return true
        }
        if (shown == FamilyTab.Home) return false
        select(FamilyTab.Home, userAsked = false)
        return true
    }

    /** The screen that asked makes way for the one it made: a new chat for its conversation. */
    fun replace(asked: FamilyEntry, address: String) {
        val path = FamilyAddresses.family(address)?.takeIf { FamilySection.at(it) != null } ?: return
        val stack = stacks[shown] ?: return
        // A section's own address shows that section; anything else takes the place of the asker.
        stacks[shown] = if (stack.size > 1 && stack.last() === asked) stack.dropLast(1) else stack
        open(path)
        moved()
    }
}

/** Measured and kept, but not on screen: a screen under the one on top. */
private fun Modifier.covered(): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    layout(placeable.width, placeable.height) {}
}

private val WIDE_FROM = 700.dp

/** Under this the column keeps its icons alone, so a week still has room beside it. */
private val NARROW_BELOW = 1000.dp
private val NARROW_COLUMN = 76.dp

/** What is waiting on Home and in Chat (`FamilyShellController.readWaiting`). */
private suspend fun PageSession.familyWaiting(viewer: FamilyViewer): Map<FamilyTab, Int> = coroutineScope {
    val alerts = async { familyOptional { projObj("/api/v1/messaging/alerts/summary") } }
    val channels = async { familyOptional { projRows("/api/v1/messaging/channels") } }
    buildMap {
        // A young child's Home carries no count: nothing there is theirs to clear.
        if (viewer.presentation != FamilyPresentation.Young) {
            alerts.await()?.let { put(FamilyTab.Home, it.optInt("unreadCount")) }
        }
        channels.await()?.let { rooms ->
            put(FamilyTab.Chat, FamilyChats.build(rooms, emptyList(), emptyList(), route.user, "").sumOf { it.unread })
        }
    }
}

/**
 * The signed-in app: every screen is a native family page drawing a family address, so a row, an
 * alert or a link opens a screen the same way wherever it stands.
 * `coloured` is told everybody's colour, by the name they are shown under, once it has been read.
 */
@Composable
internal fun FamilyShell(
    host: FamilyHost, copy: PageCopy, viewer: FamilyViewer, coloured: (Map<String, FamPersonColour>) -> Unit,
) {
    val account = host.account
    val scope = rememberCoroutineScope()
    val teams = remember(account.account) {
        account.families.map {
            JSONObject().put("id", it.text("avatarTeamId").ifEmpty { it.text("teamId") }).put("label", it.text("label"))
        }
    }
    var menu by remember { mutableStateOf(FamilyMenu.of(viewer, keepsSafe = false)) }
    var waiting by remember { mutableStateOf(emptyMap<FamilyTab, Int>()) }
    var colour by remember { mutableStateOf<FamPersonColour?>(null) }
    val own = remember(account.revision, copy, teams) {
        val route = host.route("family-shell", FamilyPaths.HOME, teams)
        PageSession(route, copy, { account.generation.isNotEmpty() }, host.requests(route)) { name, _ ->
            if (name == "renew") account.refused()
        }
    }
    LaunchedEffect(own) {
        val users = familyOptional { own.familyUsers() } ?: return@LaunchedEffect
        colour = FamilyColours.of(users)[viewer.userId]
        coloured(FamilyColours.byName(users))
    }
    // The device's push address is registered for whoever is signed in.
    val context = LocalContext.current.applicationContext
    val device = host.device
    LaunchedEffect(device) { device?.register(context, own) }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wide = maxWidth >= WIDE_FROM
        val isNarrow = maxWidth < NARROW_BELOW
        val navigation = remember(viewer) { FamilyNavigation(menu, wide, viewer::mayOpen) }
        LaunchedEffect(menu, wide) { navigation.shape(menu, wide) }
        LaunchedEffect(Unit) {
            menu = FamilyMenu.of(viewer, own.familyKeepsSafe(viewer))
        }
        // A link or a push asks for a family address.
        val link = host.link
        LaunchedEffect(link) {
            if (link != null) {
                host.link = null
                navigation.open(link)
            }
        }
        // The counts on Home and Chat, read again every half minute and whenever the person moves.
        LaunchedEffect(navigation.moves, account.revision) {
            while (true) {
                waiting = own.familyWaiting(viewer)
                delay(30_000)
            }
        }
        BackHandler(enabled = navigation.depth > 1 || navigation.shown != FamilyTab.Home) { navigation.back() }

        fun perform(entry: FamilyEntry, name: String, value: String) {
            when (name) {
                "navigate" -> navigation.open(value)
                "back" -> navigation.back()
                "replace" -> navigation.replace(entry, value)
                "renew" -> account.refused()
                "logout" -> account.signOut()
                // Something the whole app draws from changed (the language): the account is read again.
                "account" -> scope.launch { account.renew() }
                "family" -> account.choose(value)
                "changed" -> navigation.moved()
                "connector-consent" -> host.consent(entry.id, value)
            }
        }

        @Composable
        fun screens(modifier: Modifier) {
            Box(modifier) {
                navigation.screens.forEach { (entry, pushed, top) ->
                    key(entry.id) {
                        Box(if (top) Modifier.fillMaxSize() else Modifier.fillMaxSize().covered()) {
                            FamilyEntryScreen(host, copy, teams, entry, pushed, top, navigation::holds) { name, value ->
                                perform(entry, name, value)
                            }
                        }
                    }
                }
            }
        }

        val select: (FamilyTab) -> Unit = { navigation.select(it, userAsked = true) }
        if (wide) {
            Row(Modifier.fillMaxSize()) {
                // A child's column is wider, as everything written in it is larger.
                val column = if (isNarrow) NARROW_COLUMN
                else FamSize.sidebar + 100.dp * (LocalFamView.current.scale - 1f)
                FamilySideColumn(
                    own, menu, navigation.selection, waiting, account.user.text("displayName"), colour, isNarrow,
                    Modifier.width(column), select)
                screens(Modifier.weight(1f).fillMaxHeight())
            }
        } else {
            // A screen pushed over a section's first one takes the whole phone.
            val bar = !navigation.covered
            var barHeight by remember { mutableIntStateOf(0) }
            val under = with(LocalDensity.current) { (if (bar) barHeight else 0).toDp() }
            Column(Modifier.fillMaxSize()) {
                screens(Modifier.weight(1f).fillMaxWidth().consumeWindowInsets(PaddingValues(bottom = under)))
                if (bar) {
                    Box(Modifier.onSizeChanged { barHeight = it.height }) {
                        FamilyTabBar(copy, menu, navigation.selection, waiting, select)
                    }
                }
            }
        }
    }
}

/** One family address, drawn by its page with a session of its own. */
@Composable
private fun FamilyEntryScreen(
    host: FamilyHost, copy: PageCopy, teams: List<JSONObject>, entry: FamilyEntry, pushed: Boolean, top: Boolean,
    kept: (FamilyEntry) -> Boolean, action: (String, String) -> Unit,
) {
    val account = host.account
    val route = host.route(entry.id, entry.path, teams)
    // A fresh credential restarts reads without discarding what the person was writing.
    val session = remember(route, copy) {
        PageSession(route, copy, { kept(entry) && account.generation == route.generation }, host.requests(route),
            action)
    }
    val authorization = remember(session) {
        ClientsAccountAuthorization("family", FamilyAuthClient.SCHEME) { url, state ->
            PageConsent.request(session, url, state)
        }
    }
    val cache = remember(route.generation, route.address, route.owner) {
        PageCacheScope(route.generation, route.address, route.owner)
    }
    CompositionLocalProvider(
        LocalGrantRevision provides route.revision,
        LocalPagePresented provides top,
        LocalFamilyPushed provides pushed,
        LocalPageCacheScope provides cache,
        LocalClientsAccountAuthorization provides authorization,
        LocalClientMarketingOrigins provides ClientMarketingOrigins(route.adminOrigin, null),
    ) { FamilyPage(session) }
    LaunchedEffect(entry.id) {
        withFrameNanos { }
        session.emit("ready")
    }
}
