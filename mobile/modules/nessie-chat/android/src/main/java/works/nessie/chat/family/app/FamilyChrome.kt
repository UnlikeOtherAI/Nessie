package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import org.json.JSONObject
import works.nessie.family.ui.FamDisc
import works.nessie.family.ui.FamPerson
import works.nessie.family.ui.FamPersonColour
import works.nessie.family.ui.FamSidebar
import works.nessie.family.ui.FamSidebarFoot
import works.nessie.family.ui.FamTabBar
import works.nessie.family.ui.FamTabItem
import kotlin.math.ceil

/** The view the app core asks for in place of a page: the family's tab bar, or its side column. */
internal const val FAMILY_CHROME = "family-chrome"

/**
 * What the family's tab bar and side column draw. The app core decides all of it
 * (`mobile/src/core/navigation/family-chrome.ts`): which sections stand in the bar and behind More,
 * the one that is open, what is waiting in each, and the person at the column's foot. Kept in step
 * with `FamilyChrome.swift`.
 */
internal class FamilyChromeModel(model: JSONObject) {
    val tabs = model.strings("tabs").mapNotNull(FamilyTab::named)
    val more = model.strings("more").mapNotNull(FamilyTab::named)
    val chosen = FamilyTab.named(model.text("selected")) ?: FamilyTab.Home
    val reader = model.optJSONObject("reader")

    /** Where it stands: `bar` at a phone's foot, `column` down a tablet's side, `narrow` with icons alone. */
    val place = model.text("place")
    private val waiting = model.obj("waiting")

    /** A section with what waits there. What waits behind More is counted on More, where the bar can show it. */
    fun item(copy: PageCopy, tab: FamilyTab, under: String): FamTabItem<FamilyTab> {
        val count = if (tab == FamilyTab.More) more.sumOf { waiting.optInt(it.key) } else waiting.optInt(tab.key)
        val title = tab.title(copy)
        return FamTabItem(
            tab, title, tab.icon, count,
            spoken = if (count > 0) title + ", " + copy.familyCount("chat.unread", count) else null,
            tag = under + tab.key,
        )
    }
}

/**
 * The bar or the column, whichever the app asked for. A pressed section is told as `select`, the
 * bar's own height as `height`: it grows with the person's text.
 */
@Composable
internal fun FamilyChrome(copy: PageCopy, json: JSONObject, send: (id: String, value: String) -> Unit) {
    val model = FamilyChromeModel(json)
    val select: (FamilyTab) -> Unit = { send("select", it.key) }
    if (model.place != "bar") return FamilySideColumn(copy, model, select)
    val density = LocalDensity.current
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        val shown = model.tabs + listOfNotNull(FamilyTab.More.takeIf { model.more.isNotEmpty() })
        FamTabBar(
            shown.map { model.item(copy, it, "family.tabs.") },
            chosen = if (model.chosen in model.tabs) model.chosen else FamilyTab.More, onChoose = select,
            // Its own height, whatever room it was given, so the app can give it that much.
            modifier = Modifier.testTag("family.tabs").fillMaxWidth()
                .wrapContentHeight(Alignment.Bottom, unbounded = true)
                .onSizeChanged { send("height", ceil(it.height / density.density).toInt().toString()) },
        )
    }
}

/** A tablet's side column: every section at once, and the person at the foot. */
@Composable
private fun FamilySideColumn(copy: PageCopy, model: FamilyChromeModel, select: (FamilyTab) -> Unit) {
    val isNarrow = model.place == "narrow"
    FamSidebar(
        copy.text("Family", "shell.navigation.logo"), familyArt("mark"),
        (model.tabs + model.more).filter { it != FamilyTab.Myself }.map { model.item(copy, it, "family.column.") },
        chosen = model.chosen, isNarrow = isNarrow, onChoose = select, modifier = Modifier.testTag("family.column"),
    ) {
        model.reader?.let { reader ->
            val name = reader.text("name")
            FamSidebarFoot(
                name, isChosen = model.chosen == FamilyTab.Myself, isNarrow = isNarrow,
                onClick = { select(FamilyTab.Myself) }, modifier = Modifier.testTag("family.column.me"),
            ) { FamDisc(FamPerson(reader.id, name, FamPersonColour.named(reader.text("colour")) ?: FamPersonColour.Family)) }
        }
    }
}
