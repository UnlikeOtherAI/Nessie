package works.nessie.chat

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import org.json.JSONObject

/** The two shelves: the documents of the family's own project, and the person's own documents. */
internal enum class FamilyNotesShelf(val key: String) {
    Family("family"),
    Mine("mine"),
    ;

    val other: FamilyNotesShelf get() = if (this == Family) Mine else Family
}

internal fun PageSession.famShelf(shelf: FamilyNotesShelf, key: String): String =
    famHouse("notes.shelf.${shelf.key}.$key")

/** A null family space: the family has no chat, and so no project, yet. */
internal data class FamilyNotesSpaces(val family: String?, val mine: String) {
    fun space(shelf: FamilyNotesShelf): String? = if (shelf == FamilyNotesShelf.Family) family else mine

    fun shelf(spaceId: String): FamilyNotesShelf? = when (spaceId) {
        family -> FamilyNotesShelf.Family
        mine -> FamilyNotesShelf.Mine
        else -> null
    }
}

internal suspend fun PageSession.familyNotesSpaces(): FamilyNotesSpaces {
    val family = familyProjectId()?.let {
        post("/api/v1/knowledge/projects/${segment(it)}/documents", JSONObject()).id
    }
    val mine = post("/api/v1/knowledge/my-docs", JSONObject()).text("spaceId")
    if (mine.isEmpty()) throw PageFailure("FAMILY_NOTES_NO_SPACE")
    return FamilyNotesSpaces(family, mine)
}

/** A shelf shows live documents only, newest change first (`shelfNotes`). */
internal suspend fun PageSession.familyNotes(spaceId: String): List<DocsPage> =
    projRows("/api/v1/knowledge/spaces/${segment(spaceId)}/page-summaries")
        .mapNotNull(DocsPage::of)
        .filter { it.kind == "document" && it.status != "archived" && it.value.text("deletedAt").isEmpty() }
        .sortedWith(compareByDescending<DocsPage> { it.updatedAt }.thenBy { it.id })

/** Every word typed appears in the title or the line, in any order and any case. */
internal fun PageSession.familyNoteMatches(note: DocsPage, query: String): Boolean {
    val text = "${note.title} ${note.summary}".lowercase(copy.locale)
    return query.lowercase(copy.locale).split(Regex("\\s+")).filter(String::isNotEmpty).all { it in text }
}

/** The time today, the day this week, the date before that. */
internal fun PageSession.familyNoteChanged(note: DocsPage): String {
    val instant = runCatching { Instant.parse(note.updatedAt) }.getOrNull() ?: return ""
    val whenChanged = instant.atZone(ZoneId.systemDefault())
    val today = LocalDate.now()
    val day = whenChanged.toLocalDate()
    return when {
        !day.isBefore(today) -> {
            val time = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(copy.locale)
            famHouse("notes.changed.today", "time" to time.format(whenChanged))
        }
        !day.isBefore(today.minusDays(6)) -> {
            val name = DateTimeFormatter.ofPattern("EEEE", copy.locale)
            famHouse("notes.changed.day", "day" to name.format(whenChanged))
        }
        else -> {
            val date = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(copy.locale)
            famHouse("notes.changed.date", "date" to date.format(whenChanged))
        }
    }
}

/** The longest line a note's card shows; the page's `summary` holds the same line. */
private const val FAMILY_NOTE_LINE = 140

private val familyBlockEnd = Regex("</(p|h[1-6]|li|blockquote|pre|tr|div)>|<br\\s*/?>", RegexOption.IGNORE_CASE)

/** The entities the document writer produces. `&amp;` goes last, so it is never decoded twice. */
private val familyEntities = listOf(
    "&lt;" to "<", "&gt;" to ">", "&quot;" to "\"", "&apos;" to "'", "&#39;" to "'", "&nbsp;" to " ",
    "&amp;" to "&",
)

/** The first line of a note's text, without its markup (`noteLine`). Empty for a note with no text. */
internal fun familyNoteLine(html: String): String {
    val bare = html.replace(familyBlockEnd, "\n").replace(Regex("<[^>]*>"), "")
    val line = bare.lineSequence().map { raw ->
        familyEntities.fold(raw) { text, (entity, value) -> text.replace(entity, value) }
            .replace(Regex("[\\s\\u00A0]+"), " ").trim()
    }.firstOrNull(String::isNotEmpty) ?: return ""
    return if (line.length > FAMILY_NOTE_LINE) line.take(FAMILY_NOTE_LINE - 1).trimEnd() + "…" else line
}
