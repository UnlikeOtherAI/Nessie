package works.nessie.chat

import kotlin.math.sqrt

/** Which layout stands in a place of the Home Screen, and how far its measures are enlarged there. */
internal data class HomeWidgetFit(val size: HomeWidgetSize, val scale: Float)

internal object HomeWidgetSizes {
    /** Below this the words of a layout are too small to read, so a smaller layout is better. */
    private const val SMALLEST = 0.72f

    /** A tablet has large places. Beyond this a layout gets more room instead of larger words. */
    private const val LARGEST = 1.4f

    /** Android lets the pictures of one widget take one and a half screens. */
    private const val SCREENS = 1.3f

    /**
     * Launchers have grids of their own and every place is a little different, so the layout is the one that fills
     * [width] x [height] dp best. It is laid out in that place divided by the scale, which leaves nothing empty.
     */
    fun fit(width: Float, height: Float, hasExtraLarge: Boolean): HomeWidgetFit {
        val fits = HomeWidgetSize.entries.filter { it != HomeWidgetSize.ExtraLarge || hasExtraLarge }
            .map { HomeWidgetFit(it, minOf(width / it.width, height / it.height, LARGEST)) }
        val readable = fits.filter { it.scale >= SMALLEST }
        val best = readable.maxByOrNull { it.size.width * it.size.height * it.scale * it.scale }
            ?: fits.maxBy { it.scale }
        return best.copy(scale = maxOf(best.scale, 0.3f))
    }

    /** How sharp the pictures can be: 1 is the screen's own, less when together they would take more than allowed. */
    fun sharpness(pixels: List<Float>, screen: Float): Float {
        val all = pixels.sum()
        return if (all <= 0) 1f else minOf(1f, sqrt(SCREENS * screen / all))
    }
}
