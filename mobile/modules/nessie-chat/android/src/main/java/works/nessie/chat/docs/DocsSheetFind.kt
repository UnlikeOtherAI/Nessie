package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** One cell that holds what was searched for. */
internal data class DocsSheetMatch(val sheet: Int, val cell: NessieSheetCell)

internal enum class DocsSheetScope(val word: String) { Sheet("sheet"), Workbook("workbook"), Range("range") }

/** What a new search depends on. */
internal data class DocsSheetQuery(
    val words: String = "",
    val scope: DocsSheetScope = DocsSheetScope.Sheet,
    /** The cells that were selected when "specific range" was chosen. Stepping moves the selection, not this. */
    val range: NessieSheetRange? = null,
    val matchCase: Boolean = false,
    val wholeCell: Boolean = false,
    val isPattern: Boolean = false,
    val inFormulas: Boolean = false,
)

/** What is searched for, how, and what was found. The same search lives in ios/Docs/DocsSheetFind.swift. */
internal data class DocsSheetFind(
    val isOpen: Boolean = false,
    val isReplacing: Boolean = false,
    val query: DocsSheetQuery = DocsSheetQuery(),
    val replacement: String = "",
    val waiting: Boolean = false,
    val matches: List<DocsSheetMatch> = emptyList(),
    val isTruncated: Boolean = false,
    val place: Int? = null,
    /** Why nothing was searched: a pattern that is not finished. */
    val isInvalid: Boolean = false,
    /** What the last replacement did. */
    val result: String? = null,
) {
    /** The same matches, for the grid, which asks about every cell it draws. */
    private val marked = matches.toSet()

    fun marks(cell: NessieSheetCell, sheet: Int): Boolean =
        isOpen && marked.isNotEmpty() && DocsSheetMatch(sheet, cell) in marked

    fun asking(next: DocsSheetQuery): DocsSheetFind = if (next == query) this else copy(query = next).invalidate()

    /** The next query may be broader. No current cell belongs to it until the search returns. */
    fun invalidate(): DocsSheetFind = copy(
        matches = emptyList(), place = null, isInvalid = false, isTruncated = false, result = null,
        waiting = query.words.isNotEmpty(),
    )
}

private const val FOUND_LIMIT = "200"

/** The sheet the results on the screen depend on, or null when the whole workbook was searched. */
internal val DocsSheetSession.searchedSheet: Int?
    get() = sheet.takeUnless { find.query.scope == DocsSheetScope.Workbook }

/** Another sheet's results are not to be stepped through, or replaced, while this one is read. */
internal fun DocsSheetSession.forgetOtherSheets() {
    val open = searchedSheet ?: return
    if (find.matches.any { it.sheet != open }) find = find.copy(matches = emptyList(), place = null, result = null)
}

internal suspend fun DocsSheetSession.search() {
    if (!find.isOpen) return
    val asked = find.query
    val open = searchedSheet
    if (asked.words.isEmpty()) {
        find = find.copy(matches = emptyList(), place = null, isInvalid = false)
        return
    }
    fun flag(isOn: Boolean) = if (isOn) "true" else ""
    try {
        val found = read(
            docsQuery(
                path.base + "find", "q" to asked.words, "limit" to FOUND_LIMIT,
                "sheet" to open?.toString().orEmpty(),
                "a1" to if (asked.scope == DocsSheetScope.Range) (asked.range ?: selection).name else "",
                "matchCase" to flag(asked.matchCase), "wholeCell" to flag(asked.wholeCell),
                "regex" to flag(asked.isPattern), "inFormulas" to flag(asked.inFormulas),
            ),
        )
        if (asked != find.query || open != searchedSheet) return
        val matches = found.rows("matches").map {
            DocsSheetMatch(it.optInt("sheet"), NessieSheetCell(it.optInt("row"), it.optInt("column")))
        }
        find = find.copy(
            matches = matches, isTruncated = found.optBoolean("truncated"), place = null, isInvalid = false,
            waiting = false,
        )
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        if (asked != find.query || open != searchedSheet) return
        val isInvalid = asked.isPattern && error.refusalStatus == 400
        find = find.copy(matches = emptyList(), place = null, isInvalid = isInvalid, waiting = false)
        if (!isInvalid) refusal = page.sheets("needsConnection")
    }
}

/** Goes to the next result, or the one before; after the last comes the first. */
internal fun DocsSheetSession.step(direction: Int) {
    val count = find.matches.size
    if (count == 0) return
    val next = find.place?.let { (it + direction + count) % count } ?: if (direction > 0) 0 else count - 1
    find = find.copy(place = next)
    val match = find.matches[next]
    if (match.sheet != sheet) open(match.sheet)
    selection = NessieSheetRange(match.cell)
    presence.moved()
}

