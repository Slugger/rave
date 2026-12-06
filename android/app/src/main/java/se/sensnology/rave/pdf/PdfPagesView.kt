package se.sensnology.rave.pdf

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.View
import android.widget.OverScroller
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * PDF pages one below the other, fitted to the width: scroll and fling, pinch or double-tap to
 * zoom. Pages are rendered by [renderer] (off the main thread) for what is on screen, sharper
 * after zooming in, and dropped again when far off screen.
 */
class PdfPagesView(context: Context) : View(context) {

    /** Renders page [index] into a [width]×[height] bitmap and hands it (or null) to [deliver] on the main thread. */
    fun interface Renderer {
        fun render(index: Int, width: Int, height: Int, stillWanted: () -> Boolean, deliver: (Bitmap?) -> Unit)
    }

    var renderer: Renderer? = null

    /** Called with the 0-based page at the middle of the screen when it changes. */
    var onPageChanged: ((Int) -> Unit)? = null

    private val density = resources.displayMetrics.density
    private val gap = 8 * density
    private val margin = 8 * density

    /** Page sizes in PDF points. */
    private var pageW = FloatArray(0)
    private var pageH = FloatArray(0)

    /** Page tops and heights at zoom 1, in view pixels. */
    private var tops = FloatArray(0)
    private var heights = FloatArray(0)
    private var totalH = 0f

    private var zoom = 1f
    private var sx = 0f
    private var sy = 0f
    private var currentPage = -1
    private var tapped = false

    private class Entry(val bitmap: Bitmap, val level: Int)
    private val cache = HashMap<Int, Entry>()
    private val pending = HashSet<Long>()
    /** Bumped when cached bitmaps no longer fit (new pages or size): late renders are dropped. */
    private var generation = 0

    @Volatile private var wantFirst = 0
    @Volatile private var wantLast = -1

    private val pagePaint = Paint().apply { color = Color.WHITE }
    private val bitmapPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    private val pageRect = RectF()
    private val scroller = OverScroller(context)

    private val scaleDetector = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
        override fun onScale(detector: ScaleGestureDetector): Boolean {
            zoomAround(detector.focusX, detector.focusY, zoom * detector.scaleFactor)
            return true
        }

