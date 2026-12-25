package works.nessie.chat

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.*

/** One file chosen for a piece of feedback. */
internal class FeedbackFile(val uri: Uri, val name: String, val mime: String)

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
        choose(FeedbackFile(uri, name, resolver.getType(uri) ?: "application/octet-stream"))
    }
    if (file != null) {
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