/** Replaces the result that is shown, or every one of them. */
internal fun DocsSheetSession.replace(all: Boolean) {
    if (!canWrite || isMoving || !find.isOpen || find.matches.isEmpty()) return
    val requestedSheet = sheet
    val replacement = find.replacement
    val match = find.place?.let { find.matches.getOrNull(it) }
    if (!all && match == null) {
        step(1)
        return
    }
    val asked = find.query
    val range = if (all || match == null) asked.range ?: selection else NessieSheetRange(match.cell)
    val body = JSONObject().put("clientOpId", UUID.randomUUID().toString()).put("query", asked.words)
        .put("replacement", find.replacement).put("sheet", if (all || match == null) sheet else match.sheet)
        .put("scope", asked.scope.word).put("all", all).put("matchCase", asked.matchCase)
        .put("wholeCell", asked.wholeCell).put("regex", asked.isPattern).put("inFormulas", asked.inFormulas)
        .put("selection", DocsSheetRules.json(range))
    work({ page.post(path.base + "replace", body) }) { answer ->
        if (!find.isOpen) return@work
        val sameSearch = find.query == asked && (asked.scope == DocsSheetScope.Workbook || sheet == requestedSheet)
        find = find.invalidate()
        if (sameSearch && find.replacement == replacement) {
            val result = DocsSheetReplacement(
                applied = answer.getInt("applied"),
                refused = answer.rows("refused").map { it.text("sheetName") + "!" + it.text("a1") },
                truncated = answer.optBoolean("truncated"),
            ).message { key, values -> page.sheets(key, *values.toList().toTypedArray()) }
            find = find.copy(result = result)
        }
        reader.launch { search() }
    }
}

/** Finding, and replacing, in a line above the sheet, so the results stay in sight. */
@Composable
internal fun DocsSheetFindBar(sheet: DocsSheetSession) {
    val session = sheet.page
    val find = sheet.find
    val found = find.matches.isNotEmpty()
    LaunchedEffect(find.query, sheet.searchedSheet) {
        sheet.forgetOtherSheets()
        delay(200)
        sheet.search()
    }
    Column(
        Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            NessieSearchField(
                find.query.words, { sheet.find = sheet.find.asking(sheet.find.query.copy(words = it)) },
                Modifier.weight(1f), placeholder = session.sheets("find.find"), onSubmit = { sheet.step(1) },
            )
            NessieIconButton(
                NessieIconName.ChevronUp, session.sheets("find.previous"), { sheet.step(-1) },
                size = NessieButtonSize.Compact, enabled = found,
            )
            NessieIconButton(
                NessieIconName.ChevronDown, session.sheets("find.next"), { sheet.step(1) },
                size = NessieButtonSize.Compact, enabled = found,
            )
            NessieMenu(docsSheetFindOptions(sheet), session.sheets("find.options")) {
                Box(
                    Modifier.sizeIn(minWidth = NessieSize.touchTarget, minHeight = NessieSize.touchTarget),
                    contentAlignment = Alignment.Center,
                ) { NessieIcon(NessieIconName.Sliders, size = NessieIconSize.Lg) }
            }
            NessieIconButton(
                NessieIconName.Close, session.sheets("close"), { sheet.find = DocsSheetFind() },
                size = NessieButtonSize.Compact,
            )
        }
        if (find.isReplacing && sheet.canWrite) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                NessieTextField(
                    find.replacement, { sheet.find = sheet.find.copy(replacement = it, result = null) },
                    session.sheets("find.replaceWith"), Modifier.weight(1f),
                )
                NessieButton(
                    session.sheets("find.replace"), { sheet.replace(all = false) }, size = NessieButtonSize.Compact,
                    enabled = found && !sheet.isMoving,
                )
                NessieButton(
                    session.sheets("find.replaceAll"), { sheet.replace(all = true) },
                    size = NessieButtonSize.Compact, enabled = found && !sheet.isMoving,
                )
            }
        }
        docsSheetFindStatus(session, find)?.let {
            NessieText(
                it, role = NessieTextRole.Footnote,
                color = if (find.isInvalid) NessieColorRole.DangerText else NessieColorRole.InkMuted,
            )
        }
    }
}

private fun docsSheetFindStatus(session: PageSession, find: DocsSheetFind): String? {
    if (find.isInvalid) return session.sheets("find.invalid")
    if (find.result != null) return find.result
    if (find.query.words.isEmpty() || find.waiting) return null
    if (find.matches.isEmpty()) return session.sheets("find.none")
    val total = find.matches.size.toString() + if (find.isTruncated) "+" else ""
    val place = find.place ?: return session.sheets("find.total", "total" to total)
    return session.sheets("find.place", "place" to place + 1, "total" to total)
}

private fun docsSheetFindOptions(sheet: DocsSheetSession): List<List<NessieMenuItem>> {
    val session = sheet.page
    val asked = sheet.find.query
    fun toggle(key: String, isOn: Boolean, next: DocsSheetQuery) =
        NessieMenuItem(session.sheets(key), isSelected = isOn) { sheet.find = sheet.find.asking(next) }
    val scopes = DocsSheetScope.entries.map { scope ->
        val range = sheet.selection.takeIf { scope == DocsSheetScope.Range }
        toggle("find.scope." + scope.word, asked.scope == scope, asked.copy(scope = scope, range = range))
    }
    val toggles = listOfNotNull(
        toggle("find.matchCase", asked.matchCase, asked.copy(matchCase = !asked.matchCase)),
        toggle("find.wholeCell", asked.wholeCell, asked.copy(wholeCell = !asked.wholeCell)),
        toggle("find.pattern", asked.isPattern, asked.copy(isPattern = !asked.isPattern)),
        toggle("find.formulas", asked.inFormulas, asked.copy(inFormulas = !asked.inFormulas)),
        NessieMenuItem(session.sheets("find.replace"), isSelected = sheet.find.isReplacing) {
            sheet.find = sheet.find.copy(isReplacing = !sheet.find.isReplacing)
        }.takeIf { sheet.canWrite },
    )
    return listOf(scopes, toggles)
}
