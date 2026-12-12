package com.ryanjr.app

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private fun ago(t: Long): String {
    if (t <= 0) return ""
    val s = System.currentTimeMillis() / 1000 - t
    return when {
        s < 90 -> "now"
        s < 3600 -> "${s / 60} m ago"
        s < 86400 -> "${s / 3600} h ago"
        s < 86400 * 7 -> "${s / 86400} d ago"
        else -> SimpleDateFormat("d MMM yyyy", Locale.getDefault()).format(Date(t * 1000))
    }
}

/** One post: who, when, text, up to three pictures, comment and like counts. */
@Composable
fun PostCard(p: JSONObject, openProfile: (String, String) -> Unit) {
    val u = p.optJSONObject("user")
    val uid = u?.optString("id").orEmpty()
    val name = u?.optString("name").orEmpty()
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(14.dp)) {
        Row(Modifier.clickable { if (uid.isNotBlank()) openProfile(uid, name) }, verticalAlignment = Alignment.CenterVertically) {
            Avatar(u?.optString("image"), name.ifBlank { "?" }, 38.dp)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(name.ifBlank { "User" }, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(ago(p.optLong("at")), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        val text = p.optString("text")
        if (text.isNotBlank()) { Spacer(Modifier.height(10.dp)); Text(text, style = MaterialTheme.typography.bodyMedium, maxLines = 8, overflow = TextOverflow.Ellipsis) }
        val imgs = p.optJSONArray("images")
        if (imgs != null && imgs.length() > 0) {
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (k in 0 until minOf(3, imgs.length())) AsyncImage(imgs.optString(k), null, Modifier.weight(1f).aspectRatio(1f).clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Crop)
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(18.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Rounded.ChatBubbleOutline, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant); Spacer(Modifier.width(4.dp)); Text(fmt(p.optLong("comments")), style = MaterialTheme.typography.labelMedium) }
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(if (p.optBoolean("liked")) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder, null, Modifier.size(18.dp), tint = if (p.optBoolean("liked")) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant); Spacer(Modifier.width(4.dp)); Text(fmt(p.optLong("likes")), style = MaterialTheme.typography.labelMedium) }
        }
    }
}

/** Moments: the posts of the people the main account follows. A page of its own, also a tab. */
@Composable
fun FeedScreen(openProfile: (String, String) -> Unit, search: () -> Unit, write: () -> Unit) {
    var items by remember { mutableStateOf(listOf<JSONObject>()) }
    var loaded by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(Unit) {
        try { items = Api.get("/api/people/posts").arr("items") } catch (e: ApiError) { err = e.message ?: "" }
        loaded = true
    }
    Screen("Moments", actions = { IconButton(write) { Icon(Icons.Rounded.Add, "New post") }; IconButton(search) { Icon(Icons.Rounded.Search, "Search") } }) {
        item { ErrorLine(err) }
        if (items.isEmpty()) item { Text(if (loaded) "No posts yet" else "Loading", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp)) }
        items(items.size) { k -> PostCard(items[k], openProfile); Spacer(Modifier.height(8.dp)) }
    }
}

