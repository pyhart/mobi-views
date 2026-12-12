package com.ryanjr.app

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

// Same look as Metrolist: Material 3, purple seed, system colours when available, big rounded shapes.
// MangaToon's palette: pink-red accent, white and light grey in day mode, charcoal in night mode.
private val Seed = Color(0xFFE02A55)
private val Light = lightColorScheme(
    primary = Seed, onPrimary = Color.White, primaryContainer = Color(0xFFFFE1E7), onPrimaryContainer = Color(0xFF5C0A1D),
    secondary = Color(0xFF5E5A60), onSecondary = Color.White, secondaryContainer = Color(0xFFFFE9ED), onSecondaryContainer = Color(0xFF3E0A16),
    tertiary = Color(0xFFFF7A59), onTertiary = Color.White, tertiaryContainer = Color(0xFFFFE3DB), onTertiaryContainer = Color(0xFF4A1405),
    background = Color(0xFFF5F5F7), onBackground = Color(0xFF1B1B1F),
    surface = Color(0xFFF5F5F7), onSurface = Color(0xFF1B1B1F), surfaceVariant = Color(0xFFEDEDF0), onSurfaceVariant = Color(0xFF55555C),
    surfaceContainerLowest = Color(0xFFFFFFFF), surfaceContainerLow = Color(0xFFFFFFFF), surfaceContainer = Color(0xFFFFFFFF),
    surfaceContainerHigh = Color(0xFFF0F0F3), surfaceContainerHighest = Color(0xFFE9E9ED),
    outline = Color(0xFF8B8B93), outlineVariant = Color(0xFFDADADF), error = Color(0xFFD32F2F), onError = Color.White,
)
private val Dark = darkColorScheme(
    primary = Color(0xFFFF4D74), onPrimary = Color(0xFF3A0013), primaryContainer = Color(0xFF5A1527), onPrimaryContainer = Color(0xFFFFD9E0),
    secondary = Color(0xFFC9C5CA), onSecondary = Color(0xFF302D31), secondaryContainer = Color(0xFF3A2A2F), onSecondaryContainer = Color(0xFFFFD9E0),
    tertiary = Color(0xFFFF8A6B), onTertiary = Color(0xFF4A1405), tertiaryContainer = Color(0xFF5A2B1D), onTertiaryContainer = Color(0xFFFFDBD0),
    background = Color(0xFF1B1B1D), onBackground = Color(0xFFEDEDEF),
    surface = Color(0xFF1B1B1D), onSurface = Color(0xFFEDEDEF), surfaceVariant = Color(0xFF2E2E31), onSurfaceVariant = Color(0xFFB4B4BA),
    surfaceContainerLowest = Color(0xFF141415), surfaceContainerLow = Color(0xFF212123), surfaceContainer = Color(0xFF262628),
    surfaceContainerHigh = Color(0xFF2E2E31), surfaceContainerHighest = Color(0xFF38383C),
    outline = Color(0xFF8E8E95), outlineVariant = Color(0xFF3A3A3E), error = Color(0xFFFF8A80), onError = Color(0xFF601410),
)

val AppShapes = Shapes(
    extraSmall = RoundedCornerShape(16.dp), small = RoundedCornerShape(20.dp), medium = RoundedCornerShape(24.dp),
    large = RoundedCornerShape(28.dp), extraLarge = RoundedCornerShape(32.dp),
)

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    val dark = when (Prefs.theme) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
    // Fixed colours on purpose: the phone's own (dynamic) colours gave white text on light backgrounds on some phones
    val scheme = if (dark) Dark else Light
    MaterialTheme(colorScheme = scheme, shapes = AppShapes, content = content)
}
