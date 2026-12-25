package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import java.text.NumberFormat
import org.json.JSONObject
import works.nessie.ui.LocalNessiePalette
import works.nessie.ui.NessieBottomBar
import works.nessie.ui.NessieEmailAction
import works.nessie.ui.NessieEmailEditor
import works.nessie.ui.NessieEmailLabels
import works.nessie.ui.NessieEmailPlace
import works.nessie.ui.NessieIconButton
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessieMoreButton
import works.nessie.ui.NessieRadius
import works.nessie.ui.NessieSheet
import works.nessie.ui.NessieSheetAction
import works.nessie.ui.NessieSheetSize
import works.nessie.ui.NessieSpace

/** What the builder shows over the email, one at a time. */
internal sealed interface NewsletterOver {
    data object Settings : NewsletterOver
    data class Add(val place: NewsletterPlace) : NewsletterOver
}

/**
 * Everything a person does to the blocks of an email. The canvas, the bar under it, the outline and a screen
 * reader's actions all come here, so each does the same thing.
 *
 * `read` gives the blocks as they are at that moment. The second value of `change` names what is being typed or
 * set, so one burst of it is one step of undo.
 */
internal class NewsletterBuilder(
    private val session: PageSession,
    val selection: String?,
    private val read: () -> List<JSONObject>,
    private val select: (String?) -> Unit,
    private val show: (NewsletterOver?) -> Unit,
    private val change: (List<JSONObject>, String?) -> Unit,
) {
    fun find(id: String): JSONObject? = NewsletterTree.find(id, read())

    fun update(id: String, props: JSONObject) {
        NewsletterTree.update(id, props, read())?.let { change(it, id) }
    }

    fun add(block: JSONObject, place: NewsletterPlace) {
        val next = NewsletterTree.insert(block, place, read()) ?: return
        change(next, null)
        select(NewsletterTree.id(block))
    }

    fun step(id: String, step: Int) {
        NewsletterTree.step(id, step, read())?.let { change(it, null) }
    }

    fun canStep(id: String, step: Int): Boolean = NewsletterTree.step(id, step, read()) != null

    fun open(id: String) {
        select(id)
        show(NewsletterOver.Settings)
    }

    fun close() = show(null)

    /** What the bar's menu holds, and with the two steps what a screen reader offers on the block itself. */
    fun menu(id: String): List<List<NessieMenuItem>> {
        val integer = NumberFormat.getIntegerInstance(session.copy.locale)
        val moves = NewsletterTree.inside(id, read()).map { inside ->
            val column = inside.column?.let { " " + integer.format(it) }.orEmpty()
            val name = newsletterBlockName(session, inside.type) + column
            val title = if (inside.isBelow) "native.moveIntoBelow" else "native.moveIntoAbove"
            NessieMenuItem(newsletterCopy(session, title, "block" to name)) { move(id, inside.place) }
        }
        val copy = NessieMenuItem(newsletterCopy(session, "builder.actions.duplicate"), NessieIconName.Copy) {
            NewsletterTree.duplicate(id, read())?.let { (next, copied) ->
                change(next, null)
                select(copied)
            }
        }
        val remove = NessieMenuItem(newsletterCopy(session, "builder.actions.remove"), NessieIconName.Trash, true) {
            NewsletterTree.remove(id, read())?.let {
                change(it, null)
                select(null)
            }
        }
        return listOf(moves, listOf(copy), listOf(remove)).filter { it.isNotEmpty() }
    }

    fun editor(): NessieEmailEditor {
        fun label(key: String) = newsletterCopy(session, key)
        return NessieEmailEditor(
            selection = selection,
            labels = NessieEmailLabels(
                add = label("builder.addBlock"), addAbove = label("native.addAbove"),
                addBelow = label("native.addBelow"), empty = label("builder.emptyCanvasNarrow"),
                name = { newsletterBlockName(session, it) },
            ),
            onSelect = select,
            onAdd = { show(NewsletterOver.Add(it.here())) },
            onMove = { id, place -> move(id, place.here()) },
            onType = { id, field, words -> find(id)?.let { update(id, it.obj("props").changing(field, words)) } },
            actions = ::actions,
            richText = { id -> NewsletterTyping(session, this, id) },
        )
    }

    private fun NessieEmailPlace.here() = NewsletterPlace(slot, index)

    private fun move(id: String, place: NewsletterPlace) {
        val next = NewsletterTree.move(id, place, read()) ?: return
        change(next, null)
        select(id)
    }

    private fun actions(id: String): List<NessieEmailAction> {
        val type = find(id)?.text("type") ?: return emptyList()
        val name = newsletterBlockName(session, type)
        val edit = NessieEmailAction(newsletterCopy(session, "builder.editBlock", "block" to name)) { open(id) }
        val steps = listOf(-1 to "builder.moveUp", 1 to "builder.moveDown").filter { canStep(id, it.first) }
            .map { (amount, title) -> NessieEmailAction(newsletterCopy(session, title)) { step(id, amount) } }
        return listOf(edit) + steps + menu(id).flatten().map { NessieEmailAction(it.title, it.onClick) }
    }
}

