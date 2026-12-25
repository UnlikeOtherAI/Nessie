package works.nessie.chat

import android.text.Html
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

/** The web's block catalogue: what each block is for, in the order the add list shows them. */
private val newsletterBlockGroups = listOf(
    "write" to listOf("Heading", "Text", "Picture", "Button", "Logo", "Social"),
    "arrange" to listOf("Section", "Card", "Columns", "Divider", "Spacer"),
    "showcase" to listOf("Hero", "Gallery", "Video", "Feature", "Badge"),
    "people" to listOf("Quote", "Person", "Rating", "Stat"),
    "information" to listOf("Steps", "Table", "Faq", "Event", "Progress", "Menu"),
    "shop" to listOf("Product", "Products", "Price", "Pricing", "Coupon"),
)

private fun newsletterBlockKey(type: String) =
    "builder.blocks.${if (type == "Picture") "image" else type.lowercase(Locale.ROOT)}"

internal fun newsletterBlockName(session: PageSession, type: String): String =
    newsletterCopy(session, newsletterBlockKey(type) + ".name")

internal fun newsletterPlain(html: String) = Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY).toString().trimEnd()

/** The first words a block shows, so blocks of one kind can be told apart. */
private fun newsletterBlockExcerpt(props: JSONObject): String =
    (listOf(newsletterPlain(props.text("html"))) +
        listOf("eyebrow", "title", "heading", "text", "name", "label", "caption", "alt").map { props.text(it) })
        .firstOrNull(String::isNotBlank).orEmpty()

/**
 * The email's blocks in reading order, each a way to it: a long email is crossed without scrolling, and a screen
 * reader hears what is in it.
 */
@Composable
internal fun NewsletterOutline(
    session: PageSession, blocks: List<JSONObject>, selection: String?, open: (String) -> Unit,
) {
    var shown by remember { mutableStateOf(false) }
    PageButton(newsletterCopy(session, "builder.outline.title")) { shown = !shown }
    if (!shown) return
    if (blocks.isEmpty()) PageNote(newsletterCopy(session, "builder.outline.empty"))
    else NessieSection { NewsletterOutlineRows(session, blocks, 0, selection, open) }
}

@Composable
private fun NewsletterOutlineRows(
    session: PageSession, blocks: List<JSONObject>, depth: Int, selection: String?, open: (String) -> Unit,
) {
    for (block in blocks) key(NewsletterTree.id(block)) {
        val id = NewsletterTree.id(block)
        val type = block.text("type")
        val props = block.obj("props")
        NessieListRow(newsletterBlockName(session, type), Modifier.padding(start = (depth * 16).dp),
            subtitle = newsletterBlockExcerpt(props).ifEmpty { null }, isSelected = id == selection,
            onClick = { open(id) })
        for (slot in newsletterChildren(type, props)) {
            NewsletterOutlineRows(session, props.rows(slot), depth + 1, selection, open)
        }
    }
}

/** The blocks an email is made of, grouped by what they are for, each with its line of help. */
@Composable
internal fun NewsletterBlockPicker(session: PageSession, kinds: List<String>, pick: (String) -> Unit) {
    for ((group, members) in newsletterBlockGroups) {
        val shown = members.filter { it in kinds }
        if (shown.isEmpty()) continue
        NessieSection(title = newsletterCopy(session, "builder.categories.$group")) {
            for (type in shown) NessieListRow(newsletterBlockName(session, type),
                subtitle = newsletterCopy(session, newsletterBlockKey(type) + ".help"), subtitleLines = 4,
                onClick = { pick(type) })
        }
    }
}
