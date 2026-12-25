package works.nessie.chat

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.*
import java.text.DateFormat
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

internal const val STORE_LISTINGS_API = "/api/v1/agents/agent-store/listings"
internal const val AGENT_TEMPLATES_API = "/api/v1/agents/agent-templates"

/** A counted word, `key_one`, `key_few` (Czech) or `key_other`, with `{{count}}` filled in. */
internal fun AdminSession.adminPlural(key: String, count: Int, vararg values: Pair<String, Any?>): String {
    val all = arrayOf(*values, "count" to count)
    val language = page.copy.locale.language
    val form = when {
        count == 1 || (language == "fr" && count == 0) -> "one"
        language == "cs" && count in 2..4 -> "few"
        else -> "other"
    }
    val wanted = key + "_" + form
    val text = adminText(wanted, *all)
    return if (text == wanted) adminText(key + "_other", *all) else text
}

/** The store's own words for a refusal it names, otherwise the screen's sentence. */
internal fun AdminSession.storeRefusal(error: Throwable, fallback: String): String {
    if (error is CancellationException) throw error
    val code = (error as? PageFailure)?.detail?.text("code").orEmpty()
    if (code.isEmpty()) return fallback
    val text = adminText("agentStore.errors." + code)
    return if (text == "agentStore.errors." + code) fallback else text
}

/** What the server said about a refused write, otherwise the screen's sentence. */
internal fun storeSaid(error: Throwable, fallback: String): String {
    if (error is CancellationException) throw error
    return (error as? PageFailure)?.detail?.text("message").orEmpty().ifEmpty { fallback }
}

internal fun AdminSession.storeDate(raw: String): String {
    val date = parseTime(raw) ?: return ""
    return DateFormat.getDateInstance(DateFormat.MEDIUM, page.copy.locale).format(date)
}

internal fun storeRelative(raw: String): String {
    val date = parseTime(raw) ?: return ""
    val now = System.currentTimeMillis()
    return DateUtils.getRelativeTimeSpanString(
        minOf(date.time, now), now, DateUtils.MINUTE_IN_MILLIS, DateUtils.FORMAT_ABBREV_RELATIVE,
    ).toString()
}

internal fun storeJoined(parts: List<String>, separator: String = " · "): String =
    parts.filter { it.isNotEmpty() }.joinToString(separator)

/** A list endpoint answers its `data` as an array. */
internal suspend fun AdminSession.storeRows(path: String): List<JSONObject> = envelope(path).rows("data")

/**
 * Reads one answer for a screen: a spinner until it lands, the screen's error with a retry otherwise.
 * A changed [key] reads again and keeps the last answer on screen until the new one arrives.
 */
@Composable
internal fun StoreLoad(
    key: Any,
    load: suspend () -> JSONObject,
    failure: (Throwable) -> String,
    content: @Composable (JSONObject) -> Unit,
) {
    var value by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(key, attempt, LocalGrantRevision.current) {
        try {
            value = load()
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (refused: Exception) {
            error = failure(refused)
        }
    }
    val answer = value
    val problem = error
    when {
        answer != null -> {
            if (problem != null) StoreBlock { NessieNotice(problem, tone = NessieTone.Danger) }
            content(answer)
        }
        problem != null -> NessieErrorState(problem, onRetry = { attempt++ })
        else -> NessieSpinner()
    }
}

/** A list row led by an agent's portrait, read from this server with the signed-in session. */
@Composable
internal fun StorePortraitRow(
    name: String,
    picture: String,
    subtitle: String? = null,
    meta: String? = null,
    accessory: NessieRowAccessory? = null,
    onClick: (() -> Unit)? = null,
) {
    val paths = listOfNotNull(picture.takeIf { it.startsWith("/") })
    val value = rememberPersonPicture(LocalTranscriptPictures.current, paths)
    NessieListRow(
        name, subtitle = subtitle, meta = meta,
        leading = NessieRowLeading.Avatar(name, image = menuPicture(value), shape = NessieAvatarShape.Tile),
        accessory = accessory, subtitleLines = 8, onClick = onClick,
    )
}

/** The page's margin around a group of controls that do not sit in a section. */
@Composable
internal fun StoreBlock(content: @Composable ColumnScope.() -> Unit) {
    NessiePageMargin {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8), content = content)
    }
}

/** Lines of explanation under a heading. */
@Composable
internal fun StoreNote(text: String) {
    StoreBlock { NessieNotice(text, tone = NessieTone.Neutral) }
}

/** The Agents home tabs, so a person can move between agents, site agents and the store. */
@Composable
internal fun StoreHomeTabs(session: AdminSession, selected: String) {
    val tabs = buildList {
        add(NessieTab("/admin/agents", session.adminText("shell.adminNav.adminNavigation.items.agents")))
        if (session.viewer.isOwnerOrAdmin) {
            add(NessieTab("/admin/site-agents", session.adminText("shell.adminNav.adminNavigation.items.siteAgents")))
        }
        add(NessieTab("/admin/agent-store", session.adminText("shell.adminNav.adminNavigation.items.agentStore")))
    }
    NessieTabStrip(selected, { if (it != selected) session.open(it) }, tabs)
}
