package works.nessie.chat

import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.runtime.Composable
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.LocalNessiePalette
import works.nessie.ui.NessieAvatarShape
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieRowLeading
import works.nessie.ui.nessieAvatarInitials
import works.nessie.ui.nessieAvatarTone
import works.nessie.ui.toneSoft
import works.nessie.ui.toneText

/** How much of the whole each of a pair takes, and the corner of a helper's square picture. */
private const val PAIR_PART = 0.64f
private const val TILE_CORNER = 0.25f

/** One of the people or helpers a group chat's picture is drawn from. */
private class FamilyPictureFace(val name: String, val image: Painter?, val shape: NessieAvatarShape)

/** A face with the colours its initials take when it has no picture. */
private class FamilyPaintedFace(val face: FamilyPictureFace, val soft: Color, val ink: Color)

/**
 * Two of a group's pictures in one, the second over the first's corner (`FamilyChatPicture.tsx`).
 * It fills its own ground, since the row's avatar draws a tint behind whatever picture it is given.
 */
private class FamilyPairPainter(
    private val back: FamilyPaintedFace, private val front: FamilyPaintedFace,
    private val ground: List<Color>,
) : Painter() {
    override val intrinsicSize: Size = Size.Unspecified

    override fun DrawScope.onDraw() {
        ground.forEach { drawRect(it) }
        val part = size.width * PAIR_PART
        face(back, Offset.Zero, part)
        val corner = Offset(size.width - part, size.height - part)
        val ring = 2.dp.toPx()
        val around = outline(front.face.shape, corner - Offset(ring, ring), part + ring * 2)
        ground.forEach { drawPath(around, it) }
        face(front, corner, part)
    }

    private fun outline(shape: NessieAvatarShape, at: Offset, side: Float): Path = Path().apply {
        val bounds = Rect(at, Size(side, side))
        if (shape == NessieAvatarShape.Circle) addOval(bounds)
        else addRoundRect(RoundRect(bounds, CornerRadius(side * TILE_CORNER)))
    }

    private fun DrawScope.face(painted: FamilyPaintedFace, at: Offset, side: Float) {
        val image = painted.face.image
        clipPath(outline(painted.face.shape, at, side)) {
            translate(at.x, at.y) {
                if (image != null) {
                    // Cropped to the square, as a single picture is.
                    val own = image.intrinsicSize.takeIf { it.isSpecified } ?: Size(side, side)
                    val scale = maxOf(side / own.width, side / own.height)
                    val drawn = Size(own.width * scale, own.height * scale)
                    translate((side - drawn.width) / 2, (side - drawn.height) / 2) {
                        with(image) { draw(drawn) }
                    }
                } else {
                    drawRect(painted.soft, size = Size(side, side))
                    val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = painted.ink.toArgb()
                        textSize = side * 0.4f
                        textAlign = Paint.Align.CENTER
                        typeface = Typeface.DEFAULT_BOLD
                    }
                    val baseline = side / 2 - (text.ascent() + text.descent()) / 2
                    drawContext.canvas.nativeCanvas.drawText(
                        nessieAvatarInitials(painted.face.name), side / 2, baseline, text)
                }
            }
        }
    }
}

@Composable
private fun familyPersonFace(person: JSONObject, pictures: TranscriptPictures) = FamilyPictureFace(
    person.text("displayName"),
    menuPicture(rememberPersonPicture(pictures, personPicturePaths(person, person.id))),
    NessieAvatarShape.Circle,
)

@Composable
private fun familyAgentFace(
    agent: JSONObject, portrait: String?, pictures: TranscriptPictures, viewer: String,
) = FamilyPictureFace(
    agent.text("name"),
    menuPicture(rememberPersonPicture(pictures, agentPicturePaths(agent, viewer))) ?: familyHelperArt(portrait),
    NessieAvatarShape.Tile,
)

/** A group shows up to two of the people, then helpers, in it; with nobody, its own initial. */
@Composable
private fun familyGroupPicture(
    chat: FamilyChat, name: String, portraits: Map<String, String>, pictures: TranscriptPictures,
    viewer: String, isSelected: Boolean,
): NessieRowLeading {
    val people = chat.people.take(2).map { familyPersonFace(it, pictures) }
    val helpers = chat.helpers.take(2 - people.size).map {
        familyAgentFace(it, portraits[it.id], pictures, viewer)
    }
    val faces = people + helpers
    val palette = LocalNessiePalette.current
    val first = faces.firstOrNull()
        ?: return NessieRowLeading.Avatar(name, shape = NessieAvatarShape.Tile)
    if (faces.size == 1) return NessieRowLeading.Avatar(first.name, first.image, shape = first.shape)
    val (back, front) = faces.map {
        val tone = nessieAvatarTone(it.name)
        FamilyPaintedFace(it, palette.toneSoft(tone), palette.toneText(tone))
    }
    val ground = listOfNotNull(palette.surface, palette.accentSoft.takeIf { isSelected })
    return NessieRowLeading.Avatar(
        name, FamilyPairPainter(back, front, ground), NessieIconName.Users, NessieAvatarShape.Tile)
}

/**
 * The family's mark, the helper's or Nessie's portrait, or the other person's photo; a group shows
 * two of those in it. Without a picture, a person shows their initials and every other kind says
 * what it is.
 */
@Composable
internal fun familyChatPicture(
    chat: FamilyChat, name: String, portraits: Map<String, String>, pictures: TranscriptPictures,
    viewer: String, isSelected: Boolean,
): NessieRowLeading {
    if (chat.kind == FamilyChatKind.Group && !chat.personalAssistant) {
        return familyGroupPicture(chat, name, portraits, pictures, viewer, isSelected)
    }
    val image = when {
        chat.kind == FamilyChatKind.Family -> familyArt("family-mark")
        chat.personalAssistant -> familyHelperArt("nessie")
        chat.kind == FamilyChatKind.Helper ->
            familyHelperArt(chat.helpers.firstOrNull()?.let { portraits[it.id] })
        else -> chat.people.firstOrNull()?.let { familyPersonFace(it, pictures).image }
    }
    val icon = when (chat.kind) {
        FamilyChatKind.Family -> NessieIconName.Home
        FamilyChatKind.Group -> NessieIconName.Users
        FamilyChatKind.Helper ->
            if (chat.personalAssistant) NessieIconName.Sparkles else NessieIconName.Bot
        FamilyChatKind.Person -> null
    }
    val shape = if (chat.kind == FamilyChatKind.Person) NessieAvatarShape.Circle else NessieAvatarShape.Tile
    return NessieRowLeading.Avatar(name, image, icon, shape)
}