/**
 * A block of formatted words, typed where it is read. On paper of its own: its writer's tools and words have the
 * app's look, whatever the colour behind them.
 */
@Composable
private fun NewsletterTyping(session: PageSession, builder: NewsletterBuilder, id: String) {
    val block = builder.find(id) ?: return
    val props = block.obj("props")
    val paper = LocalNessiePalette.current.surface
    Box(Modifier.background(paper, RoundedCornerShape(NessieRadius.sm)).padding(NessieSpace.s8)) {
        NewsletterRichText(session, newsletterBlockName(session, block.text("type")), props.text("html")) {
            builder.update(id, props.changing("html", it))
        }
    }
}

/** Undo and redo, and what can be done with the chosen block: a thumb reaches it however long the email is. */
@Composable
internal fun NewsletterBuilderBar(
    session: PageSession, builder: NewsletterBuilder, enabled: Boolean,
    undo: (() -> Unit)?, redo: (() -> Unit)?,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val id = builder.selection
    val block = id?.let(builder::find)
    NessieBottomBar {
        Row(Modifier.fillMaxWidth(), Arrangement.Start, Alignment.CenterVertically) {
            NessieIconButton(NessieIconName.Undo, label("builder.undo"), { undo?.invoke() },
                enabled = enabled && undo != null)
            NessieIconButton(NessieIconName.Redo, label("builder.redo"), { redo?.invoke() },
                enabled = enabled && redo != null)
            Spacer(Modifier.weight(1f))
            if (id != null && block != null && enabled) {
                NessieIconButton(NessieIconName.ArrowUp, label("builder.moveUp"), { builder.step(id, -1) },
                    enabled = builder.canStep(id, -1))
                NessieIconButton(NessieIconName.ArrowDown, label("builder.moveDown"), { builder.step(id, 1) },
                    enabled = builder.canStep(id, 1))
                val name = newsletterBlockName(session, block.text("type"))
                NessieIconButton(NessieIconName.Pencil, newsletterCopy(session, "builder.editBlock", "block" to name),
                    { builder.open(id) })
                NessieMoreButton(builder.menu(id))
            }
        }
    }
}

/** The chosen block's settings, or the blocks that may go where a person asked to add one. */
@Composable
internal fun NewsletterBuilderSheet(
    session: PageSession, builder: NewsletterBuilder, over: NewsletterOver?, content: List<JSONObject>,
    catalogue: JSONObject, pictures: List<JSONObject>?, accent: String,
) {
    when (over) {
        null -> Unit
        is NewsletterOver.Add -> NessieSheet(
            newsletterCopy(session, "builder.addBlock"), true, builder::close, size = NessieSheetSize.Large,
        ) {
            val types = catalogue.obj("settings").keys().asSequence().toList()
            NewsletterBlockPicker(session, NewsletterTree.kinds(types, over.place.slot, content)) { type ->
                // The catalogue is read once, so the block takes a name of its own each time it is added.
                builder.add(NewsletterTree.copied(catalogue.obj("fresh").getJSONObject(type)), over.place)
                builder.close()
            }
        }
        NewsletterOver.Settings -> {
            val id = builder.selection ?: return
            val block = NewsletterTree.find(id, content) ?: return
            val type = block.text("type")
            NessieSheet(
                newsletterBlockName(session, type), true, builder::close,
                confirm = NessieSheetAction(newsletterCopy(session, "builder.done"), onClick = builder::close),
            ) {
                NewsletterProperties(session, block.obj("props"), catalogue.obj("settings").rows(type), catalogue,
                    pictures, accent) { builder.update(id, it) }
            }
        }
    }
}
