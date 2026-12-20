package works.nessie.chat

import android.content.Context
import android.content.Intent

internal fun Context.openSystemChooser(intent: Intent, title: String? = null) {
    startActivity(Intent.createChooser(intent, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}

internal fun Context.sharePageText(text: String) {
    openSystemChooser(Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, text)
    })
}
