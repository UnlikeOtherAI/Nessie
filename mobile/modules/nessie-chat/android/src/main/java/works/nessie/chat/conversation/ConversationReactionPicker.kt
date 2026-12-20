package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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

private data class ReactionGlyph(val glyph: String, val name: String, val keywords: String, val variants: List<String>)
private data class ReactionGroup(val name: String, val entries: List<ReactionGlyph>)

private fun decodeReactionCatalogue(json: String): List<ReactionGroup> {
    val groups = JSONArray(json)
    return List(groups.length()) { index ->
        val group = groups.getJSONObject(index)
        val entries = group.getJSONArray("entries")
        ReactionGroup(group.getString("name"), List(entries.length()) { entryIndex ->
            val entry = entries.getJSONObject(entryIndex)
            val variants = entry.getJSONArray("variants")
            ReactionGlyph(
                entry.getString("glyph"),
                entry.getString("name"),
                entry.getString("keywords"),
                List(variants.length()) { variants.getString(it) },
            )
        })
    }.filter { it.entries.isNotEmpty() }
}

@Composable
internal fun ConversationReactionPicker(
    copy: PageCopy,
    busy: Boolean,
    onClose: () -> Unit,
    onPick: (String) -> Unit,
) {
    val assets = LocalContext.current.assets
    val catalogue by produceState<List<ReactionGroup>?>(null, assets) {
        value = withContext(Dispatchers.IO) {
            try {
                assets.open("nessie-chat/Emoji.json").bufferedReader().use { decodeReactionCatalogue(it.readText()) }
            } catch (_: IOException) {
                emptyList()
            } catch (_: JSONException) {
                emptyList()
            }
        }
    }
    var typed by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    val query = search.trim()
    val matches = remember(catalogue, query) {
        catalogue.orEmpty().mapNotNull { group ->
            if (query.isEmpty()) return@mapNotNull group
            val entries = group.entries.mapNotNull { entry ->
                when {
                    query in entry.variants -> entry.copy(glyph = query)
                    query == entry.glyph || entry.keywords.contains(query, ignoreCase = true) -> entry
                    else -> null
                }
            }
            if (entries.isEmpty()) null else group.copy(entries = entries)
        }
    }

    NessieSheet(
        copy("Emoji"), true, onClose, size = NessieSheetSize.Large, scrolls = false,
        confirm = NessieSheetAction(copy("Reaction"), enabled = typed.isNotBlank(), isLoading = busy) {
            onPick(typed.trim())
        },
    ) {
        Column(
            Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            NessieSearchField(search, { search = it }, placeholder = copy("Search emoji"))
            NessieTextField(typed, { typed = it }, copy("Emoji"))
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
                matches.forEach { group ->
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        NessieText(
                            copy(group.name), Modifier.padding(NessieSpace.s8),
                            role = NessieTextRole.Caption, isHeading = true,
                        )
                    }
                    items(group.entries) { entry ->
                        NessieButton(
                            entry.glyph, { onPick(entry.glyph) },
                            modifier = Modifier.semantics { contentDescription = entry.name },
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
