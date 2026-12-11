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
private val Seed = Color(0xFF6750A4)
private val Light = lightColorScheme(
    primary = Seed, onPrimary = Color.White, primaryContainer = Color(0xFFEADDFF), onPrimaryContainer = Color(0xFF21005D),
    secondary = Color(0xFF625B71), onSecondary = Color.White, secondaryContainer = Color(0xFFE8DEF8), onSecondaryContainer = Color(0xFF1D192B),
    tertiary = Color(0xFF7D5260), onTertiary = Color.White, tertiaryContainer = Color(0xFFFFD8E4), onTertiaryContainer = Color(0xFF31111D),
    background = Color(0xFFFEF7FF), onBackground = Color(0xFF1D1B20),
    surface = Color(0xFFFEF7FF), onSurface = Color(0xFF1D1B20), surfaceVariant = Color(0xFFE7E0EC), onSurfaceVariant = Color(0xFF49454F),
    surfaceContainerLowest = Color(0xFFFFFFFF), surfaceContainerLow = Color(0xFFF7F2FA), surfaceContainer = Color(0xFFF3EDF7),
    surfaceContainerHigh = Color(0xFFECE6F0), surfaceContainerHighest = Color(0xFFE6E0E9),
    outline = Color(0xFF79747E), outlineVariant = Color(0xFFCAC4D0), error = Color(0xFFB3261E), onError = Color.White,
)
// Dark like Metrolist's black theme: near-black background, flat dark grey cards, one soft lavender accent.
private val Dark = darkColorScheme(
    primary = Color(0xFFD0BCFF), onPrimary = Color(0xFF381E72), primaryContainer = Color(0xFF3B2A63), onPrimaryContainer = Color(0xFFEADDFF),
    secondary = Color(0xFFCCC2DC), onSecondary = Color(0xFF332D41), secondaryContainer = Color(0xFF2E2A3A), onSecondaryContainer = Color(0xFFE8DEF8),
    tertiary = Color(0xFFEFB8C8), onTertiary = Color(0xFF492532), tertiaryContainer = Color(0xFF4A2D39), onTertiaryContainer = Color(0xFFFFD8E4),
    background = Color(0xFF08080A), onBackground = Color(0xFFE9E5EE),
    surface = Color(0xFF08080A), onSurface = Color(0xFFE9E5EE), surfaceVariant = Color(0xFF2A2A2F), onSurfaceVariant = Color(0xFFB9B5C0),
    surfaceContainerLowest = Color(0xFF000000), surfaceContainerLow = Color(0xFF0F0F12), surfaceContainer = Color(0xFF141417),
    surfaceContainerHigh = Color(0xFF1C1C20), surfaceContainerHighest = Color(0xFF26262B),
    outline = Color(0xFF8A8791), outlineVariant = Color(0xFF2E2E33), error = Color(0xFFF2B8B5), onError = Color(0xFF601410),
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
