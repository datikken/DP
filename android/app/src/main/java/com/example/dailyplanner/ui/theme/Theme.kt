package com.example.dailyplanner.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import com.example.dailyplanner.R

// ---------------------------------------------------------------------------
// Colour palette ported from the desktop app's tailwind.config.js: a pure
// white-on-black monochrome theme with a single green brand accent.
// ---------------------------------------------------------------------------

// Surface/background scale: pure black with subtle grays for borders and
// elevated/hover surfaces.
val Base900 = Color(0xFF000000) // deepest background
val Base800 = Color(0xFF0A0A0A) // main surfaces
val Base700 = Color(0xFF141414) // hover / elevated surfaces
val Base600 = Color(0xFF242424) // borders / buttons / chips
val Base500 = Color(0xFF1A1A1A) // selection

// Text shades are white, with neutral grays kept only for muted/secondary
// text so the UI keeps its hierarchy.
val Slate100 = Color(0xFFFFFFFF)
val Slate200 = Color(0xFFFFFFFF)
val Slate300 = Color(0xFFFFFFFF)
val Slate400 = Color(0xFFCFCFCF)
val Slate500 = Color(0xFF8A8A8A)
val Slate600 = Color(0xFF5C5C5C)
val Slate700 = Color(0xFF3D3D3D) // scrollbar thumb
val Slate800 = Color(0xFF262626)
val Slate900 = Color(0xFF1A1A1A)
val Slate950 = Color(0xFF0D0D0D)

// Accent colour (matches the desktop icon gradient endpoints).
val Brand = Color(0xFF82FB9C)
val BrandDark = Color(0xFF4FE88F)
val BrandLight = Color(0xFF9CF7C2)

// Content drawn on top of the light-green brand must be near-black for
// contrast, matching the desktop's `bg-brand text-black`.
val OnBrand = Color(0xFF000000)

// Semantic status colours — kept in sync with Tailwind's green/red/yellow
// defaults used by the desktop for link/note status dots.
val GreenSuccess = Color(0xFF22C55E) // green-500
val GreenLight = Color(0xFF4ADE80)   // green-400
val YellowWarning = Color(0xFFFACC15) // yellow-400
val RedError = Color(0xFFEF4444)     // red-500
val RedLight = Color(0xFFF87171)     // red-400

// ---------------------------------------------------------------------------
// JetBrains Mono, the desktop app's only typeface, bundled as a variable font.
// ---------------------------------------------------------------------------

@OptIn(ExperimentalTextApi::class)
val JetBrainsMonoFamily = FontFamily(
    Font(
        R.font.jetbrains_mono_variable,
        FontWeight.Normal,
        FontStyle.Normal,
        variationSettings = FontVariation.Settings(FontVariation.weight(400))
    ),
    Font(
        R.font.jetbrains_mono_variable,
        FontWeight.Medium,
        FontStyle.Normal,
        variationSettings = FontVariation.Settings(FontVariation.weight(500))
    ),
    Font(
        R.font.jetbrains_mono_variable,
        FontWeight.SemiBold,
        FontStyle.Normal,
        variationSettings = FontVariation.Settings(FontVariation.weight(600))
    ),
    Font(
        R.font.jetbrains_mono_variable,
        FontWeight.Bold,
        FontStyle.Normal,
        variationSettings = FontVariation.Settings(FontVariation.weight(700))
    ),
    Font(
        R.font.jetbrains_mono_italic_variable,
        FontWeight.Normal,
        FontStyle.Italic,
        variationSettings = FontVariation.Settings(FontVariation.weight(400))
    ),
    Font(
        R.font.jetbrains_mono_italic_variable,
        FontWeight.Bold,
        FontStyle.Italic,
        variationSettings = FontVariation.Settings(FontVariation.weight(700))
    ),
)

// Keep Material's default type sizes/weights, but render everything in
// JetBrains Mono.
private val AppTypography = Typography().run {
    copy(
        displayLarge = displayLarge.copy(fontFamily = JetBrainsMonoFamily),
        displayMedium = displayMedium.copy(fontFamily = JetBrainsMonoFamily),
        displaySmall = displaySmall.copy(fontFamily = JetBrainsMonoFamily),
        headlineLarge = headlineLarge.copy(fontFamily = JetBrainsMonoFamily),
        headlineMedium = headlineMedium.copy(fontFamily = JetBrainsMonoFamily),
        headlineSmall = headlineSmall.copy(fontFamily = JetBrainsMonoFamily),
        titleLarge = titleLarge.copy(fontFamily = JetBrainsMonoFamily),
        titleMedium = titleMedium.copy(fontFamily = JetBrainsMonoFamily),
        titleSmall = titleSmall.copy(fontFamily = JetBrainsMonoFamily),
        bodyLarge = bodyLarge.copy(fontFamily = JetBrainsMonoFamily),
        bodyMedium = bodyMedium.copy(fontFamily = JetBrainsMonoFamily),
        bodySmall = bodySmall.copy(fontFamily = JetBrainsMonoFamily),
        labelLarge = labelLarge.copy(fontFamily = JetBrainsMonoFamily),
        labelMedium = labelMedium.copy(fontFamily = JetBrainsMonoFamily),
        labelSmall = labelSmall.copy(fontFamily = JetBrainsMonoFamily),
    )
}

private val DailyPlannerColorScheme = darkColorScheme(
    primary = Brand,
    onPrimary = OnBrand,
    primaryContainer = BrandDark,
    onPrimaryContainer = OnBrand,
    secondary = BrandLight,
    onSecondary = OnBrand,
    background = Base900,
    onBackground = Slate200,
    surface = Base800,
    onSurface = Slate200,
    surfaceVariant = Base700,
    onSurfaceVariant = Slate400,
    surfaceContainerLowest = Base900,
    surfaceContainerLow = Base800,
    surfaceContainer = Base800,
    surfaceContainerHigh = Base700,
    surfaceContainerHighest = Base700,
    surfaceTint = Color.Transparent,
    outline = Base600,
    outlineVariant = Base600,
    error = RedError,
    onError = Color.White
)

@Composable
fun DailyPlannerTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DailyPlannerColorScheme,
        typography = AppTypography,
        content = content
    )
}
