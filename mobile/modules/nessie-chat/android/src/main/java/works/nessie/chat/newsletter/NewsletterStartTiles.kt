package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.LocalNessiePalette
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieRadius
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextRole

/** One thing an email can start from. `version` changes when its email does, so its drawing is made again. */
internal class NewsletterTile(
    val source: String, val name: String, val version: String = "", val email: suspend () -> NewsletterEmail,
)

/** One of Nessie's own, made when it is drawn. */
internal fun newsletterOwnTile(session: PageSession, source: String, name: String) = NewsletterTile(source, name) {
    NewsletterEmail(NewsletterStart(source).materialize(session).getJSONObject("document"))
}

/** An email with nothing in it, in the style every new one has. */
internal fun newsletterBlankTile(session: PageSession, layout: String) =
    NewsletterTile("", newsletterCopy(session, "new.blank")) {
        val first = session.render("layoutDocument", layout, session.newsletterWords()) as JSONObject
        NewsletterEmail(first.changing("content", JSONArray()))
    }

/** A row of starting points, crossed sideways and drawn as it comes into view. */
@Composable
internal fun NewsletterStartRow(
    session: PageSession, title: String, tiles: List<NewsletterTile>, chosen: String, choose: (String) -> Unit,
) {
    if (tiles.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessieText(title, Modifier.padding(horizontal = NessieSpace.s16), role = NessieTextRole.CaptionStrong,
            color = NessieColorRole.InkMuted)
        LazyRow(
            Modifier.fillMaxWidth().selectableGroup(),
            contentPadding = PaddingValues(horizontal = NessieSpace.s16),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        ) {
            items(tiles, key = { it.source }) { tile ->
                NewsletterStartTile(session, tile, tile.source == chosen) { choose(tile.source) }
            }
        }
    }
}

/** One starting point: its drawing and its name, a radio button to a screen reader. */
@Composable
private fun NewsletterStartTile(session: PageSession, tile: NewsletterTile, isChosen: Boolean, choose: () -> Unit) {
    val palette = LocalNessiePalette.current
    val shape = RoundedCornerShape(NessieRadius.lg)
    Column(
        Modifier.clip(shape)
            .background(if (isChosen) palette.surfaceRaised else Color.Transparent)
            .border(if (isChosen) NessieSpace.s2 else NessieSize.borderWidth,
                if (isChosen) palette.accent else palette.border, shape)
            .selectable(selected = isChosen, role = Role.RadioButton, onClick = choose)
            .padding(NessieSpace.s8),
        Arrangement.spacedBy(NessieSpace.s8), Alignment.CenterHorizontally,
    ) {
        NewsletterThumbnail(session, tile.source + "|" + tile.version, tile.email)
        NessieText(tile.name, Modifier.width(newsletterThumbnailSize.width), role = NessieTextRole.Label,
            maxLines = 2, textAlign = TextAlign.Center)
    }
}

/** Names a design in the look chosen for it: any change of the look is another drawing. */
private fun NewsletterStart.look() =
    listOf(source, palette, font, pictures, brand.toString().hashCode()).joinToString("|")

/** A design in the look chosen for it, with its words beside it; `open` makes the whole row its button. */
@Composable
internal fun NewsletterDesignRow(
    session: PageSession, start: NewsletterStart, design: JSONObject, colours: String, open: (() -> Unit)? = null,
) {
    val press = if (open == null) Modifier else Modifier.clickable(role = Role.Button, onClick = open)
    Row(
        press.fillMaxWidth().semantics(mergeDescendants = true) {}
            .padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
        Arrangement.spacedBy(NessieSpace.s12),
    ) {
        NewsletterThumbnail(session, start.look()) {
            NewsletterEmail(start.materialize(session).getJSONObject("document"))
        }
        Column(Modifier.weight(1f), Arrangement.spacedBy(NessieSpace.s4)) {
            NessieText(design.text("name"), role = NessieTextRole.LabelStrong)
            NessieText(design.text("summary"), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            if (colours.isNotEmpty()) NessieText(newsletterCopy(session, "designs.colours") + ": " + colours,
                role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
        }
        if (open != null) NessieIcon(NessieIconName.ChevronRight, color = NessieColorRole.InkMuted)
    }
}
