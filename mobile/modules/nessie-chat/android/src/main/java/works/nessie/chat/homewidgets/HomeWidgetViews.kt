package works.nessie.chat

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.util.TypedValue
import android.widget.RemoteViews
import androidx.compose.ui.geometry.Size
import kotlin.math.roundToInt

/**
 * What a Home Screen is given of a widget. RemoteViews cannot draw a design, so it is one picture for each size the
 * launcher asks for, with places over it that can be tapped.
 */
internal class HomeWidgetViews(private val context: Context, private val store: HomeWidgetStore) {
    private val press = HomeWidgetPress(context)
    private val screen = context.resources.displayMetrics

    /** [record] is null for the invitation, and [options] for the picture a launcher shows before it is added. */
    fun views(record: HomeWidgetRecord?, options: Bundle?, clock: HomeWidgetClock): RemoteViews {
        val upright = side(options, AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH) to
            side(options, AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)
        val lying = side(options, AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH) to
            side(options, AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            @Suppress("DEPRECATION")
            val asked = options?.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES).orEmpty()
            val sizes = asked.map { it.width to it.height }.filter { it.first > 0 && it.second > 0 }
                .ifEmpty { listOf(upright, lying) }.distinct().take(MOST_SIZES)
            val drawn = drawn(record, sizes, clock, isLoose = options == null)
            return RemoteViews(sizes.zip(drawn).associate { (size, views) -> SizeF(size.first, size.second) to views })
        }
        val (tall, wide) = drawn(record, listOf(upright, lying), clock)
        return RemoteViews(wide, tall)
    }

    private fun side(options: Bundle?, key: String): Float =
        (options?.getInt(key) ?: 0).takeIf { it > 0 }?.toFloat() ?: UNKNOWN_SIDE

    /** One for each size in dp. All pictures of a widget share what Android lets it take. */
    private fun drawn(
        record: HomeWidgetRecord?, sizes: List<Pair<Float, Float>>, clock: HomeWidgetClock, isLoose: Boolean = false,
    ): List<RemoteViews> {
        val each = if (record == null || record.design.changesInDark) 2 else 1
        val pixels = sizes.map { (width, height) -> width * height * screen.density * screen.density * each }
        val sharpness = HomeWidgetSizes.sharpness(pixels, screen.widthPixels.toFloat() * screen.heightPixels)
        val scale = screen.density * sharpness
        val longest = sizes.maxOf { maxOf(it.first, it.second) } * scale
        val picture = record?.takeIf { it.design.background.showsPicture }
            ?.let { HomeWidgetPress.picture(store.picture(it), longest.roundToInt()) }
        val state = record?.let(::state)
        return sizes.map { (width, height) ->
            val fit = HomeWidgetSizes.fit(width, height, record?.design?.has(HomeWidgetSize.ExtraLarge) ?: false)
            val room = Size(width / fit.scale, height / fit.scale)
            val face = if (record == null || state == null) press.invitation(room)
            else face(record.design, state, clock, fit.size, room)
            fun bitmap(isDark: Boolean) = press.bitmap(
                face, maxOf(1, (width * scale).roundToInt()), maxOf(1, (height * scale).roundToInt()), isDark, picture,
                corner = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !isLoose) 0f else CORNER * scale)
            val light = bitmap(isDark = false)
            // The launcher changes between the two by itself (`layout-night`), so nothing runs when it gets dark.
            val dark = if (face.changesInDark) bitmap(isDark = true) else light
            RemoteViews(context.packageName, R.layout.home_widget).apply {
                setImageViewBitmap(R.id.home_widget_light, light)
                setImageViewBitmap(R.id.home_widget_dark, dark)
                // The launcher's frame has another shape, and the picture would be drawn out to fill it.
                if (isLoose && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    for (id in listOf(R.id.home_widget_light, R.id.home_widget_dark)) {
                        setViewLayoutWidth(id, width, TypedValue.COMPLEX_UNIT_DIP)
                        setViewLayoutHeight(id, height, TypedValue.COMPLEX_UNIT_DIP)
                    }
                }
                setContentDescription(android.R.id.background, face.scene.words)
                val target = if (record == null) SCREEN else record.design.link ?: "/"
                setOnClickPendingIntent(android.R.id.background, open(target, record?.team))
                removeAllViews(R.id.home_widget_areas)
                if (record != null) {
                    face.scene.areas.forEach { area(this, it, record.team, fit.scale * screen.density, room) }
                }
            }
        }
    }

    private class State(val content: HomeWidgetContent?, val needsApp: Boolean)

    private fun state(record: HomeWidgetRecord): State {
        if (!record.design.readsData) return State(record.design.sample, false)
        val content = store.content(record)
        val isOld = content != null && System.currentTimeMillis() - content.fetchedAt > OLD
        return State(content, isOld || !store.hasFeed(record.user, record.team))
    }

    private fun face(
        design: HomeWidgetDesign, state: State, clock: HomeWidgetClock, size: HomeWidgetSize, room: Size,
    ): HomeWidgetFace {
        val open = context.getString(R.string.home_widget_open)
        if (state.content == null) {
            val why = if (state.needsApp) open else context.getString(R.string.home_widget_waiting)
            return press.waiting(design, why, room)
        }
        val face = press.face(design, state.content, clock, size, room, ::leads)
        return if (state.needsApp) press.outdated(face, design.ink, open) else face
    }

    /** A clear view where the part is: RemoteViews place a view only by the space around it. */
    private fun area(views: RemoteViews, area: HomeWidgetArea, team: String, scale: Float, room: Size) {
        val rect = area.rect
        fun pixels(length: Float) = (maxOf(0f, length) * scale).roundToInt()
        val place = RemoteViews(context.packageName, R.layout.home_widget_area)
        place.setViewPadding(
            R.id.home_widget_area_place, pixels(rect.left), pixels(rect.top), pixels(room.width - rect.right),
            pixels(room.height - rect.bottom))
        place.setContentDescription(R.id.home_widget_area, area.words)
        place.setOnClickPendingIntent(R.id.home_widget_area, open(area.target, team))
        views.addView(R.id.home_widget_areas, place)
    }

    private fun leads(target: String) = target.startsWith("/") || target.startsWith("https://")

    /**
     * The app's own scheme, which its router reads as a page of the app in that team
     * (`mobile/src/core/links/classify.ts`). A web address from the data goes on to the browser.
     */
    private fun open(target: String, team: String?): PendingIntent {
        val isWeb = target.startsWith("https://")
        val address = if (isWeb) Uri.parse(target) else {
            val scheme = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
                .metaData?.getString("works.nessie.app-scheme")
            val path = if (!leads(target) || target == "/") "/channels" else target
            Uri.Builder().scheme(scheme).authority("home-widget").appendQueryParameter("path", path)
                .apply { if (team != null) appendQueryParameter("team", team) }.build()
        }
        val intent = Intent(Intent.ACTION_VIEW, address).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (!isWeb) intent.setPackage(context.packageName)
        return PendingIntent.getActivity(
            context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private companion object {
        const val SCREEN = "/settings/home-widgets"
        const val OLD = 24 * 60 * 60 * 1000L

        /** A place of two by two cells, for a launcher that does not say. */
        const val UNKNOWN_SIDE = 160f
        const val CORNER = 16f
        const val MOST_SIZES = 6
    }
}
