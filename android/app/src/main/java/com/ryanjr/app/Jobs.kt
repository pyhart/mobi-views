package com.ryanjr.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Book search used by Views, Likes and Comment. */
class BookSearch {
    var q by mutableStateOf("")
    var items by mutableStateOf(listOf<JSONObject>())
    var picked by mutableStateOf<JSONObject?>(null)
    var err by mutableStateOf("")
    var busy by mutableStateOf(false)
    suspend fun go() {
        if (q.isBlank()) return
        busy = true; err = ""
        try { items = Api.get("/api/search?q=${Api.enc(q.trim())}").arr("items").take(15) } catch (e: ApiError) { err = e.message ?: "" }
        busy = false
    }
}

fun LazyListScope.bookPicker(s: BookSearch, scope: kotlinx.coroutines.CoroutineScope) {
    item { SearchField(s.q, { s.q = it }, { scope.launch { s.go() } }, "Search a title") }
    item { ErrorLine(s.err) }
    items(s.items) { b ->
        Surface(onClick = { s.picked = b; s.items = emptyList() }, shape = MaterialTheme.shapes.small, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
            Row(Modifier.fillMaxWidth().padding(10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Cover(b.optString("cover"))
                Column {
                    Text(b.optString("title"), style = MaterialTheme.typography.titleSmall, maxLines = 2)
                    Text("${b.optString("author").ifBlank { "Unknown" }} · ${b.optString("episodes")} pages", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        Spacer(Modifier.height(4.dp))
    }
}

fun novelOf(b: JSONObject) = obj("id" to b.optString("id"), "title" to b.optString("title"), "cover" to b.optString("cover"), "firstEpisodeId" to b.optString("firstEpisodeId"))

@Composable
fun PickedBook(b: JSONObject, onClear: () -> Unit) {
    Surface(shape = MaterialTheme.shapes.small, color = MaterialTheme.colorScheme.secondaryContainer) {
        Row(Modifier.fillMaxWidth().padding(10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Cover(b.optString("cover"))
            Text(b.optString("title"), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 2)
            IconButton(onClear) { Icon(Icons.Rounded.Close, "Clear") }
        }
    }
}

@Composable
fun ViewsScreen(me: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val st by rememberPoll("/api/status", 1000)
    val book = remember { BookSearch() }
    var views by remember { mutableStateOf(Prefs.defViews) }
    var procs by remember { mutableStateOf(Prefs.defProcs) }
    var err by remember { mutableStateOf("") }
    val s = st
    val running = s?.optBoolean("running") == true
    NotifyOnFinish(running, "Views finished")
    Screen("Views", actions = { IconButton(me) { Icon(Icons.Rounded.AccountCircle, "Profile") } }) {
        if (s != null && (running || s.optInt("total") > 0)) item {
            LiveCard(s.optJSONObject("novel")?.optString("title").orEmpty().ifBlank { "Views" }, s.optInt("done"), s.optInt("total"), s.optInt("ok"), 0, s.optInt("fail"),
                if (running) ({ scope.launch { try { Api.post("/api/stop") } catch (_: ApiError) {} } }) else null)
            Spacer(Modifier.height(10.dp))
        }
        val p = book.picked
        if (p == null) bookPicker(book, scope) else {
            item { PickedBook(p) { book.picked = null } }
            item {
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(views, { views = it.filter(Char::isDigit) }, Modifier.weight(1f), singleLine = true, label = { Text("Views") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                    OutlinedTextField(procs, { procs = it.filter(Char::isDigit) }, Modifier.weight(1f), singleLine = true, label = { Text("Processes") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                }
                ErrorLine(err)
                Spacer(Modifier.height(8.dp))
                Button({
                    err = ""
                    scope.launch {
                        try { Api.post("/api/start", obj("episodeId" to p.optString("firstEpisodeId"), "totalViews" to (views.toIntOrNull() ?: 0), "processes" to (procs.toIntOrNull() ?: 1), "retries" to Prefs.retries, "novel" to novelOf(p))) }
                        catch (e: ApiError) { err = e.message ?: "" }
                    }
                }, Modifier.fillMaxWidth(), enabled = !running && (views.toIntOrNull() ?: 0) > 0) { Text("Start") }
            }
        }
    }
}

@Composable
fun LikesScreen() {
    val scope = rememberCoroutineScope()
    val st by rememberPoll("/api/likes/status", 1000)
    val book = remember { BookSearch() }
    var first by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    val s = st
    val running = s?.optBoolean("running") == true
    NotifyOnFinish(running, "Likes finished")
    Screen("Likes") {
        if (s != null && (running || s.optInt("actionsTotal") > 0)) item {
            LiveCard(s.optJSONObject("novel")?.optString("title").orEmpty().ifBlank { "Likes" }, s.optInt("actionsDone"), s.optInt("actionsTotal"), s.optInt("liked"), s.optInt("already"), s.optInt("failed"),
                if (running) ({ scope.launch { try { Api.post("/api/likes/stop") } catch (_: ApiError) {} } }) else null)
            Spacer(Modifier.height(10.dp))
        }
        val p = book.picked
        if (p == null) bookPicker(book, scope) else {
            item { PickedBook(p) { book.picked = null } }
            item {
                Spacer(Modifier.height(8.dp))
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    SegmentedButton(!first, { first = false }, SegmentedButtonDefaults.itemShape(0, 2)) { Text("All pages") }
                    SegmentedButton(first, { first = true }, SegmentedButtonDefaults.itemShape(1, 2)) { Text("First page") }
                }
                ErrorLine(err)
                Spacer(Modifier.height(8.dp))
                Button({
                    err = ""
                    scope.launch { try { Api.post("/api/likes/start", obj("novel" to novelOf(p), "mode" to if (first) "first" else "all")) } catch (e: ApiError) { err = e.message ?: "" } }
                }, Modifier.fillMaxWidth(), enabled = !running) { Text("Start") }
            }
        }
    }
}
