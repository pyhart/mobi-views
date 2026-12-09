# instaddr

A small web app and local API for [InstAddr](https://m.kuku.lu) throwaway mail. You create as many addresses as you want, watch the inbox fill up, and a script can ask "what was the code?" and get it back in one call.

It started because the InstAddr Android app is just a web page in a frame, and I wanted the OTP to land in my own code instead of on a phone screen. The catch is that the site sits behind a Cloudflare bot check, so you can't just point `curl` at it. This app doesn't fight that. It opens a **real Chrome window**, you log in there like a normal person, and every request runs inside that page with your own cookies.

Everything here is your own InstAddr account. It's for learning and for your own tools, not for spamming anyone.

## What you need

[Node.js](https://nodejs.org) 22 or newer and Google Chrome. No `npm install`, no dependencies, nothing to configure.

## Run it

```bash
git clone https://github.com/pyhart/instaddr.git
cd instaddr
npm start
```

You will see:

```
instaddr running on http://127.0.0.1:8801
```

1. Open **http://localhost:8801**.
2. Press **Open Chrome**. A separate Chrome window opens on `m.kuku.lu` (it has its own profile in `.chrome-profile`, so your normal Chrome is untouched).
3. Log in to your InstAddr account in that window. Solve the captcha if it ever shows one. You only do this once, the session is kept.
4. The pill at the top turns green and says **Logged in**. Leave that Chrome window open (you can minimise it).

Different port? `PORT=3000 npm start`. To reach it from your phone on the same Wi-Fi, use `HOST=0.0.0.0 npm start` and **make an API key first** (see below).

## Use it from the terminal

There is a small command line too. It talks to the same local API, so keep `npm start` running in another window.

```bash
node cli.js status
node cli.js new --count 3
node cli.js new --name bob --domain pngk.uk
node cli.js otp --address bob@pngk.uk --from mangatoon --timeout 120
```

`node cli.js help` lists every command. `otp` prints only the code, so it fits inside a shell script. Exit codes: `0` worked, `3` the name is taken, `4` nothing arrived in time, `1` any other error.

## More docs

| File | What is in it |
| --- | --- |
| [API.md](API.md) | Every local route, with bodies, answers and errors |
| [RESEARCH.md](RESEARCH.md) | Every call the InstAddr site itself makes, and how I found each one |
| [AUTOMATION.md](AUTOMATION.md) | Recipes: catching codes, bulk accounts, other languages, scheduling |

## The three tabs

- **Inbox**: all your mail, or one address. It refreshes every 5 seconds. Tap **Open** to read a mail. Verification codes are pulled out and shown as chips you can tap to copy.
- **Addresses**: create one or many (up to 20 at a time). **Auto** gives a random address, **Auto with expiry** gives one that expires, **Pick a name** lets you choose the name and the domain. Copy or delete them from here.
- **API**: make and revoke API keys, and copy ready-made `curl` examples.

## The API

Every call is plain JSON over HTTP on the same port.

| Call | What it does |
| --- | --- |
| `GET /api/status` | Is Chrome open and are you logged in |
| `GET /api/account` | The ID, password and recovery email of the account in use |
| `POST /api/login`, `POST /api/logout`, `GET /api/saved` | Switch to another InstAddr account (see [API.md](API.md)) |
| `GET /api/domains` | Domains you can pick for a named address |
| `GET /api/addresses` | Your addresses |
| `POST /api/addresses` | Create. Body: `{"mode":"auto","count":3}` or `{"mode":"manual","user":"bob","domain":"pngk.uk"}`. Modes are `auto`, `onetime`, `manual` |
| `DELETE /api/addresses` | Delete. Body: `{"ids":["<id from the list>"]}` |
| `GET /api/mails?address=a@b` | The inbox, optionally for one address |
| `GET /api/mails/:id?key=...` | One mail's text, links and codes. `key` comes with each mail in the list |
| `GET /api/wait?address=a@b&timeout=60` | Waits for the next mail to that address and returns it |
| `GET /api/otp?address=a@b&timeout=90` | Waits for the next mail and returns **just the code** |
| `GET/POST/DELETE /api/keys` | List, create and revoke API keys |

`/api/otp` takes two optional filters: `from=mangatoon` (only count mail whose sender or subject has that word) and `digits=6` (only codes of that length). It answers like this:

```json
{ "otp": "0677", "codes": ["0677"], "from": "noreply@mail.mangatoon.mobi", "subject": "Notification of email verification", "id": "44022761" }
```

If nothing arrives in time you get a `408`.

### API keys

With **no keys**, the API is open, but it only listens on `127.0.0.1`, so only your PC can use it. Once you create a key, anything outside the web page has to send it:

```bash
curl http://localhost:8801/api/addresses -H "Authorization: Bearer ia_xxxxxxxx"
```

(`X-Api-Key: ia_xxxxxxxx` works too.) Keys are shown once when you make them. Only a hash is stored, in `.data.json`, which is gitignored.

## Example: catching an OTP

`examples/mobi-otp.js` does the whole loop with the [mobi-views](https://github.com/pyhart/mobi-views) signing code:

```bash
node examples/mobi-otp.js
```

```
1. new address: runam163@pngk.uk
2. Mobi sendCode -> sent
3. instaddr says: 200 {"otp":"0677", ...}
```

It creates an address, starts waiting, asks Mobi to email a code to it, and the code comes straight back. The important order is **start waiting first, then send**, so a fast mail can't slip past. In your own project it is just:

```js
const addr = (await post('/api/addresses', { mode: 'auto' })).created[0].address;
const waiting = fetch(`${BASE}/api/otp?address=${addr}&timeout=120`).then((r) => r.json());
await sendTheEmail(addr);
const { otp } = await waiting;
```

## How it works

I opened the InstAddr app's traffic in HTTP Toolkit expecting a hidden API. There wasn't one. The app is a WebView around `m.kuku.lu`, and the site is plain server-rendered PHP that the page's JavaScript talks to with small GET calls. Reading that JavaScript gives the whole thing:

- **Create an address**: `GET /index.php?action=addMailAddrByAuto&nopost=1&by_system=1&csrf_token_check=...&recaptcha_token=` answers `OK:name@domain`. The web version sends an empty `recaptcha_token`. A named address first calls `action=checkNewMailUser`, then `action=addMailAddrByManual`.
- **List addresses**: `GET /index._addrlist.php`. **Delete**: `action=delAddrList&num_list=...`.
- **List mail**: `GET /recv._ajax.php?page=0`. Each row hides its id and key inside an `openMailData('id','key','from=...;to=...')` call.
- **Read a mail**: `POST /smphone.app.recv.view.php` with `num` and `key`.
- **The token**: every call carries `csrf_token_check`, which is just the value of the `cookie_csrf_token` cookie.

All of those need your login cookies, and Cloudflare only lets a real browser through. So instead of copying cookies into a script, `browser.js` talks to Chrome over its debug port (CDP) and runs `fetch()` **inside the logged-in page**. Same browser, same cookies, same checks passed by a real person.

## Files

| File | What it does |
| --- | --- |
| `server.js` | The web server, the `/api/...` routes and API keys |
| `kuku.js` | The InstAddr calls: create, list, read mail, find codes |
| `browser.js` | Opens Chrome and runs requests inside its page (CDP, no dependencies) |
| `public/` | The page you see: HTML, CSS, JS and the icons |
| `cli.js` | The command line |
| `examples/mobi-otp.js` | The OTP demo above |
| `examples/mobi-register.js` | Makes a whole Mobi account from nothing |

## Good to know

- Chrome must stay open and logged in. If the pill says **Log in in the Chrome window**, the session expired; just log in again.
- InstAddr deletes mail after 30 days, and some domains are rate limited. If a create fails you get the site's own message back.
- Your Chrome profile (`.chrome-profile`) and keys (`.data.json`) hold your login. Both are in `.gitignore`. Don't share them.
- Only your own computer can call the API. Requests from other websites, and requests with the wrong `Host`, get a `403`. This stops a web page you visit from driving your mailbox.
- If InstAddr changes its pages, `kuku.js` is the only file that should need fixing.

## A note

Use your own account, keep the numbers reasonable, and don't use throwaway mail to bother anyone or to break another service's rules. It's here for learning how the app works.
