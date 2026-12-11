package com.ryanjr.app

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Groups and chats live on this phone: the saved copy shows at once. New data is only fetched while "Keep chats updated" is on. */
private object Local {
    fun get(key: String): JSONObject? = try { JSONObject(Api.prefs.getString("c_$key", null) ?: "") } catch (_: Exception) { null }
    fun put(key: String, v: JSONObject) { Api.prefs.edit().putString("c_$key", v.toString()).apply() }
    fun everything(): JSONObject {
        val o = JSONObject()
        Api.prefs.all.forEach { (k, v) -> if ((k.startsWith("c_chat_") || k.startsWith("c_groups_")) && v is String) o.put(k, v) }
        return o
    }
    fun restore(o: JSONObject): Int {
        var n = 0; val e = Api.prefs.edit()
        o.keys().forEach { k -> if ((k.startsWith("c_chat_") || k.startsWith("c_groups_")) && o.opt(k) is String) { e.putString(k, o.getString(k)); n++ } }
        e.apply(); return n
    }
}

private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

@Composable
fun GroupsPage(back: () -> Unit) {
    var chat by remember { mutableStateOf<Pair<String, String>?>(null) }
    var email by remember { mutableStateOf(Api.prefs.getString("grpAcct", "") ?: "") }
    var sync by remember { mutableStateOf(Api.prefs.getBoolean("grpSync", false)) }
    val setSync = { on: Boolean -> sync = on; Api.prefs.edit().putBoolean("grpSync", on).apply() }
    val c = chat
    if (c != null) {
        BackHandler { chat = null }
        ChatPage(c.first, c.second, email, sync) { chat = null }
    } else GroupListPage(email, { email = it; Api.prefs.edit().putString("grpAcct", it).apply() }, sync, setSync, back) { id, name -> chat = id to name }
}

