package works.nessie.chat

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import works.nessie.ui.*
import java.io.IOException

internal data class EmojiEntry(val glyph: String, val name: String, val keywords: String, val variants: List<String>) {
    fun matches(query: String) = query.isEmpty() || query == glyph || query in variants ||
        name.contains(query, ignoreCase = true) || keywords.contains(query, ignoreCase = true)

    fun display(tone: Int, query: String) = if (query in variants) query else variants.getOrNull(tone - 1) ?: glyph
}

private val skinTones = listOf("✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿")

private data class EmojiGroup(val name: String, val entries: List<EmojiEntry>)

private fun decodeEmojiCatalogue(json: String): List<EmojiGroup> {
    val groups = JSONArray(json)
    return List(groups.length()) { index ->
        val group = groups.getJSONObject(index)
        val entries = group.getJSONArray("entries")
        EmojiGroup(group.getString("name"), List(entries.length()) { entryIndex ->
            val entry = entries.getJSONObject(entryIndex)
            val variants = entry.getJSONArray("variants")
            EmojiEntry(
                entry.getString("glyph"),
                entry.getString("name"),
                entry.getString("keywords"),
                List(variants.length()) { variants.getString(it) },
            )
        })
    }.filter { it.entries.isNotEmpty() }
}

@Composable
internal fun ConversationEmojiPicker(
    copy: PageCopy,
    busy: Boolean,
    onClose: () -> Unit,
    reaction: Boolean,
    onPick: (String) -> Unit,
) {
    val assets = LocalContext.current.assets
    val catalogue by produceState<List<EmojiGroup>?>(null, assets) {
        value = withContext(Dispatchers.IO) {
            try {
                assets.open("nessie-chat/Emoji.json").bufferedReader().use { decodeEmojiCatalogue(it.readText()) }
            } catch (_: IOException) {
                emptyList()
            } catch (_: JSONException) {
                emptyList()
            }
        }
    }
    var typed by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("") }
    // The hand the reader last chose, kept on this device as the web keeps it in the browser.
    val context = LocalContext.current
    val kept = remember { context.getSharedPreferences("nessie.emoji", Context.MODE_PRIVATE) }
    var tone by remember { mutableIntStateOf(kept.getInt("skinTone", 0)) }
    val query = search.trim()
    val matches = remember(catalogue, category, query) {
        catalogue.orEmpty().mapNotNull { group ->
            if (query.isEmpty()) return@mapNotNull group.takeIf { category.isEmpty() || it.name == category }
            val entries = group.entries.filter { it.matches(query) }
            if (entries.isEmpty()) null else group.copy(entries = entries)
        }
    }

    NessieSheet(
        copy("Emoji"), true, onClose, size = NessieSheetSize.Large, scrolls = false,
        confirm = if (!reaction) null else NessieSheetAction(copy("Reaction"), enabled = typed.isNotBlank(), isLoading = busy) {
            onPick(typed.trim())
        },
    ) {
        Column(
            Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            NessieSearchField(search, { search = it }, placeholder = copy("Search emoji"))
            if (reaction) NessieTextField(typed, { typed = it }, copy("Emoji"))
        }
        when {
            catalogue == null -> NessieText(copy("Loading…"), Modifier.padding(NessieSpace.s16))
            catalogue.orEmpty().isEmpty() ->
                NessieEmptyState(copy("Something went wrong"))
            matches.isEmpty() -> NessieEmptyState(copy("conversation.noMatchingEmoji"), icon = NessieIconName.Search)
            else -> LazyVerticalGrid(
                GridCells.Adaptive(NessieSize.touchTarget + NessieSpace.s8),
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(NessieSpace.s8),
            ) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Row(Modifier.padding(NessieSpace.s8), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                        val groups = listOf(NessieOption("", copy("All"))) +
                            catalogue.orEmpty().map { NessieOption(it.name, copy(it.name)) }
                        val categoryLabel = copy("Category")
                        val toneLabel = copy("Skin tone")
                        Column(Modifier.weight(1f)) {
                            NessieFormField(categoryLabel) {
                                NessieSelect(categoryLabel, category, { category = it; search = "" }, groups)
                            }
                        }
                        Column(Modifier.weight(1f)) {
                            NessieFormField(toneLabel) {
                                NessieSelect(toneLabel, tone, { tone = it; kept.edit().putInt("skinTone", it).apply() },
                                    skinTones.mapIndexed { index, hand -> NessieOption(index, hand) })
                            }
                        }
                    }
                }
                matches.forEach { group ->
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        NessieText(
                            copy(group.name), Modifier.padding(NessieSpace.s8),
                            role = NessieTextRole.Caption, isHeading = true,
                        )
                    }
                    items(group.entries) { entry ->
                        val glyph = entry.display(tone, query)
                        val description = if (entry.glyph == glyph) entry.name else "${entry.name} $glyph"
                        NessieButton(
                            glyph, { onPick(glyph) },
                            modifier = Modifier.semantics { contentDescription = description },
                            variant = NessieButtonVariant.Plain,
                            fullWidth = true,
                            enabled = !busy,
                        )
                    }
                }
            }
        }
    }
}
