package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import org.json.JSONObject
import works.nessie.ui.*

/** Describes live directory artwork only. The launch cache never stores portrait URLs or bytes. */
internal data class DirectoryPortrait(
    val paths: List<String>,
    val glyph: String = "",
    val remote: String = "",
)

internal fun directoryPerson(user: JSONObject?, id: String) =
    DirectoryPortrait(personPicturePaths(user, id), remote = user?.text("avatarUrl").orEmpty())

internal fun directoryAgent(agent: JSONObject, viewer: String): DirectoryPortrait? {
    val paths = agentPicturePaths(agent, viewer)
    val role = agent.text("role")
    val emoji = agent.text("avatarEmoji").trim()
    if (agent.id.isEmpty() && paths.isEmpty() && role.isEmpty() && emoji.isEmpty()) return null
    val glyph = emoji.ifEmpty {
        when {
            role.contains("research", ignoreCase = true) -> "🔍"
            role.contains("write", ignoreCase = true) -> "📝"
            else -> "⚡"
        }
    }
    return DirectoryPortrait(paths, glyph)
}

internal fun directoryProject(project: JSONObject): DirectoryPortrait? {
    val paths = attachmentPicturePaths(project)
    val glyph = project.text("avatarEmoji").trim()
    return if (paths.isEmpty() && glyph.isEmpty()) null else DirectoryPortrait(paths, glyph)
}

// NessieAvatar derives initials from words. Supply a whole emoji sequence as its image.
private fun glyphImage(glyph: String): BitmapPainter {
    val side = 128
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 80f; textAlign = Paint.Align.CENTER }
    val text = glyph.take(64)
    val width = paint.measureText(text)
    if (width > side) paint.textSize *= side / width
    val bitmap = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
    Canvas(bitmap).drawText(text, side / 2f, (side - paint.descent() - paint.ascent()) / 2f, paint)
    return BitmapPainter(bitmap.asImageBitmap())
}

@Composable
internal fun directoryLeading(row: DirectoryRow, pictures: TranscriptPictures): NessieRowLeading {
    val portrait = row.portrait
    val person = row.icon == NessieIconName.Person
    val agent = row.icon == NessieIconName.Bot
    if (!person && !agent && portrait == null) return NessieRowLeading.Icon(row.icon)
    val presence = NessiePresence.entries.find { it.name.equals(row.presence, true) }
    val picture = portrait?.let {
        val data = rememberPersonPicture(pictures, it.paths)
        menuPicture(data.ifBlank { it.remote }, account = person)
            ?: it.glyph.takeIf(String::isNotEmpty)?.let { glyph -> remember(glyph) { glyphImage(glyph) } }
    }
    return NessieRowLeading.Avatar(row.title, image = picture, icon = row.icon, presence = presence,
        shape = if (person) NessieAvatarShape.Circle else NessieAvatarShape.Tile)
}
