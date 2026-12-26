package com.example.dailyplanner.ui.theme

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.unit.dp

/**
 * A thin, rounded, theme-matched vertical scrollbar drawn over scrollable
 * content, mirroring the desktop app's `scrollbar-color: #3d3d3d` (slate-700)
 * thumb with a transparent track.
 *
 * Android's Compose has no public scrollbar styling API, so this is drawn
 * manually. Apply it directly to a `verticalScroll`/`LazyColumn` modifier.
 */

private val ScrollbarThickness = 8.dp
private val ScrollbarEdgeGap = 2.dp
private val ScrollbarMinThumbLength = 48.dp

private fun DrawScope.drawThumb(thumbOffset: Float, thumbLength: Float) {
    val thickness = ScrollbarThickness.toPx()
    val gap = ScrollbarEdgeGap.toPx()
    drawRoundRect(
        color = Slate700,
        topLeft = Offset(size.width - thickness - gap, thumbOffset),
        size = Size(thickness, thumbLength),
        cornerRadius = CornerRadius(thickness / 2f, thickness / 2f)
    )
}

/** Scrollbar for content scrolled with [ScrollState] (exact thumb size). */
fun Modifier.themedVerticalScrollbar(state: ScrollState): Modifier = composed {
    val max = state.maxValue
    val viewport = state.viewportSize
    val current = state.value

    drawWithContent {
        drawContent()
        if (max > 0 && viewport > 0) {
            val trackHeight = size.height
            val total = (max + viewport).toFloat()
            val thumbLength = (viewport.toFloat() / total * trackHeight)
                .coerceAtLeast(ScrollbarMinThumbLength.toPx())
                .coerceAtMost(trackHeight)
            val thumbOffset = current.toFloat() / max * (trackHeight - thumbLength)
            drawThumb(thumbOffset, thumbLength)
        }
    }
}

/**
 * Scrollbar for content scrolled with [LazyListState]. Lazy layouts don't
 * expose a total content size, so it's approximated from the average visible
 * item height (accurate enough for the app's mostly-uniform rows).
 */
fun Modifier.themedVerticalScrollbar(state: LazyListState): Modifier = composed {
    val info = state.layoutInfo
    val viewport = info.viewportEndOffset - info.viewportStartOffset
    val visible = info.visibleItemsInfo
    val average =
        if (visible.isNotEmpty()) visible.sumOf { it.size }.toFloat() / visible.size else 0f
    val total = info.totalItemsCount * average
    val current = state.firstVisibleItemIndex * average + state.firstVisibleItemScrollOffset
    val max = (total - viewport).coerceAtLeast(0f)

    drawWithContent {
        drawContent()
        if (max > 0f && viewport > 0 && total > 0f) {
            val trackHeight = size.height
            val thumbLength = (viewport / total * trackHeight)
                .coerceAtLeast(ScrollbarMinThumbLength.toPx())
                .coerceAtMost(trackHeight)
            val thumbOffset = (current / max).coerceIn(0f, 1f) * (trackHeight - thumbLength)
            drawThumb(thumbOffset, thumbLength)
        }
    }
}
