package com.ryanjr.app

import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun AccountsScreen() {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val data by rememberPoll("/api/accounts", 3000)
    val bulk by rememberPoll("/api/accounts/create/bulk/status", 1500)
    var importDlg by remember { mutableStateOf(false) }
    var createDlg by remember { mutableStateOf(false) }
    var removeAsk by remember { mutableStateOf(false) }
    fun act(path: String, body: JSONObject = JSONObject()) = scope.launch { try { Api.post(path, body) } catch (e: ApiError) { toast(ctx, e.message ?: "") } }
    if (importDlg) { var t by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { importDlg = false }, title = { Text("Add accounts") },
            text = { OutlinedTextField(t, { t = it }, minLines = 5, maxLines = 8, placeholder = { Text("email:password") }) },
            confirmButton = { TextButton({ act("/api/accounts/import", obj("text" to t, "login" to true)); importDlg = false }) { Text("Add") } }) }
    if (createDlg) { var c by remember { mutableStateOf("10") }; var p by remember { mutableStateOf("3") }
        AlertDialog(onDismissRequest = { createDlg = false }, title = { Text("Create accounts") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(c, { c = it.filter(Char::isDigit) }, singleLine = true, label = { Text("How many") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                OutlinedTextField(p, { p = it.filter(Char::isDigit) }, singleLine = true, label = { Text("At the same time") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)) } },
            confirmButton = { TextButton({ act("/api/accounts/create/bulk", obj("count" to (c.toIntOrNull() ?: 1), "parallel" to (p.toIntOrNull() ?: 1))); createDlg = false }) { Text("Create") } }) }
    if (removeAsk) Confirm("Remove all failed accounts?", { act("/api/accounts/remove", obj("scope" to "failed")); removeAsk = false }, { removeAsk = false })
    val d = data
    val b = bulk
    Screen("Accounts", actions = {
        IconButton({ importDlg = true }) { Icon(Icons.Rounded.Add, "Add") }
        IconButton({ createDlg = true }) { Icon(Icons.Rounded.PersonAdd, "Create") }
        IconButton({ act("/api/accounts/login", obj("scope" to "failed")) }) { Icon(Icons.Rounded.Refresh, "Log in again") }
        IconButton({ removeAsk = true }) { Icon(Icons.Rounded.DeleteOutline, "Remove failed") }
    }) {
        if (b != null && b.optBoolean("running")) item {
            LiveCard("Creating accounts", b.optInt("ok") + b.optInt("fail"), b.optInt("total"), b.optInt("ok"), 0, b.optInt("fail"), { act("/api/accounts/create/bulk/stop") })
            Spacer(Modifier.height(10.dp))
        }
        item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatTile("Total", fmt(d?.optInt("total") ?: 0), Modifier.weight(1f))
                StatTile("Active", fmt(d?.optInt("active") ?: 0), Modifier.weight(1f))
                StatTile("Failed", fmt(d?.optInt("failed") ?: 0), Modifier.weight(1f))
            }
            Spacer(Modifier.height(12.dp))
        }
        val list = d?.arr("accounts") ?: emptyList()
        items(list.size) { i ->
            val a = list[i]
            Seg(i, list.size) {
                Avatar(null, a.optString("nickname").ifBlank { a.optString("email") }, 40.dp)
                Spacer(Modifier.width(12.dp))
                TitleSub(a.optString("nickname").ifBlank { a.optString("email") }, if (a.optString("status") == "ok") a.optString("email") else a.optString("label").ifBlank { a.optString("status") })
                val st = a.optString("status")
                Icon(if (st == "ok") Icons.Rounded.CheckCircle else if (st == "failed") Icons.Rounded.ErrorOutline else Icons.Rounded.HourglassEmpty, st,
                    tint = if (st == "failed") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
            }
        }
    }
}

