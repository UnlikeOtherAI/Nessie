package works.nessie.progress

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.ui.graphics.toArgb
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import works.nessie.ui.NessieThemes
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/**
 * A piece of an agent's work as an ongoing notification with a progress bar (docs/standards/live-progress.md).
 * Android 16 shows it as a Live Update: a chip in the status bar and a card on top of the lock screen. Older versions
 * show the same bar in the notification shade.
 */
internal object LiveProgressNotification {
    private const val CHANNEL = "nessie-live-progress"
    private const val TAG = "nessie-live-progress:"
    private const val ID = 1

    /** What the manifest names the app's own scheme by (`mobile/plugins/with-dictation-keyboard.js`). */
    private const val SCHEME = "works.nessie.app-scheme"
    private const val MAX = 1000

    /** More parts than this are drawn as one bar. */
    private const val SEGMENTS = 12

    fun show(context: Context, message: LiveProgressMessage) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && ContextCompat.checkSelfPermission(
                context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val manager = NotificationManagerCompat.from(context)
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_DEFAULT)
                .setName(context.getString(R.string.live_progress))
                .setSound(null, null).setVibrationEnabled(false).setShowBadge(false).build())
        manager.notify(TAG + message.id, ID, build(context, message))
    }

    fun remove(context: Context, id: String) = NotificationManagerCompat.from(context).cancel(TAG + id, ID)

    /** Every notification of this app, or every one except live progress. */
    fun clear(context: Context, others: Boolean) {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.activeNotifications.filter { (it.tag?.startsWith(TAG) == true) != others }
            .forEach { manager.cancel(it.tag, it.id) }
    }

    private fun build(context: Context, message: LiveProgressMessage): Notification {
        val content = message.content
        val state = context.getString(content.state.word)
        val parts = if (content.countsTickets) R.string.live_progress_tickets else R.string.live_progress_steps
        val count = content.count?.let { "${context.getString(parts)} $it" }
        val step = columnWord(content.detailKey)?.let(context::getString) ?: content.detail
        val open = PendingIntent.getActivity(context, 0, openIntent(context, message),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val builder = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.live_progress_mark)
            .setColor(NessieThemes.light.content.accent.toArgb())
            .setWhen(content.changedAtMs).setShowWhen(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setOnlyAlertOnce(true)
            .setContentIntent(open)
        // A finished one is drawn collapsed, where Android may leave the line above the title out.
        if (message.ended) return builder.setAutoCancel(true).setTimeoutAfter(TimeUnit.HOURS.toMillis(1))
            .setSubText(message.agentName)
            .setContentTitle(content.title ?: state)
            .setContentText(listOfNotNull(state.takeIf { content.title != null }, count, step).joinToString(" · "))
            .build()
        val stop = LiveProgressStopReceiver.intent(context, message)
        builder.setOngoing(true).setRequestPromotedOngoing(true).setDeleteIntent(stop)
            .setSubText("${message.agentName} · $state")
            .setContentTitle(content.title ?: count ?: state)
            .setContentText(listOfNotNull(count.takeIf { content.title != null }, step, content.stepCount)
                .joinToString(" · ").ifEmpty { state })
            .setShortCriticalText(content.count ?: "${(content.fraction * 100).roundToInt()}%")
            .addAction(0, context.getString(R.string.live_progress_stop), stop)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) builder.setStyle(style(content))
        else builder.setProgress(MAX, (content.fraction * MAX).roundToInt(), false)
        return builder.build()
    }

    /** One segment for each part, so the person sees how many are left. */
    @RequiresApi(Build.VERSION_CODES.BAKLAVA)
    private fun style(content: LiveProgressContent): NotificationCompat.ProgressStyle {
        val parts = content.total.takeIf { it in 2..SEGMENTS } ?: 1
        val length = MAX / parts
        return NotificationCompat.ProgressStyle()
            .setProgressSegments(List(parts) { NotificationCompat.ProgressStyle.Segment(length) })
            .setProgress((content.fraction * length * parts).roundToInt())
    }

    /** A page of the app, as its router reads it (`mobile/src/core/links/classify.ts`). */
    private fun openIntent(context: Context, message: LiveProgressMessage): Intent {
        val meta = context.packageManager
            .getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
        val address = Uri.Builder().scheme(meta?.getString(SCHEME)).authority("live-progress")
            .appendQueryParameter("path", message.path).build()
        return Intent(Intent.ACTION_VIEW, address).setPackage(context.packageName)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    private val LiveProgressState.word: Int
        get() = when (this) {
            LiveProgressState.WORKING -> R.string.live_progress_state_working
            LiveProgressState.WAITING -> R.string.live_progress_state_waiting
            LiveProgressState.DONE -> R.string.live_progress_state_done
            LiveProgressState.FAILED -> R.string.live_progress_state_failed
            LiveProgressState.STOPPED -> R.string.live_progress_state_stopped
        }

    private fun columnWord(key: String?): Int? = when (key) {
        "todo" -> R.string.live_progress_column_todo
        "in_progress" -> R.string.live_progress_column_in_progress
        "review" -> R.string.live_progress_column_review
        "done" -> R.string.live_progress_column_done
        else -> null
    }
}