/** Search: the hot words as chips, then the matching books. */
@Composable
fun SearchScreen(back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var word by remember { mutableStateOf("") }
    var hot by remember { mutableStateOf(listOf<String>()) }
    var res by remember { mutableStateOf(listOf<JSONObject>()) }
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { try { val a = Api.get("/api/people/find/hot").optJSONArray("words"); if (a != null) hot = (0 until a.length()).map { a.optString(it) } } catch (_: ApiError) {} }
    fun go(w: String) {
        if (w.isBlank()) return
        word = w; busy = true
        scope.launch { try { res = Api.get("/api/people/find?word=" + Api.enc(w)).arr("items") } catch (_: ApiError) { res = emptyList() }; busy = false; done = true }
    }
    Screen("Search", back) {
        item {
            OutlinedTextField(word, { word = it }, Modifier.fillMaxWidth(), singleLine = true, shape = RoundedCornerShape(28.dp),
                leadingIcon = { Icon(Icons.Rounded.Search, null) },
                trailingIcon = { if (word.isNotEmpty()) IconButton({ word = ""; res = emptyList(); done = false }) { Icon(Icons.Rounded.Close, "Clear") } },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { go(word) }))
            Spacer(Modifier.height(10.dp))
        }
        if (!done && hot.isNotEmpty()) {
            item { SectionTitle("Popular searches") }
            item { LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { items(hot.size) { k -> AssistChip({ go(hot[k]) }, { Text(hot[k], maxLines = 1) }) } } }
        }
        if (busy) item { Text("Searching", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp)) }
        else if (done && res.isEmpty()) item { Text("Nothing found", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp)) }
        items(res.size) { k ->
            val b = res[k]
            Seg(k, res.size) {
                Cover(b.optString("image"), 56.dp, 76.dp)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(b.optString("title"), style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(b.optString("desc"), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text("${fmt(b.optLong("watch"))} views · ${fmt(b.optLong("likes"))} likes", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

/** Posts of one person, as list items inside another page. */
fun LazyListScope.momentItems(posts: List<JSONObject>, loaded: Boolean, openProfile: (String, String) -> Unit) {
    if (posts.isEmpty()) item { Text(if (loaded) "No posts yet" else "Loading", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(16.dp)) }
    items(posts.size) { k -> PostCard(posts[k], openProfile); Spacer(Modifier.height(8.dp)) }
}

/** Pick any stored account (the main one too) and make it the signed-in session. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountPicker(current: String, close: () -> Unit, done: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var all by remember { mutableStateOf(listOf<JSONObject>()) }
    var q by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { try { all = Api.get("/api/grabber").arr("choices") } catch (_: ApiError) {} }
    val shown = all.filter { q.isBlank() || it.optString("email").contains(q.trim(), true) || it.optString("nickname").contains(q.trim(), true) || it.optString("uid").contains(q.trim(), true) }
    ModalBottomSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxHeight(0.92f).imePadding().padding(horizontal = 16.dp).padding(bottom = 16.dp)) {
            Text("Switch account", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 4.dp, bottom = 8.dp))
            OutlinedTextField(q, { q = it }, Modifier.fillMaxWidth(), singleLine = true, shape = RoundedCornerShape(28.dp), leadingIcon = { Icon(Icons.Rounded.Search, null) }, placeholder = { Text("Search") })
            Spacer(Modifier.height(8.dp))
            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                items(shown.size) { k ->
                    val a = shown[k]; val em = a.optString("email"); val nm = a.optString("nickname").ifBlank { em }
                    Seg(k, shown.size, {
                        if (busy.isBlank() && !em.equals(current, true)) { busy = em; scope.launch {
                            try { Api.post("/api/session/switch", obj("email" to em, "main" to false)); done() } catch (e: ApiError) { toast(ctx, e.message ?: "Could not switch") }
                            busy = ""
                        } }
                    }) {
                        Avatar(a.optString("image"), nm, 40.dp); Spacer(Modifier.width(12.dp))
                        TitleSub(nm + if (a.optBoolean("main")) " (main)" else "", em)
                        if (busy == em) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else RadioButton(em.equals(current, true), null)
                    }
                }
            }
        }
    }
}

/** Write a post (text) as the main account. */
@Composable
fun NewPostScreen(back: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    Screen("New post", back, actions = {
        TextButton({
            busy = true; err = ""
            scope.launch {
                try { Api.post("/api/people/post", obj("text" to text)); toast(ctx, "Posted"); back() } catch (e: ApiError) { err = e.message ?: "Could not post" }
                busy = false
            }
        }, enabled = text.isNotBlank() && !busy) { Text("Post") }
    }) {
        item {
            OutlinedTextField(text, { text = it.take(2000) }, Modifier.fillMaxWidth().heightIn(min = 200.dp), shape = RoundedCornerShape(20.dp), placeholder = { Text("What is on your mind?") })
            ErrorLine(err)
        }
    }
}
