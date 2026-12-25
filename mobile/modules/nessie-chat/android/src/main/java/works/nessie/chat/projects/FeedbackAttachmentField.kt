package works.nessie.chat

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.*

/** One file for a piece of feedback: chosen from the device, or the [picture] a shake took of the screen. */
internal class FeedbackFile(
    val name: String, val mime: String, private val uri: Uri? = null, val picture: Bitmap? = null,
) {
    suspend fun upload(context: Context, session: PageSession): JSONObject =
        picture?.asPngUpload(context) { session.upload(it, name, mime) }
            ?: session.upload(requireNotNull(uri).toString(), name, mime)
}

@Composable
internal fun FeedbackAttachmentField(
    session: PageSession,
    file: FeedbackFile?,
    disabled: Boolean,
    choose: (FeedbackFile?) -> Unit,
) {
    val context = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        val resolver = context.contentResolver
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst() && !it.isNull(0)) it.getString(0) else null
        } ?: uri.lastPathSegment.orEmpty()
        choose(FeedbackFile(name, resolver.getType(uri) ?: "application/octet-stream", uri))
    }
    if (file != null) {
        file.picture?.let { picture ->
            val drawn = remember(picture) { picture.asImageBitmap() }
            Image(
                drawn, session.proj("feedback.compose.attachmentPreview"), Modifier.size(56.dp).clipToBounds(),
                contentScale = ContentScale.Crop,
            )
        }
        NessieListRow("📎 ${file.name}")
        NessieLink(
            session.proj("feedback.compose.remove"), { if (!disabled) choose(null) }, destructive = true,
        )
    }
    NessieButton(
        session.proj(if (file == null) "feedback.compose.attachFile" else "feedback.compose.changeAttachment"),
        { picker.launch(arrayOf("*/*")) },
        size = NessieButtonSize.Compact, enabled = !disabled,
    )
}
