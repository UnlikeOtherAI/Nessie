package works.nessie.chat

import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.Calendar

/**
 * The widgets a person described, on their Home Screen (docs/standards/home-widgets.md). It is one widget to Android:
 * which design it shows is chosen in [HomeWidgetChooser].
 */
class HomeWidgetProvider : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_LOCALE_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_TIME_CHANGED ->
                working(context) { HomeWidgetUpdates.redraw(it) }
            ACTION_PINNED -> {
                val widget = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)
                val design = intent.getStringExtra(EXTRA_DESIGN) ?: return
                if (widget != 0) HomeWidgetUpdates.choose(context, widget, design)
            }
            else -> super.onReceive(context, intent)
        }
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, widgets: IntArray) = working(context) {
        HomeWidgetUpdates.redraw(it, widgets)
        HomeWidgetUpdates.readRegularly(it)
        HomeWidgetUpdates.readSoon(it)
    }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, widget: Int, options: Bundle?) =
        working(context) { HomeWidgetUpdates.redraw(it, intArrayOf(widget)) }

    override fun onDeleted(context: Context, widgets: IntArray) = HomeWidgetPlaces(context).forget(widgets)

    override fun onRestored(context: Context, before: IntArray, after: IntArray) =
        HomeWidgetPlaces(context).renumber(before, after)

    override fun onDisabled(context: Context) = HomeWidgetUpdates.stop(context)

    private fun working(context: Context, work: (Context) -> Unit) {
        val pending = goAsync()
        val app = context.applicationContext
        HomeWidgetUpdates.scope.launch {
            try {
                work(app)
            } finally {
                pending.finish()
            }
        }
    }

    internal companion object {
        private const val ACTION_PINNED = "works.nessie.chat.HOME_WIDGET_PINNED"
        private const val EXTRA_DESIGN = "design"

        /** What the launcher calls once somebody accepted the widget. It writes the widget's number into it. */
        fun pinned(context: Context, design: String): PendingIntent {
            val intent = Intent(context, HomeWidgetProvider::class.java).setAction(ACTION_PINNED)
                .setData(Uri.fromParts("home-widget", design, null)).putExtra(EXTRA_DESIGN, design)
            val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            return PendingIntent.getBroadcast(context, 0, intent, mutable or PendingIntent.FLAG_UPDATE_CURRENT)
        }
    }
}

/** Reads new values and draws the widgets again, when Android lets it. */
class HomeWidgetJobs : JobService() {
    private val running = HashMap<Int, Job>()

    override fun onStartJob(params: JobParameters): Boolean {
        running[params.jobId] = HomeWidgetUpdates.scope.launch {
            try {
                if (params.jobId != HomeWidgetUpdates.REDRAW) HomeWidgetUpdates.read(applicationContext)
                HomeWidgetUpdates.redraw(applicationContext)
            } finally {
                jobFinished(params, false)
            }
        }
        return true
    }

    /** The next regular one makes up for it. */
    override fun onStopJob(params: JobParameters): Boolean {
        running.remove(params.jobId)?.cancel()
        return false
    }
}

internal object HomeWidgetUpdates {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private const val READ_REGULARLY = 731_001
    private const val READ_SOON = 731_002
    const val REDRAW = 731_003
    private const val PAUSE = 20 * 60 * 1000L

    private fun component(context: Context) = ComponentName(context, HomeWidgetProvider::class.java)

    /** None in Nessie Family, whose manifest does not have the widget. */
    private fun widgets(context: Context): IntArray =
        AppWidgetManager.getInstance(context)?.getAppWidgetIds(component(context)) ?: IntArray(0)

    /**
     * A widget just added shows the design worked on last, so it is never an empty box, and keeps that one. So does a
     * widget whose design is gone: deleted, or left with its person.
     */
    fun shown(context: Context, store: HomeWidgetStore, widget: Int): HomeWidgetRecord? {
        val places = HomeWidgetPlaces(context)
        places.chosen(widget)?.let(store::record)?.let { return it }
        return places.standIn(widget)?.let(store::record)
            ?: store.all().firstOrNull()?.also { places.keepStandIn(widget, it.id) }
    }

    /** Blocks. One at a time, so that an older picture never replaces a newer one. */
    @Synchronized fun redraw(context: Context, some: IntArray? = null) {
        val all = widgets(context)
        if (all.isEmpty()) return
        val manager = AppWidgetManager.getInstance(context)
        val store = HomeWidgetStore(context)
        val views = HomeWidgetViews(context, store)
        val clock = HomeWidgetClock(System.currentTimeMillis())
        clock.changesAt(midnight(clock.now))
        for (widget in some ?: all) {
            val record = shown(context, store, widget)
            manager.updateAppWidget(widget, views.views(record, manager.getAppWidgetOptions(widget), clock))
        }
        // A widget drawn alone says nothing of when the others change, so the earlier of the two times stays.
        redrawAt(context, clock, keepsEarlier = some != null)
    }

    /** Blocks. The values of what is on the Home Screen now. */
    fun read(context: Context) {
        val store = HomeWidgetStore(context)
        val reading = HomeWidgetReading(store)
        widgets(context).toList().mapNotNull { shown(context, store, it) }.distinctBy { it.id }
            .filter { it.design.readsData }.forEach(reading::read)
    }

    fun choose(context: Context, widget: Int, design: String) {
        HomeWidgetPlaces(context).choose(widget, design)
        changed(context)
    }

    /** A design, a key or a choice changed. */
    fun changed(context: Context) {
        val app = context.applicationContext
        scope.launch {
            redraw(app)
            if (widgets(app).isNotEmpty()) readSoon(app)
        }
    }

    // When Android next runs one of them

    private fun jobs(context: Context) = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as JobScheduler

    private fun job(context: Context, id: Int) = JobInfo.Builder(id, ComponentName(context, HomeWidgetJobs::class.java))

    fun readRegularly(context: Context) {
        if (jobs(context).allPendingJobs.any { it.id == READ_REGULARLY }) return
        jobs(context).schedule(job(context, READ_REGULARLY).setPeriodic(PAUSE)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build())
    }

    fun readSoon(context: Context) {
        jobs(context).schedule(job(context, READ_SOON).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build())
    }

    fun stop(context: Context) = listOf(READ_REGULARLY, READ_SOON, REDRAW).forEach(jobs(context)::cancel)

    /** The date on a widget turns over at midnight, and "10 min" becomes "5 min", whether or not values come. */
    private fun redrawAt(context: Context, clock: HomeWidgetClock, keepsEarlier: Boolean) {
        var wait = maxOf(MINUTE, clock.nextChange - clock.now)
        if (keepsEarlier) {
            val waiting = jobs(context).allPendingJobs.firstOrNull { it.id == REDRAW }?.extras?.getLong(AT) ?: 0
            if (waiting > clock.now) wait = minOf(wait, maxOf(MINUTE, waiting - clock.now))
        }
        val extras = PersistableBundle().apply { putLong(AT, clock.now + wait) }
        jobs(context).schedule(job(context, REDRAW).setMinimumLatency(wait).setOverrideDeadline(wait + MINUTE)
            .setExtras(extras).build())
    }

    private fun midnight(now: Long): Long = Calendar.getInstance().run {
        timeInMillis = now
        add(Calendar.DATE, 1)
        listOf(Calendar.HOUR_OF_DAY, Calendar.MINUTE, Calendar.SECOND, Calendar.MILLISECOND).forEach { set(it, 0) }
        timeInMillis
    }

    private const val AT = "at"
    private const val MINUTE = 60_000L
}