@Composable
fun HistoryScreen() {
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf(listOf<JSONObject>()) }
    var ask by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { try { items = Api.get("/api/history").arr("items") } catch (_: ApiError) {} }
    if (ask) Confirm("Clear the history?", { ask = false; scope.launch { try { Api.post("/api/history/clear"); items = emptyList() } catch (_: ApiError) {} } }, { ask = false })
    val df = remember { SimpleDateFormat("d MMM, HH:mm", Locale.getDefault()) }
    Screen("History", actions = { IconButton({ ask = true }) { Icon(Icons.Rounded.DeleteOutline, "Clear") } }) {
        items(items.size) { i ->
            val h = items[i]
            Seg(i, items.size) {
                Cover(h.optString("cover"), 40.dp, 54.dp)
                Spacer(Modifier.width(12.dp))
                TitleSub(h.optString("title").ifBlank { h.optString("kind") }, "${h.optString("kind")} · ${fmt(h.optLong("ok"))}/${fmt(h.optLong("total"))} · ${df.format(Date(h.optLong("at")))}")
            }
        }
    }
}

@Composable
fun SettingsScreen(me: () -> Unit, logs: () -> Unit) {
    val scope = rememberCoroutineScope()
    var proxy by remember { mutableStateOf<JSONObject?>(null) }
    var srv by remember { mutableStateOf(false) }
    var out by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { try { proxy = Api.get("/api/proxy") } catch (_: ApiError) {} }
    if (srv) { var v by remember { mutableStateOf(Api.base) }
        AlertDialog(onDismissRequest = { srv = false }, title = { Text("Server") }, text = { OutlinedTextField(v, { v = it }, singleLine = true) },
            confirmButton = { TextButton({ Api.changeBase(v); srv = false }) { Text("Save") } }) }
    if (out) Confirm("Sign out?", { out = false; scope.launch { Api.logout() } }, { out = false })
    Screen("Settings") {
        item { Seg(0, 2, me) { Icon(Icons.Rounded.AccountCircle, null); Spacer(Modifier.width(16.dp)); TitleSub("Profile", Api.user) } }
        item { Seg(1, 2, logs) { Icon(Icons.Rounded.Article, null); Spacer(Modifier.width(16.dp)); TitleSub("Logs") } }
        item { Spacer(Modifier.height(16.dp)) }
        item { Seg(0, 2, { srv = true }) { Icon(Icons.Rounded.Dns, null); Spacer(Modifier.width(16.dp)); TitleSub("Server", Api.base) } }
        item { Seg(1, 2) { Icon(Icons.Rounded.VpnLock, null); Spacer(Modifier.width(16.dp)); TitleSub("Proxy", proxy?.let { if (it.optBoolean("enabled")) "On · ${it.optInt("count")}" else "Off · ${it.optInt("count")}" } ?: "") } }
        item { Spacer(Modifier.height(16.dp)) }
        item { Seg(0, 1, { out = true }) { Icon(Icons.Rounded.Logout, null, tint = MaterialTheme.colorScheme.error); Spacer(Modifier.width(16.dp)); TitleSub("Sign out") } }
    }
}

