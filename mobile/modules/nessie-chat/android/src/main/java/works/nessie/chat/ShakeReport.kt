package works.nessie.chat

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.PixelCopy
import kotlin.math.abs

/**
 * Shaking the device opens Feedback with a picture of the screen. The app core says whether somebody is signed
 * in and Feedback is not open already (`mobile/src/core/navigation/shake-report.ts`); only then is the picture
 * taken. It stays in memory until Feedback takes it. Everything here runs on the main thread.
 */
internal object ShakeReport : SensorEventListener {
    private class Held(val generation: String, val file: FeedbackFile, val taken: Long)

    /** Feedback opens at once. A picture it did not take by then is of no use to anybody. */
    private const val PATIENCE_MS = 10_000L
    private val main = Handler(Looper.getMainLooper())
    private val counter = ShakeCounter()
    private var sensors: SensorManager? = null
    private var shaken: () -> Unit = {}
    private var held: Held? = null

    /** Listens while the app is in front. Reading this sensor needs no permission. */
    fun listen(context: Context, shaken: () -> Unit) {
        stop()
        val manager = context.applicationContext.getSystemService(SensorManager::class.java) ?: return
        val sensor = manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
        this.shaken = shaken
        counter.reset()
        if (manager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI, main)) sensors = manager
    }

    fun stop() {
        sensors?.unregisterListener(this)
        sensors = null
        shaken = {}
    }

    override fun onSensorChanged(event: SensorEvent) {
        val (x, y, z) = event.values
        if (counter.sample(x, y, z, event.timestamp / 1_000_000)) shaken()
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit

    /**
     * A sheet or dialog is a window of its own: it stands over every page, Feedback included, may hold something
     * unsaved, and takes the focus from the app's window.
     */
    fun ready(activity: Activity): Boolean = activity.hasWindowFocus() && !SecretScreens.showing

    /** Answers false when nothing may be photographed now, or the system gave no picture. */
    fun photograph(activity: Activity, generation: String, done: (Boolean) -> Unit) {
        val screen = activity.window.decorView
        if (!ready(activity) || screen.width <= 0 || screen.height <= 0) return done(false)
        val picture = Bitmap.createBitmap(screen.width, screen.height, Bitmap.Config.ARGB_8888)
        fun finish(copied: Boolean) {
            if (copied) {
                val file = FeedbackFile("feedback-${System.currentTimeMillis()}.png", "image/png", picture = picture)
                held = Held(generation, file, SystemClock.elapsedRealtime())
            }
            done(copied)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PixelCopy.request(activity.window, picture, { finish(it == PixelCopy.SUCCESS) }, main)
        } else {
            screen.draw(Canvas(picture))
            finish(true)
        }
    }

    /** The picture for the Feedback page of this session, once. */
    fun take(generation: String): FeedbackFile? {
        val kept = held
        held = null
        return kept?.takeIf {
            it.generation == generation && SystemClock.elapsedRealtime() - it.taken < PATIENCE_MS
        }?.file
    }

    fun forget(generation: String) { if (held?.generation == generation) held = null }

    fun forgetAll() { held = null }
}

/**
 * Tells a shake from a knock or a walk: the device has to be thrown back and forth, harder than gravity pulls,
 * several times in a row. The measures are those React Native has for its own shake.
 */
internal class ShakeCounter {
    private val last = FloatArray(3)
    private var turns = 0
    private var turnedAt = 0L

    fun reset() {
        last.fill(0f)
        turns = 0
    }

    /** Acceleration in m/s² at [at] milliseconds. True when this sample completes a shake. */
    fun sample(x: Float, y: Float, z: Float, at: Long): Boolean {
        if (turns > 0 && at - turnedAt > WINDOW_MS) reset()
        val now = floatArrayOf(x, y, z - SensorManager.GRAVITY_EARTH)
        val axis = now.indices.firstOrNull { abs(now[it]) > FORCE && now[it] * last[it] <= 0 } ?: return false
        last[axis] = now[axis]
        turnedAt = at
        turns += 1
        if (turns < TURNS) return false
        reset()
        return true
    }

    private companion object {
        const val FORCE = SensorManager.GRAVITY_EARTH * 1.33f
        const val TURNS = 8
        const val WINDOW_MS = 3_000L
    }
}
