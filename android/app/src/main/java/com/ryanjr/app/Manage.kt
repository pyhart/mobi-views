package com.ryanjr.app

import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.res.painterResource
import androidx.activity.compose.BackHandler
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
fun AccountsScreen(create: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val data by rememberPoll("/api/accounts", 3000)
    val bulk by rememberPoll("/api/accounts/create/bulk/status", 1500)
    var importDlg by remember { mutableStateOf(false) }
    var removeAsk by remember { mutableStateOf<String?>(null) }
    var menu by remember { mutableStateOf(false) }
    var edit by remember { mutableStateOf<JSONObject?>(null) }
    fun act(path: String, body: JSONObject = JSONObject()) = scope.launch { try { Api.post(path, body) } catch (e: ApiError) { toast(ctx, e.message ?: "") } }
    val pickFile = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) scope.launch {
            try {
                val t = ctx.contentResolver.openInputStream(uri)!!.use { String(it.readBytes()) }
                val r = Api.post("/api/accounts/import", obj("text" to t)); toast(ctx, "Added ${r.optInt("added")}, updated ${r.optInt("updated")}")
            } catch (e: Exception) { toast(ctx, (e as? ApiError)?.message ?: "Could not read the file") }
        }
    }
    if (importDlg) {
        var t by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { importDlg = false }, title = { Text("Add accounts") },
            text = { Column { OutlinedTextField(t, { t = it }, minLines = 5, maxLines = 8, placeholder = { Text("email:password") }); TextButton({ pickFile.launch("text/*") }) { Text("From a file") } } },
            confirmButton = { TextButton({ act("/api/accounts/import", obj("text" to t, "login" to true)); importDlg = false }) { Text("Add") } })
    }
    removeAsk?.let { sc -> Confirm(if (sc == "all") "Remove ALL accounts?" else "Remove all failed accounts?", { act("/api/accounts/remove", obj("scope" to sc)); removeAsk = null }, { removeAsk = null }) }
    edit?.let { a -> AccountDialog(a) { edit = null } }
    val d = data
    val b = bulk
    NotifyOnFinish(b?.optBoolean("running") == true, "Account creation finished")
    Screen("Accounts", actions = {
        IconButton({ importDlg = true }) { Icon(Icons.Rounded.Add, "Add") }
        IconButton(create) { Icon(Icons.Rounded.PersonAdd, "Create") }
        Box {
            IconButton({ menu = true }) { Icon(Icons.Rounded.MoreVert, "More") }
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem({ Text("Log in pending") }, { menu = false; act("/api/accounts/login", obj("scope" to "pending")) })
                DropdownMenuItem({ Text("Log in failed again") }, { menu = false; act("/api/accounts/login", obj("scope" to "failed")) })
                DropdownMenuItem({ Text("Log in all again") }, { menu = false; act("/api/accounts/login", obj("scope" to "all")) })
                DropdownMenuItem({ Text("Stop logging in") }, { menu = false; act("/api/accounts/stop") })
                DropdownMenuItem({ Text("Remove failed") }, { menu = false; removeAsk = "failed" })
                DropdownMenuItem({ Text("Remove all") }, { menu = false; removeAsk = "all" })
            }
        }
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
            Seg(i, list.size, onClick = { edit = a }) {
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

/** Change a worker's name and picture, or remove it. */
@Composable
fun AccountDialog(a: JSONObject, close: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var name by remember { mutableStateOf(a.optString("nickname")) }
    var err by remember { mutableStateOf("") }
    var image by remember { mutableStateOf("") }
    var imageName by remember { mutableStateOf("") }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri != null) try {
            image = Base64.encodeToString(ctx.contentResolver.openInputStream(uri)!!.use { it.readBytes() }, Base64.NO_WRAP); imageName = "picture.jpg"
        } catch (_: Exception) { err = "Could not read the picture" }
    }
    AlertDialog(onDismissRequest = close, title = { Text(a.optString("email"), maxLines = 1) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it.take(30) }, singleLine = true, label = { Text("Name") })
                OutlinedButton({ pick.launch("image/*") }) { Icon(Icons.Rounded.Image, null); Spacer(Modifier.width(8.dp)); Text(if (image.isBlank()) "Choose a picture" else "Picture chosen") }
                ErrorLine(err)
            }
        },
        confirmButton = {
            TextButton({
                scope.launch {
                    try {
                        val r = Api.post("/api/accounts/profile", obj("email" to a.optString("email"), "nickname" to name, "image" to image, "imageName" to imageName))
                        if (r.has("ok") && !r.optBoolean("ok")) err = r.optString("message") else close()
                    } catch (e: ApiError) { err = e.message ?: "" }
                }
            }) { Text("Save") }
        },
        dismissButton = {
            TextButton({ scope.launch { try { Api.post("/api/accounts/remove", obj("emails" to org.json.JSONArray(listOf(a.optString("email"))))); close() } catch (e: ApiError) { err = e.message ?: "" } } }) { Text("Remove", color = MaterialTheme.colorScheme.error) }
        })
}