@Composable
fun LogsScreen(back: () -> Unit) {
    var items by remember { mutableStateOf(listOf<JSONObject>()) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { try { items = Api.get("/api/logs?limit=300").arr("items") } catch (e: ApiError) { err = e.message ?: "" } }
    val df = remember { SimpleDateFormat("d MMM HH:mm:ss", Locale.getDefault()) }
    Screen("Logs", back) {
        item { ErrorLine(err) }
        items(items.size) { i -> val l = items[i]; Seg(i, items.size) { TitleSub(l.optString("message"), "${l.optString("kind")} · ${df.format(Date(l.optLong("t")))}") } }
    }
}

/** The main account (search and lookups only) and this sign-in. */
@Composable
fun MeScreen(back: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var main by remember { mutableStateOf<JSONObject?>(null) }
    var people by remember { mutableIntStateOf(0) }
    var loginDlg by remember { mutableStateOf(false) }
    var nameDlg by remember { mutableStateOf(false) }
    var outAsk by remember { mutableStateOf(false) }
    fun load() = scope.launch {
        try { main = Api.get("/api/main") } catch (_: ApiError) {}
        try { people = Api.get("/api/people/members").optInt("people") } catch (_: ApiError) {}
    }
    LaunchedEffect(Unit) { load() }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) scope.launch {
            try {
                val bytes = ctx.contentResolver.openInputStream(uri)!!.use { it.readBytes() }
                Api.post("/api/main/profile", obj("nickname" to (main?.optString("nickname") ?: ""), "image" to "data:image/jpeg;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)))
                load()
            } catch (e: Exception) { toast(ctx, (e as? ApiError)?.message ?: "Could not save") }
        }
    }
    if (loginDlg) { var e by remember { mutableStateOf("") }; var p by remember { mutableStateOf("") }; var err by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { loginDlg = false }, title = { Text("Main account") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(e, { e = it }, singleLine = true, label = { Text("Email") })
                OutlinedTextField(p, { p = it }, singleLine = true, label = { Text("Password") }, visualTransformation = PasswordVisualTransformation())
                ErrorLine(err) } },
            confirmButton = { TextButton({ scope.launch { try { Api.post("/api/main/login", obj("email" to e, "password" to p)); loginDlg = false; load() } catch (x: ApiError) { err = x.message ?: "" } } }) { Text("Log in") } }) }
    if (nameDlg) { var v by remember { mutableStateOf(main?.optString("nickname") ?: "") }
        AlertDialog(onDismissRequest = { nameDlg = false }, title = { Text("Name") }, text = { OutlinedTextField(v, { v = it.take(30) }, singleLine = true) },
            confirmButton = { TextButton({ scope.launch { try { Api.post("/api/main/profile", obj("nickname" to v)); nameDlg = false; load() } catch (x: ApiError) { toast(ctx, x.message ?: "") } } }) { Text("Save") } }) }
    if (outAsk) Confirm("Log out of the main account?", { outAsk = false; scope.launch { try { Api.post("/api/main/logout"); load() } catch (_: ApiError) {} } }, { outAsk = false })
    val m = main
    val has = m?.optBoolean("has") == true
    Screen("Profile", back) {
        item {
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(m?.optString("image"), m?.optString("nickname").orEmpty().ifBlank { "?" }, 72.dp)
                Spacer(Modifier.width(16.dp))
                Column { Text(if (has) m!!.optString("nickname").ifBlank { m.optString("email") } else "No main account", style = MaterialTheme.typography.titleLarge); if (has) Text(m!!.optString("email"), style = MaterialTheme.typography.bodySmall) }
            }
        }
        if (has) item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatTile("Points", fmt(m!!.optLong("points")), Modifier.weight(1f)); StatTile("Followers", fmt(m.optLong("followers")), Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatTile("Following", fmt(m.optLong("following")), Modifier.weight(1f)); StatTile("In groups", fmt(people), Modifier.weight(1f))
            }
            Spacer(Modifier.height(16.dp))
        }
        if (has) {
            item { Seg(0, 4, { scope.launch { try { Api.post("/api/people/members/refresh"); toast(ctx, "Reading group members") } catch (_: ApiError) {} } }) { Icon(Icons.Rounded.Refresh, null); Spacer(Modifier.width(16.dp)); TitleSub("Reload group members") } }
            item { Seg(1, 4, { nameDlg = true }) { Icon(Icons.Rounded.Edit, null); Spacer(Modifier.width(16.dp)); TitleSub("Name") } }
            item { Seg(2, 4, { pick.launch("image/*") }) { Icon(Icons.Rounded.Image, null); Spacer(Modifier.width(16.dp)); TitleSub("Picture") } }
            item { Seg(3, 4, { loginDlg = true }) { Icon(Icons.Rounded.SwapHoriz, null); Spacer(Modifier.width(16.dp)); TitleSub("Switch account") } }
            item { Spacer(Modifier.height(16.dp)) }
            item { Seg(0, 1, { outAsk = true }) { Icon(Icons.Rounded.Logout, null, tint = MaterialTheme.colorScheme.error); Spacer(Modifier.width(16.dp)); TitleSub("Log out of the main account") } }
        } else item { Seg(0, 1, { loginDlg = true }) { Icon(Icons.Rounded.Login, null); Spacer(Modifier.width(16.dp)); TitleSub("Log in a main account") } }
    }
}
