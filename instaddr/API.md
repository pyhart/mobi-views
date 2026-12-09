# instaddr API

This is the local API that `server.js` serves on `http://127.0.0.1:8801`. Everything is JSON. Every call runs inside your logged-in Chrome window, so Chrome has to be open and logged in first (`GET /api/status` tells you).

## Rules for every call

- **Only your computer.** The server listens on `127.0.0.1`. A request from another website in your browser, or one with a strange `Host` header, gets `403 {"error":"Blocked: cross-site request"}`.
- **API keys.** With no keys the API is open to your computer. After you make one key, every call from outside the web page must send `Authorization: Bearer ia_...` (or `X-Api-Key: ia_...`), or it gets `401`.
- **Errors** look like `{"error":"text"}` with a status of `400`, `401`, `403`, `408` or `500`.

## Browser and account

| Call | Body | Answer |
| --- | --- | --- |
| `GET /api/status` | none | `{"chrome":true,"loggedIn":true,"url":"..."}`. `loggedIn` is false when the session ended |
| `GET /api/account` | none | `{"id":"...","password":"...","recovery":"","twofa":""}`. The account in use right now. Anonymous accounts have an ID and password too |
| `POST /api/open` | none | Opens the Chrome window. `{"ok":true}` |
| `POST /api/login` | `id`, `password`, optional `confirmcode`, `remember`, `sync` | `200 {"ok":true}` when in. `202 {"ok":false,"need":"2fa","message":"..."}` when a code is needed. `202 {"ok":false,"need":"sync"}` if the site asks you to choose about moving mailboxes (send again with `sync` set). A wrong password gives `500` with the site's message |
| `POST /api/logout` | none | `{"ok":true}`. The site gives you a new anonymous session, so you can log in to another account |
| `GET /api/saved` | none | `{"saved":[{"id":"..."}]}`. Passwords are never returned |
| `DELETE /api/saved/<id>` | none | Forget a saved account |

`remember: true` keeps the ID and password in `.data.json` on your computer (gitignored). After that, `POST /api/login` with only the `id` uses the saved password, which gives one-call switching.

`sync` is `yes` or `no` and defaults to `yes`. It makes the site move the mailboxes of the account you were in into the account you log in to, so all your addresses end up in one InstAddr account. Use `"sync":"no"` to leave them where they are.

Two-step login: the first call answers `need: "2fa"`. Send the same call again with `confirmcode` set to the code from your recovery email or authenticator.

## Domains and addresses

| Call | Body or query | Answer |
| --- | --- | --- |
| `GET /api/domains` | none | `{"domains":["boxfi.uk","haren.uk",...]}`. The domains you can use for a named address |
| `GET /api/addresses` | none | `{"addresses":[{"id":"41a9...","address":"name@domain"}]}` |
| `POST /api/addresses` | `mode`, `count`, `user`, `domain` | `{"created":[{"address":"...","mode":"auto"}],"errors":[],"taken":false}` |
| `DELETE /api/addresses` | `{"ids":["41a9..."]}` | `{"ok":true}` |

Create modes:

- `auto`: a random address. `count` is 1 to 20.
- `onetime`: a random address that expires on its own.
- `manual`: you choose. Send `user` and `domain`.

If a named address is not free, you get status `400` with `"taken": true` and the site's message in `errors`. That is the signal to try the next name. If you ask for several addresses and only some work, you get `200` with both `created` and `errors`.

## Mail

| Call | Query | Answer |
| --- | --- | --- |
| `GET /api/mails` | `address`, `page`, `markSeen=1` | `{"page":0,"count":2,"hasMore":false,"mails":[{id,key,from,to,subject,unread,received,isNew}]}` |
| `GET /api/mails/<id>` | `key` (required), `html=1` | `{"id","text","links":[...],"codes":["0677"]}`. `html=1` adds the raw page |

`key` comes with each mail in the list. You need both `id` and `key` to read a mail. `isNew` is true until you list with `markSeen=1`, so a script can ask for only what it has not seen.

`codes` are runs of 4 to 8 digits that are not part of a longer word or a number with dots, so `0677` counts and `10.0.0.1` does not.

## Waiting for mail

| Call | Query | Answer |
| --- | --- | --- |
| `GET /api/wait` | `address`, `timeout` (up to 300, default 60), `read=0` | The next new mail: `{"mail":{...},"content":{text,links,codes}}`. `408` if none arrives |
| `GET /api/otp` | `address`, `timeout` (up to 300, default 90), `from`, `digits` | `{"otp":"0677","codes":["0677"],"from":"...","subject":"...","id":"..."}`. `408` if no code arrives |

Both only count mail that arrives after the call starts. That is why the order in your script matters: **start waiting first, then trigger the email**.

`from` is a word that must appear in the sender or the subject, for example `mangatoon`. `digits` keeps only codes of that length.

## API keys

| Call | Body | Answer |
| --- | --- | --- |
| `GET /api/keys` | none | `{"keys":[{id,name,created,lastUsed,preview}]}`. The key itself is never shown again |
| `POST /api/keys` | `{"name":"my script"}` | `{"id","name","key":"ia_..."}`. Copy the key now |
| `DELETE /api/keys/<id>` | none | `{"ok":true}` |

Only a SHA-256 hash of each key is stored.

## Status codes

| Code | Meaning |
| --- | --- |
| `200` | Worked |
| `202` | Login needs one more step (`need` tells you which) |
| `400` | Bad input, or a name that is taken |
| `401` | A key is needed or it is wrong |
| `403` | Blocked as a cross-site or wrong-host request |
| `408` | Nothing arrived before the timeout |
| `500` | The site said no, or Chrome is not open. The message says why |