/** Create one or many accounts: the same form as the website. */
@Composable
fun CreateScreen(back: () -> Unit) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var info by remember { mutableStateOf<JSONObject?>(null) }
    var name by remember { mutableStateOf("") }
    var domain by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var count by remember { mutableStateOf("1") }
    var par by remember { mutableStateOf("1") }
    var err by remember { mutableStateOf("") }
    var menu by remember { mutableStateOf(false) }
    val bulk by rememberPoll("/api/accounts/create/bulk/status", 1500)
    fun load() = scope.launch {
        try {
            val i = Api.get("/api/accounts/create/info"); info = i
            if (pass.isBlank()) pass = i.optString("password")
            if (domain.isBlank()) domain = i.optString("last")
        } catch (e: ApiError) { err = e.message ?: ""; info = null }
    }
    LaunchedEffect(Unit) { load() }
    val i = info
    val ready = i?.optBoolean("ready") == true
    val domains = i?.let { x -> x.strs("domains").filter { it !in x.strs("off") && it !in x.strs("blocked") } } ?: emptyList()
    val running = bulk?.optBoolean("running") == true
    NotifyOnFinish(running, "Account creation finished")
    Screen("Create accounts", back, actions = {
        Icon(if (ready) Icons.Rounded.Link else Icons.Rounded.LinkOff, if (ready) "Mail service connected" else "Mail service not connected", Modifier.padding(horizontal = 12.dp), tint = if (ready) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)
    }) {
        val b = bulk
        if (b != null && (running || b.optInt("total") > 0)) item {
            LiveCard("Creating accounts", b.optInt("ok") + b.optInt("fail"), b.optInt("total"), b.optInt("ok"), 0, b.optInt("fail"), if (running) ({ scope.launch { try { Api.post("/api/accounts/create/bulk/stop") } catch (_: ApiError) {} } }) else null)
            Spacer(Modifier.height(10.dp))
        }
        item {
            if (i != null && !ready) {
                ErrorLine(i.optString("problem").ifBlank { "The mail service is not connected." })
                OutlinedButton({ scope.launch { try { Api.post("/api/accounts/create/start", JSONObject()); load() } catch (e: ApiError) { err = e.message ?: "" } } }) { Text("Start the mail service") }
                Spacer(Modifier.height(8.dp))
            }
            if (count == "1") { OutlinedTextField(name, { name = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Name (optional)") }); Spacer(Modifier.height(8.dp)) }
            Box {
                OutlinedButton({ menu = true }, Modifier.fillMaxWidth()) { Text(domain.ifBlank { "Pick a domain" }, maxLines = 1, modifier = Modifier.weight(1f)); Icon(Icons.Rounded.ArrowDropDown, null) }
                DropdownMenu(menu, { menu = false }) { domains.forEach { d -> DropdownMenuItem({ Text(d) }, { domain = d; menu = false }) } }
            }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(pass, { pass = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("Password for new accounts") })
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(count, { count = it.filter(Char::isDigit) }, Modifier.weight(1f), singleLine = true, label = { Text("How many") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                OutlinedTextField(par, { par = it.filter(Char::isDigit) }, Modifier.weight(1f), singleLine = true, label = { Text("At once") }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
            }
            ErrorLine(err)
            Spacer(Modifier.height(12.dp))
            Button({
                err = ""
                scope.launch {
                    try {
                        if (running) Api.post("/api/accounts/create/bulk/stop")
                        else {
                            if (domain.isBlank()) { err = "Pick a domain (or switch one on in Settings)."; return@launch }
                            val n = (count.toIntOrNull() ?: 1).coerceIn(1, 200)
                            Api.post("/api/accounts/create/bulk", obj("count" to n, "parallel" to (par.toIntOrNull() ?: 1).coerceIn(1, 10), "name" to if (n == 1) name.trim() else "", "domain" to domain, "password" to pass.trim()))
                            name = ""
                        }
                    } catch (e: ApiError) { err = e.message ?: "" }
                }
            }, Modifier.fillMaxWidth(), enabled = running || ready) { Text(if (running) "Stop" else "Create account") }
        }
    }
}

@Composable
fun HistoryScreen(back: (() -> Unit)? = null) {
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf(listOf<JSONObject>()) }
    var ask by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { try { items = Api.get("/api/history").arr("items") } catch (_: ApiError) {} }
    if (ask) Confirm("Clear the history?", { ask = false; scope.launch { try { Api.post("/api/history/clear"); items = emptyList() } catch (_: ApiError) {} } }, { ask = false })
    val df = remember { SimpleDateFormat("d MMM, HH:mm", Locale.getDefault()) }
    Screen("History", back, actions = { IconButton({ ask = true }) { Icon(Icons.Rounded.DeleteOutline, "Clear") } }) {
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

/** Profile: the Mobi session this app uses, the main account (search only), and numbers from your runs. */
@Composable
fun MeScreen(back: (() -> Unit)?, openList: (String) -> Unit = {}, go: (String) -> Unit = {}, startEdit: Boolean = false) {
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    var main by remember { mutableStateOf<JSONObject?>(null) }
    var sess by remember { mutableStateOf<JSONObject?>(null) }
    var prof by remember { mutableStateOf<JSONObject?>(null) }
    var hist by remember { mutableStateOf(listOf<JSONObject>()) }
    var people by remember { mutableIntStateOf(0) }
    var myInfo by remember { mutableStateOf<JSONObject?>(null) }
    var token by remember { mutableStateOf("") }
    var loginDlg by remember { mutableStateOf(false) }
    var sessDlg by remember { mutableStateOf(false) }
    var editOpen by remember { mutableStateOf(startEdit) }
    var switchOpen by remember { mutableStateOf(false) }
    var nameDlg by remember { mutableStateOf(false) }
    var outAsk by remember { mutableStateOf(false) }
    var sessOut by remember { mutableStateOf(false) }
    fun load() = scope.launch {
        try { main = Api.get("/api/main") } catch (_: ApiError) {}
        try { people = Api.get("/api/people/members").optInt("people") } catch (_: ApiError) {}
        Me.refresh()
        if (Me.uid.isNotBlank()) try { myInfo = Api.get("/api/people/user?id=" + Api.enc(Me.uid)) } catch (_: ApiError) {}
        try { hist = Api.get("/api/history").arr("items") } catch (_: ApiError) {}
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
    if (loginDlg) {
        var e by remember { mutableStateOf("") }; var p by remember { mutableStateOf("") }; var err by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { loginDlg = false }, title = { Text("Main account") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(e, { e = it }, singleLine = true, label = { Text("Email") })
                OutlinedTextField(p, { p = it }, singleLine = true, label = { Text("Password") }, visualTransformation = PasswordVisualTransformation())
                ErrorLine(err) } },
            confirmButton = { TextButton({ scope.launch { try { Api.post("/api/main/login", obj("email" to e, "password" to p)); loginDlg = false; load() } catch (x: ApiError) { err = x.message ?: "" } } }) { Text("Log in") } })
    }
    if (sessDlg) SessionDialog({ sessDlg = false; load() })
    if (switchOpen) AccountPicker(Me.email, { switchOpen = false }) { switchOpen = false; scope.launch { Me.refresh(); load() } }
    if (nameDlg) {
        var v by remember { mutableStateOf(main?.optString("nickname") ?: "") }
        AlertDialog(onDismissRequest = { nameDlg = false }, title = { Text("Name") }, text = { OutlinedTextField(v, { v = it.take(30) }, singleLine = true) },
            confirmButton = { TextButton({ scope.launch { try { Api.post("/api/main/profile", obj("nickname" to v)); nameDlg = false; load() } catch (x: ApiError) { toast(ctx, x.message ?: "") } } }) { Text("Save") } })
    }
    if (outAsk) Confirm("Log out of the main account?", { outAsk = false; scope.launch { try { Api.post("/api/main/logout"); load() } catch (_: ApiError) {} } }, { outAsk = false })
    if (sessOut) Confirm("Sign out of the Mobi session?", { sessOut = false; scope.launch { try { Api.post("/api/logout"); token = ""; load() } catch (_: ApiError) {} } }, { sessOut = false })
    val m = main
    val has = m?.optBoolean("has") == true
    val sIn = Me.signedIn
    BackHandler(editOpen && !startEdit) { editOpen = false }
    if (editOpen) Screen("Edit profile", { if (startEdit) back?.invoke() else editOpen = false }) {
        if (has) {
            item {
                Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Avatar(m!!.optString("image"), m.optString("nickname").ifBlank { "?" }, 64.dp)
                    Spacer(Modifier.width(14.dp))
                    Column { Text(m.optString("nickname").ifBlank { m.optString("email") }, style = MaterialTheme.typography.titleMedium); Text(m.optString("email"), style = MaterialTheme.typography.bodySmall) }
                }
            }
            item { IconRow(0, 5, Icons.Rounded.Edit, "Name") { nameDlg = true } }
            item { IconRow(1, 5, Icons.Rounded.Image, "Picture") { pick.launch("image/*") } }
            item { IconRow(2, 5, Icons.Rounded.Refresh, "Reload group members") { scope.launch { try { Api.post("/api/people/members/refresh"); toast(ctx, "Reading group members") } catch (_: ApiError) {} } } }
            item { IconRow(3, 5, Icons.Rounded.SwapHoriz, "Switch account") { loginDlg = true } }
            item { IconRow(4, 5, Icons.Rounded.Logout, "Log out of the main account", tint = MaterialTheme.colorScheme.error) { outAsk = true } }
        } else item { IconRow(0, 1, Icons.Rounded.Login, "Log in a main account") { loginDlg = true } }
    } else {
    Screen("Mine", back, profile = false, actions = { IconButton({ go("chats") }) { Icon(Icons.Rounded.MailOutline, "Messages") }; IconButton({ go("settings") }) { Icon(Icons.Rounded.Settings, "Settings") } }) {
        item {
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).clickable { if (sIn) go("profile") }.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Avatar(Me.avatar, Me.name.ifBlank { Me.email }.ifBlank { "?" }, 64.dp)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(if (!Me.loaded) "..." else if (sIn) Me.name.ifBlank { Me.email } else "Not signed in", style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (sIn) Text("ID " + Me.uid, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (sIn) Icon(Icons.Rounded.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (sIn) Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                Column(Modifier.clickable { openList("follows") }, horizontalAlignment = Alignment.CenterHorizontally) { Text(myInfo?.let { fmt(it.optLong("following")) } ?: "-", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold); Text("Following", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                Column(Modifier.clickable { openList("followers") }, horizontalAlignment = Alignment.CenterHorizontally) { Text(myInfo?.let { fmt(it.optLong("followers")) } ?: "-", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold); Text("Followers", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                Column(horizontalAlignment = Alignment.CenterHorizontally) { Text(fmt(Me.points.toLong()), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold); Text("Points", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            if (sIn) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                StatTile("Daily bonus", "Claim", Modifier.weight(1f), R.drawable.ic_star) { scope.launch { try { val r = Api.post("/api/daily"); toast(ctx, if (r.optInt("total") == 0) "Nothing to claim" else "Daily coupons claimed") } catch (e: ApiError) { toast(ctx, e.message ?: "") } } }
                StatTile("Grabber", "Gift boxes", Modifier.weight(1f), R.drawable.ic_gauge) { go("set/grabber") }
            }
            Spacer(Modifier.height(8.dp))
        }
        item { IconRow(0, 8, Icons.Rounded.SwapHoriz, "Switch account") { switchOpen = true } }
        item { IconRow(1, 8, Icons.Rounded.MailOutline, "Messages and groups") { go("chats") } }
        item { IconRow(2, 8, Icons.Rounded.Bookmarks, "Library") { go("library") } }
        item { IconRow(3, 8, Icons.Rounded.PersonAdd, "Following") { openList("follows") } }
        item { IconRow(4, 8, Icons.Rounded.Group, "Followers") { openList("followers") } }
        item { IconRow(5, 8, Icons.Rounded.Favorite, "Favourites") { go("favs") } }
        item { IconRow(6, 8, Icons.Rounded.Search, "Search") { go("search") } }
        item { IconRow(7, 8, Icons.Rounded.History, "History") { go("history") } }
        item { SectionTitle("Session") }
        if (sIn) {
            item { IconRow(0, 4, Icons.Rounded.Badge, "User ID", Me.uid) }
            item { Seg(1, 4, { scope.launch { try { token = Api.get("/api/session/token").optString("token").ifBlank { "-" } } catch (e: ApiError) { toast(ctx, e.message ?: "") } } }) { Icon(Icons.Rounded.Key, null); Spacer(Modifier.width(16.dp)); TitleSub("Token", token.ifBlank { "Tap to show" }) } }
            item { IconRow(2, 4, Icons.Rounded.Refresh, "Refresh") { load() } }
            item { IconRow(3, 4, Icons.Rounded.Logout, "Sign out", tint = MaterialTheme.colorScheme.error) { sessOut = true } }
        } else item { IconRow(0, 1, Icons.Rounded.Login, "Sign in") { sessDlg = true } }
    }
    }
}

/** Sign in to Mobi with email and password, an access token, or create an account with an emailed code. */
@Composable
fun SessionDialog(close: () -> Unit) {
    val scope = rememberCoroutineScope()
    var mode by remember { mutableStateOf("creds") }
    var email by remember { mutableStateOf("") }
    var pw by remember { mutableStateOf("") }
    var tok by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var info by remember { mutableStateOf("") }
    AlertDialog(onDismissRequest = close, title = { Text("Sign in") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val o = listOf("creds" to "Email", "register" to "Register", "token" to "Token")
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) { o.forEachIndexed { i, (k, l) -> SegmentedButton(mode == k, { mode = k; err = ""; info = "" }, SegmentedButtonDefaults.itemShape(i, o.size)) { Text(l, maxLines = 1) } } }
                if (mode == "token") OutlinedTextField(tok, { tok = it }, singleLine = true, label = { Text("Access token") })
                else {
                    OutlinedTextField(email, { email = it }, singleLine = true, label = { Text("Email") })
                    if (mode == "register") {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(code, { code = it }, Modifier.weight(1f), singleLine = true, label = { Text("Code") })
                            TextButton({ scope.launch { try { Api.post("/api/register/send-code", obj("email" to email.trim())); info = "Code sent to ${email.trim()}." } catch (e: ApiError) { err = e.message ?: "" } } }) { Text("Send code", maxLines = 1) }
                        }
                    }
                    OutlinedTextField(pw, { pw = it }, singleLine = true, label = { Text("Password") }, visualTransformation = PasswordVisualTransformation())
                }
                if (info.isNotBlank()) Text(info, style = MaterialTheme.typography.bodySmall)
                ErrorLine(err)
            }
        },
        confirmButton = {
            TextButton({
                err = ""
                scope.launch {
                    try {
                        when (mode) {
                            "token" -> Api.post("/api/login", obj("token" to tok.trim()))
                            "register" -> Api.post("/api/register", obj("email" to email.trim(), "code" to code.trim(), "password" to pw))
                            else -> Api.post("/api/login", obj("email" to email.trim(), "password" to pw))
                        }
                        close()
                    } catch (e: ApiError) { err = e.message ?: "" }
                }
            }) { Text("Sign in") }
        })
}