        override fun onScaleEnd(detector: ScaleGestureDetector) = requestVisible()
    })

    private val gestureDetector = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent): Boolean {
            scroller.forceFinished(true)
            return true
        }

        override fun onScroll(e1: MotionEvent?, e2: MotionEvent, distanceX: Float, distanceY: Float): Boolean {
            scrollToPos(sx + distanceX, sy + distanceY)
            return true
        }

        override fun onFling(e1: MotionEvent?, e2: MotionEvent, velocityX: Float, velocityY: Float): Boolean {
            scroller.fling(
                sx.roundToInt(), sy.roundToInt(), -velocityX.roundToInt(), -velocityY.roundToInt(),
                0, maxScrollX().roundToInt(), 0, maxScrollY().roundToInt(),
            )
            postInvalidateOnAnimation()
            return true
        }

        override fun onDoubleTap(e: MotionEvent): Boolean {
            zoomAround(e.x, e.y, if (zoom < 1.9f) DOUBLE_TAP_ZOOM else 1f)
            requestVisible()
            return true
        }

        override fun onSingleTapUp(e: MotionEvent): Boolean {
            tapped = true
            return true
        }
    })

    init {
        isFocusable = true
        setBackgroundColor(0xFF525659.toInt())
    }

    /** The document's page sizes (points); resets zoom and scroll. */
    fun setPages(widths: FloatArray, heights: FloatArray) {
        clearCache()
        pageW = widths
        pageH = heights
        zoom = 1f
        sx = 0f
        sy = 0f
        currentPage = -1
        relayout()
        invalidate()
        requestVisible()
    }

    fun release() {
        renderer = null
        clearCache()
    }

    private fun clearCache() {
        generation++
        cache.values.forEach { it.bitmap.recycle() }
        cache.clear()
        pending.clear()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        val fraction = if (totalH > 0 && zoom > 0) sy / (totalH * zoom) else 0f
        relayout()
        // Sizes changed: re-render at the new width.
        clearCache()
        sx = min(sx, maxScrollX())
        scrollToPos(sx, fraction * totalH * zoom)
        requestVisible()
    }

    private fun relayout() {
        val n = pageW.size
        tops = FloatArray(n)
        heights = FloatArray(n)
        val fitW = max(1f, width - 2 * margin)
        var y = gap
        for (i in 0 until n) {
            tops[i] = y
            heights[i] = if (pageW[i] > 0) fitW * pageH[i] / pageW[i] else fitW * SQRT2
            y += heights[i] + gap
        }
        totalH = y
    }

    private fun maxScrollX() = max(0f, width * zoom - width)
    private fun maxScrollY() = max(0f, totalH * zoom - height)

    private fun scrollToPos(x: Float, y: Float) {
        sx = x.coerceIn(0f, maxScrollX())
        sy = y.coerceIn(0f, maxScrollY())
        invalidate()
        updateCurrentPage()
        requestVisible()
    }

    private fun zoomAround(fx: Float, fy: Float, target: Float) {
        val z = target.coerceIn(MIN_ZOOM, MAX_ZOOM)
        val cx = (sx + fx) / zoom
        val cy = (sy + fy) / zoom
        zoom = z
        scrollToPos(cx * z - fx, cy * z - fy)
    }

    /** First page whose bottom is below fit-unit [y]. */
    private fun pageAt(y: Float): Int {
        var lo = 0
        var hi = tops.size - 1
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (tops[mid] + heights[mid] < y) lo = mid + 1 else hi = mid
        }
        return lo
    }

    private fun visibleRange(): IntRange {
        if (tops.isEmpty() || height == 0) return IntRange.EMPTY
        val first = pageAt(sy / zoom)
        var last = first
        val bottom = (sy + height) / zoom
        while (last + 1 < tops.size && tops[last + 1] < bottom) last++
        return first..last
    }

    private fun updateCurrentPage() {
        if (tops.isEmpty() || height == 0) return
        val p = pageAt((sy + height / 2f) / zoom)
        if (p != currentPage) {
            currentPage = p
            onPageChanged?.invoke(p)
        }
    }

    /** Render level for the current zoom: 1, 2 or 3 times the fitted width. */
    private fun level(): Int = when {
        zoom < 1.5f -> 1
        zoom < 2.5f -> 2
        else -> 3
    }

    private fun requestVisible() {
        val r = renderer ?: return
        val visible = visibleRange()
        if (visible.isEmpty()) return
        val keepFirst = max(0, visible.first - KEEP_AROUND)
        val keepLast = min(tops.size - 1, visible.last + KEEP_AROUND)
        wantFirst = max(0, visible.first - 1)
        wantLast = min(tops.size - 1, visible.last + 1)

        val iterator = cache.entries.iterator()
        while (iterator.hasNext()) {
            val e = iterator.next()
            // Sharp (zoomed) bitmaps are big: only kept while on screen.
            if (e.key !in keepFirst..keepLast || (e.value.level > 1 && e.key !in visible)) {
                e.value.bitmap.recycle()
                iterator.remove()
            }
        }
        if (scaleDetector.isInProgress) return

        val wanted = level()
        for (i in wantFirst..wantLast) {
            val have = cache[i]
            // Pages just off screen are fine at level 1 until they are scrolled to.
            val lvl = if (i in visible) wanted else 1
            if (have != null && have.level >= lvl) continue
            val key = i.toLong() shl 8 or lvl.toLong()
            if (!pending.add(key)) continue
            val fitW = max(1f, width - 2 * margin)
            var w = fitW * lvl
            var h = heights[i] * lvl
            val pixels = w * h
            if (pixels > MAX_PIXELS) {
                val s = kotlin.math.sqrt(MAX_PIXELS / pixels)
                w *= s
                h *= s
            }
            val index = i
            val gen = generation
            r.render(index, max(1, w.roundToInt()), max(1, h.roundToInt()), { index in wantFirst..wantLast }) { bmp ->
                if (gen != generation) {
                    bmp?.recycle()
                    return@render
                }
                pending.remove(key)
                if (bmp == null) return@render
                val current = cache[index]
                if (renderer == null || index !in wantFirst..wantLast || (current != null && current.level >= lvl)) {
                    bmp.recycle()
                    return@render
                }
                current?.bitmap?.recycle()
                cache[index] = Entry(bmp, lvl)
                invalidate()
            }
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val visible = visibleRange()
        if (visible.isEmpty()) return
        canvas.save()
        // Shorter than the screen: centred vertically.
        val dy = if (totalH * zoom < height) (height - totalH * zoom) / 2f else 0f
        canvas.translate(-sx, -sy + dy)
        canvas.scale(zoom, zoom)
        for (i in visible) {
            pageRect.set(margin, tops[i], width - margin, tops[i] + heights[i])
            val entry = cache[i]
            if (entry != null && !entry.bitmap.isRecycled) {
                canvas.drawBitmap(entry.bitmap, null, pageRect, bitmapPaint)
            } else {
                canvas.drawRect(pageRect, pagePaint)
            }
        }
        canvas.restore()
    }

    override fun computeScroll() {
        if (scroller.computeScrollOffset()) {
            scrollToPos(scroller.currX.toFloat(), scroller.currY.toFloat())
            postInvalidateOnAnimation()
        }
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) tapped = false
        var handled = scaleDetector.onTouchEvent(event)
        if (!scaleDetector.isInProgress) handled = gestureDetector.onTouchEvent(event) || handled
        if (event.pointerCount > 1 || zoom > 1f) parent?.requestDisallowInterceptTouchEvent(true)
        if (event.actionMasked == MotionEvent.ACTION_UP && tapped) {
            tapped = false
            performClick()
        }
        return handled || super.onTouchEvent(event)
    }

    override fun performClick(): Boolean = super.performClick()

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        scroller.forceFinished(true)
    }

    companion object {
        private const val MIN_ZOOM = 1f
        private const val MAX_ZOOM = 5f
        private const val DOUBLE_TAP_ZOOM = 2.5f
        private const val KEEP_AROUND = 2
        private const val SQRT2 = 1.4142135f

        /** Largest bitmap per page (about 16 MB at ARGB_8888). */
        private const val MAX_PIXELS = 4_000_000f
    }
}
