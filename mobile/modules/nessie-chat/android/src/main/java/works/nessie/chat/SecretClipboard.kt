package works.nessie.chat

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.view.ViewTreeObserver
import java.util.UUID

/**
 * Every copy of a secret. The clip is marked sensitive and goes when its time runs out, as `UIPasteboard`'s own
 * expiry does on iOS. Android has no such expiry: the timer dies with the process, and an app behind cannot see
 * what the clipboard holds. So the end is written down too, without the value, and settled on the next return.
 */
internal object SecretClipboard {
    /** For a value a person carries to another app at their own pace, such as a webhook's address. */
    const val CARRY_SECONDS = 1_800

    /** Up to here the clip is almost surely still ours, so it is cleared unseen when the app is behind. */
    private const val UNSEEN_SECONDS = 120
    private const val TOKEN = "token"
    private const val FROM = "from"
    private const val UNTIL = "until"
    private const val UNSEEN = "unseen"
    private val timer = Handler(Looper.getMainLooper())

    private fun store(context: Context) = context.getSharedPreferences("nessie.secret-clip", Context.MODE_PRIVATE)

    fun copy(context: Context, value: String, seconds: Int): Boolean {
        val app = context.applicationContext
        val manager = app.getSystemService(ClipboardManager::class.java) ?: return false
        val token = "nessie.secret.${UUID.randomUUID()}"
        val clip = ClipData.newPlainText(token, value)
        clip.description.extras = PersistableBundle().apply {
            putBoolean("android.content.extra.IS_SENSITIVE", true)
        }
        val now = System.currentTimeMillis()
        // Written first: a process that ends between the two leaves a note about nothing, never a forgotten secret.
        store(app).edit().putString(TOKEN, token).putLong(FROM, now).putLong(UNTIL, now + seconds * 1000L)
            .putBoolean(UNSEEN, seconds <= UNSEEN_SECONDS).commit()
        manager.setPrimaryClip(clip)
        timer.postDelayed({ settle(app) }, seconds * 1000L + 50L)
        return true
    }

    /** The app is in front again. Its window has to have the focus before Android tells what the clipboard holds. */
    fun returned(activity: Activity) {
        val view = activity.window?.decorView ?: return
        if (view.hasWindowFocus()) return settle(activity.applicationContext)
        view.viewTreeObserver.addOnWindowFocusChangeListener(
            object : ViewTreeObserver.OnWindowFocusChangeListener {
                override fun onWindowFocusChanged(hasFocus: Boolean) {
                    if (!hasFocus) return
                    view.viewTreeObserver.removeOnWindowFocusChangeListener(this)
                    settle(activity.applicationContext)
                }
            },
        )
    }

    private fun settle(app: Context) {
        val saved = store(app)
        val token = saved.getString(TOKEN, null) ?: return
        // A clock set back does not lengthen it.
        if (System.currentTimeMillis() in saved.getLong(FROM, 0L) until saved.getLong(UNTIL, 0L)) return
        val manager = app.getSystemService(ClipboardManager::class.java) ?: return
        val held = manager.primaryClipDescription
        if (held == null && !saved.getBoolean(UNSEEN, false)) return
        if (held == null || held.label == token) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) manager.clearPrimaryClip()
            else manager.setPrimaryClip(ClipData.newPlainText("", ""))
        }
        saved.edit().clear().apply()
    }
}