@Composable
private fun GroupListPage(email: String, setEmail: (String) -> Unit, sync: Boolean, setSync: (Boolean) -> Unit, back: () -> Unit, open: (String, String) -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val key = "groups_$email"
    var data by remember(email) { mutableStateOf(Local.get(key)) }
    var notes by remember(email) { mutableStateOf(Local.get("notes_$email")) }
    var choices by remember { mutableStateOf(Local.get("choices")?.arr("choices") ?: emptyList()) }
    var job by remember { mutableStateOf<JSONObject?>(null) }
    var menu by remember { mutableStateOf(false) }
    var q by remember { mutableStateOf("") }
    var qRank by remember { mutableStateOf("") }
    var ask by remember { mutableStateOf("") }
    val q1 = if (email.isNotBlank()) "?email=" + enc(email) else ""

    suspend fun load() {
        try { val d = Api.get("/api/groups$q1"); if (d.toString() != data?.toString()) { data = d; Local.put(key, d) } } catch (_: ApiError) {}
        try { val n = Api.get("/api/groups/notices$q1"); if (n.toString() != notes?.toString()) { notes = n; Local.put("notes_$email", n) } } catch (_: ApiError) {}
    }
    // Quiet loading: only when the switch is on (or the very first time, when nothing is saved yet). No spinner, the list just updates.
    LaunchedEffect(email, sync) {
        if (data == null || sync) load()
        while (sync) { delay(30000); load() }
    }
    LaunchedEffect(Unit) {
        try { val g = Api.get("/api/grabber"); Local.put("choices", JSONObject().put("choices", g.optJSONArray("choices") ?: JSONArray())); choices = g.arr("choices") } catch (_: ApiError) {}
        try { job = Api.get("/api/groups/job") } catch (_: ApiError) {}
    }
    var polling by remember { mutableStateOf(false) }
    LaunchedEffect(polling) {
        while (polling) { delay(1500); try { job = Api.get("/api/groups/job") } catch (_: ApiError) {}; if (job?.optBoolean("running") != true) { polling = false; load() } }
    }
    fun join(ids: List<String>, emails: Any) = scope.launch {
        try { job = Api.post("/api/groups/join", obj("ids" to JSONArray(ids), "emails" to (if (emails is List<*>) JSONArray(emails) else emails))); polling = true }
        catch (e: ApiError) { toast(ctx, e.message ?: "Could not start") }
    }
    fun review(n: JSONObject, action: Int) = scope.launch {
        try { Api.post("/api/groups/review", obj("conv" to n.optString("conv"), "id" to n.optLong("id"), "action" to action, "email" to email)); load() }
        catch (e: ApiError) { toast(ctx, e.message ?: "Not accepted") }
    }

    val exportFile = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) try { ctx.contentResolver.openOutputStream(uri)?.use { it.write(Local.everything().toString().toByteArray()) }; toast(ctx, "Saved") } catch (_: Exception) { toast(ctx, "Could not save") }
    }
    val importFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) try {
            val txt = ctx.contentResolver.openInputStream(uri)?.use { String(it.readBytes()) } ?: ""
            val n = Local.restore(JSONObject(txt)); data = Local.get(key); toast(ctx, "$n saved items added")
        } catch (_: Exception) { toast(ctx, "That file could not be read") }
    }

    val joined = data?.arr("joined") ?: emptyList()
    val rank = (data?.arr("rank") ?: emptyList()).filter { !it.optBoolean("joined") }
    val shownRank = rank.filter { qRank.isBlank() || it.optString("name").contains(qRank.trim(), true) }
    val shown = joined.filter { q.isBlank() || it.optString("name").contains(q.trim(), true) }
    val pending = (notes?.arr("notices") ?: emptyList()).filter { (it.optJSONArray("actions")?.length() ?: 0) > 0 }
    val who = choices.firstOrNull { it.optString("email").equals(email, true) } ?: choices.firstOrNull()
    val running = job?.optBoolean("running") == true
    val acct = email.ifBlank { who?.optString("email") ?: "" }

    Screen("Groups", back) {
        item { SwitchRow(0, 2, "Keep chats updated", sync) { setSync(it) } }
        item {
            Box {
                Seg(1, 2, { menu = true }) { TitleSub("Account", (who?.optString("nickname") ?: "").ifBlank { who?.optString("email") ?: "-" }) }
                DropdownMenu(menu, { menu = false }) {
                    choices.forEach { a ->
                        DropdownMenuItem(text = { Text(a.optString("nickname").ifBlank { a.optString("email") } + if (a.optBoolean("main")) " (main)" else "") }, onClick = { setEmail(a.optString("email")); menu = false })
                    }
                }
            }
        }
        if (pending.isNotEmpty()) {
            item { SectionTitle("Requests · ${pending.size}") }
            items(pending.size) { k ->
                val n = pending[k]
                val acts = n.arr("actions")
                Surface(shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh, modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp)) {
                        Text(n.optString("title"), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val line = n.optString("text").ifBlank { n.optJSONObject("user")?.optString("name") ?: "" }
                        if (line.isNotBlank()) Text(line, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (n.optString("remarks").isNotBlank()) Text(n.optString("remarks"), style = MaterialTheme.typography.bodySmall)
                        Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            acts.forEachIndexed { i, a ->
                                val label = a.optString("label").ifBlank { if (i == 0) "Accept" else "Decline" }
                                if (i == 0) Button({ review(n, a.optInt("action")) }) { Text(label, maxLines = 1) } else OutlinedButton({ review(n, a.optInt("action")) }) { Text(label, maxLines = 1) }
                            }
                        }
                    }
                }
            }
        }
        if (job != null && (running || (job?.optInt("done") ?: 0) > 0)) item {
            Seg(0, 1) {
                TitleSub(if (running) "Joining" else "Joined", "${job?.optInt("done")} of ${job?.optInt("total")} · ${job?.optInt("ok")} joined · ${job?.optInt("failed")} failed")
                if (running) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
            }
        }
        if (rank.isNotEmpty()) {
            item { SectionTitle("To join · ${rank.size}") }
            item {
                Row(Modifier.fillMaxWidth().padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilledTonalButton({ join(rank.filter { !it.optBoolean("full") }.map { it.optString("id") }, listOf(acct)) }, Modifier.weight(1f), enabled = !running) { Text("Join all", maxLines = 1) }
                    OutlinedButton({ ask = "all" }, Modifier.weight(1f), enabled = !running) { Text("All accounts join all", maxLines = 1) }
                }
            }
            item { OutlinedTextField(qRank, { qRank = it }, Modifier.fillMaxWidth(), singleLine = true, leadingIcon = { Icon(Icons.Rounded.Search, null) }, placeholder = { Text("Search") }) }
            items(shownRank.size) { k ->
                val g = shownRank[k]
                Seg(k, shownRank.size) {
                    Text("#${g.optInt("rank")}", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, modifier = Modifier.width(40.dp))
                    Avatar(g.optString("image"), g.optString("name"), 40.dp); Spacer(Modifier.width(12.dp))
                    TitleSub(g.optString("name").ifBlank { g.optString("id") }, "${g.optInt("members")} members" + if (g.optBoolean("full")) " · full" else "")
                    FilledTonalButton({ join(listOf(g.optString("id")), listOf(acct)) }, enabled = !running && !g.optBoolean("full"), contentPadding = PaddingValues(horizontal = 14.dp)) { Text("Join") }
                }
            }
        }
        item { SectionTitle("Your groups · ${joined.size}") }
        item { OutlinedTextField(q, { q = it }, Modifier.fillMaxWidth(), singleLine = true, leadingIcon = { Icon(Icons.Rounded.Search, null) }, placeholder = { Text("Search") }) }
        items(shown.size) { k ->
            val g = shown[k]
            Seg(k, shown.size, { open(g.optString("id"), g.optString("name")) }) {
                Avatar(g.optString("image"), g.optString("name"), 40.dp); Spacer(Modifier.width(12.dp))
                TitleSub(g.optString("name").ifBlank { g.optString("id") })
            }
        }
        item { SectionTitle("Saved chats") }
        item { Seg(0, 2, { exportFile.launch("ryan-chats.json") }) { TitleSub("Export") } }
        item { Seg(1, 2, { importFile.launch(arrayOf("application/json", "text/plain", "*/*")) }) { TitleSub("Import") } }
    }
    if (ask == "all") AlertDialog(
        onDismissRequest = { ask = "" },
        title = { Text("Every account joins every group?") },
        confirmButton = { TextButton({ ask = ""; join(rank.filter { !it.optBoolean("full") }.map { it.optString("id") }, "all") }) { Text("Join") } },
        dismissButton = { TextButton({ ask = "" }) { Text("Cancel") } },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChatPage(id: String, name: String, email: String, sync: Boolean, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val key = "chat_${id}_$email"
    var data by remember { mutableStateOf(Local.get(key)) }
    var text by remember { mutableStateOf("") }
    var find by remember { mutableStateOf(false) }
    var q by remember { mutableStateOf("") }
    val list = rememberLazyListState()
    suspend fun load() {
        try {
            val d = Api.get("/api/groups/chat?id=" + enc(id) + if (email.isNotBlank()) "&email=" + enc(email) else "")
            if (d.optJSONArray("messages")?.toString() != data?.optJSONArray("messages")?.toString()) { data = d; Local.put(key, d) }
        } catch (_: ApiError) {}
    }
    // Quiet loading only while the switch is on (or once, when nothing is saved yet).
    LaunchedEffect(id, email, sync) {
        if (data == null || sync) load()
        while (sync) { delay(8000); load() }
    }
    val all = data?.arr("messages") ?: emptyList()
    val msgs = if (q.isBlank()) all else all.filter { it.optString("text").contains(q.trim(), true) }
    LaunchedEffect(msgs.size, q) { if (msgs.isNotEmpty() && q.isBlank()) list.scrollToItem(msgs.size - 1) }
    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = {
                    if (find) OutlinedTextField(q, { q = it }, Modifier.fillMaxWidth(), singleLine = true, placeholder = { Text("Search") })
                    else Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleLarge)
                },
                navigationIcon = { IconButton({ if (find) { find = false; q = "" } else back() }) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back") } },
                actions = { IconButton({ if (find) { find = false; q = "" } else find = true }) { Icon(if (find) Icons.Rounded.Close else Icons.Rounded.Search, "Search") } },
            )
        },
        bottomBar = {
            Row(Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(12.dp, 8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(text, { text = it }, Modifier.weight(1f), singleLine = true, shape = RoundedCornerShape(24.dp), placeholder = { Text("Message") })
                Spacer(Modifier.width(8.dp))
                FilledIconButton({
                    val t = text.trim()
                    if (t.isNotEmpty()) scope.launch {
                        try { Api.post("/api/groups/send", obj("id" to id, "text" to t, "email" to email)); text = ""; load() }
                        catch (e: ApiError) { toast(ctx, e.message ?: "Not sent") }
                    }
                }) { Icon(Icons.AutoMirrored.Rounded.Send, "Send") }
            }
        },
    ) { pad ->
        LazyColumn(Modifier.fillMaxSize().padding(pad), state = list, contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(msgs.size) { k ->
                val m = msgs[k]
                val body = when (m.optInt("type")) { 2 -> m.optString("text"); 7 -> "Gift box"; else -> m.optString("text").ifBlank { "Message" } }
                Surface(shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh) {
                    Column(Modifier.padding(12.dp, 8.dp)) {
                        Text(m.optString("from").takeLast(6), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                        Text(body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
                        Text(SimpleDateFormat("d MMM HH:mm", Locale.getDefault()).format(Date(m.optLong("at") * 1000)), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}
