# Automating with instaddr

Short recipes for using instaddr from scripts. Every one of them follows the same rule: **start waiting for the code first, then trigger the email.** If you do it the other way round, a fast email can arrive before you are listening.

All examples assume `npm start` is running and Chrome is logged in. Check with `node cli.js status`.

## 1. Get one code from the terminal

```bash
ADDR=$(node cli.js new)                       # makes a random address, prints it
node cli.js otp --address "$ADDR" --from mangatoon --timeout 120 &   # start waiting
# ... now make the website send its email to $ADDR ...
wait                                          # prints the code
```

In PowerShell:

```powershell
$addr = node cli.js new
$job = Start-Job { node cli.js otp --address $using:addr --timeout 120 }
# ... make the website send its email to $addr ...
Receive-Job $job -Wait
```

## 2. The same thing with curl

```bash
BASE=http://127.0.0.1:8801
ADDR=$(curl -s -X POST $BASE/api/addresses -H 'content-type: application/json' -d '{"mode":"auto"}' | jq -r '.created[0].address')
curl -s "$BASE/api/otp?address=$ADDR&timeout=120" &
# ... trigger the email ...
wait
```

If you made an API key, add `-H "Authorization: Bearer ia_..."` to every call.

## 3. In Node

```js
const BASE = 'http://127.0.0.1:8801';
const j = (p, o) => fetch(BASE + p, { headers: { 'content-type': 'application/json' }, ...o }).then((r) => r.json());

const { created } = await j('/api/addresses', { method: 'POST', body: JSON.stringify({ mode: 'auto' }) });
const address = created[0].address;

const waiting = j(`/api/otp?address=${encodeURIComponent(address)}&from=mangatoon&timeout=120`); // do not await yet
await sendTheEmail(address);          // your own code
const { otp } = await waiting;
```

## 4. In Python

```python
import requests, threading
BASE = "http://127.0.0.1:8801"
addr = requests.post(f"{BASE}/api/addresses", json={"mode": "auto"}).json()["created"][0]["address"]

result = {}
def wait():
    result.update(requests.get(f"{BASE}/api/otp", params={"address": addr, "timeout": 120}, timeout=150).json())
t = threading.Thread(target=wait); t.start()
send_the_email(addr)                  # your own code
t.join()
print(result["otp"])
```

## 5. Many named accounts with a counter

Names like `prefix1`, `prefix2`. If a name is taken the API tells you with `taken: true`, so you just move to the next number. This is exactly what mobi-views does.

```js
let n = 1;
async function nextAddress(prefix, domain) {
  for (let tries = 0; tries < 40; tries++, n++) {
    const r = await j('/api/addresses', { method: 'POST', body: JSON.stringify({ mode: 'manual', user: `${prefix}${n}`, domain }) });
    if (r.created && r.created[0]) { n++; return r.created[0].address; }
    if (!r.taken) throw new Error(r.errors?.[0] || r.error);   // a real error, not just "taken"
  }
  throw new Error('no free name');
}
```

From the shell, the same idea uses the exit code (`3` means taken):

```bash
n=1; until node cli.js new --name "bob$n" --domain pngk.uk; do [ $? -eq 3 ] || break; n=$((n+1)); done
```

## 6. Make a whole Mobi account

`examples/mobi-register.js` does this from nothing. The steps are:

1. Create an address.
2. Start `/api/otp?from=mangatoon` (do not await yet).
3. Ask Mobi to email a code to the address (`sendCode` in `mt.js`).
4. Await the code.
5. Register with the same device you used in step 3 (`register` in `mt.js`).

```bash
node examples/mobi-register.js
```

It expects the [mobi-views](https://github.com/pyhart/mobi-views) folder next to this one, or set `MOBI_VIEWS_DIR`. Mobi-views also has a Create account button that does all of this for you and keeps the accounts.

## 7. Keep all addresses in one InstAddr account

Log in once and every new address lands in that account:

```bash
node cli.js login --id YOUR_ID --password YOUR_PASSWORD --remember
```

`--remember` keeps the ID and password in `.data.json` (on your computer only). Later you can switch with just the ID:

```bash
node cli.js login --id YOUR_ID
```

Addresses you made before logging in are moved into the account too, because `sync` defaults to `yes`.

## 8. Clean up old addresses

```bash
node cli.js list | awk '{print $1}' | xargs node cli.js delete
```

Be careful: this deletes every address in the account.

## 9. Run it on a schedule

instaddr needs a logged-in Chrome window, so it fits a computer that is on. A simple pattern:

- Windows: Task Scheduler runs `node cli.js otp ...` or your script.
- Linux or Mac: a `cron` line that runs your script.
- Always put a `--timeout` so a job never hangs.

Check `status` first and stop if `loggedIn` is false:

```bash
node cli.js status | grep -q '"loggedIn": true' || { echo "log in to instaddr first"; exit 1; }
```

## 10. Handle errors

| You see | Do this |
| --- | --- |
| `Cannot reach http://127.0.0.1:8801` | Start it with `npm start` |
| `loggedIn: false` | Log in again in the Chrome window |
| `408` from `otp` or `wait` | Nothing arrived. Retry with a longer timeout, or check the service sent the mail |
| `taken: true` | Use the next name |
| `Cloudflare check` | Open the Chrome window and let the page load once |
| `403 Blocked` | The request came from another website or another host name. Call it from your script, not from a web page |

## 11. Safety

- Keep the server on `127.0.0.1`. If you must open it to your network (`HOST=0.0.0.0`), make an API key first.
- Do not commit `.data.json` or `.chrome-profile`. They hold your login and keys. Both are in `.gitignore`.
- Use throwaway mail for your own accounts and testing. Do not use it to get around another service's rules.
