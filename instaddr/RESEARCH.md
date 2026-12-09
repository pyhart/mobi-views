# How InstAddr works (research notes)

These are my notes from taking InstAddr (`m.kuku.lu`, also called MailNow) apart. Everything here was read from the site's own pages and tested on my own account. It is written so you can rebuild any of it in another language.

## What the app really is

The Android app (`air.kukulive.mailnow`) is a WebView around `https://m.kuku.lu`. I put it through HTTP Toolkit expecting a hidden JSON API. There is none. The site is server-rendered PHP. Its JavaScript calls small endpoints and gets back short text answers, sometimes HTML.

Two things stop a plain script:

1. **Cloudflare.** A plain `curl` gets `403` with a "Just a moment" page. The site wants a real browser. I do not try to get around that. instaddr drives a real Chrome window and you log in yourself.
2. **Login cookies.** Every call needs your session.

## The three values that matter

| Name | Where it lives | Use |
| --- | --- | --- |
| `cookie_sessionhash` | cookie on `m.kuku.lu` | Which InstAddr account you are in. An anonymous visitor already has one |
| `cookie_csrf_token` | cookie | Copy its value into the `csrf_token_check` parameter of every call |
| `csrf_token_check` | query or form field | Must equal the cookie, or the call is refused |

Every call below is a `GET` with the query in the URL unless it says `POST`. Add `nopost=1` and `csrf_token_check=<cookie value>` to all of them.

## Answers are short text

Most answers start with a marker:

| Starts with | Means |
| --- | --- |
| `OK` or `OK:` | Worked. Anything after the colon is the result |
| `NG:` | Failed. The rest is a message, sometimes with HTML in it |
| `REQ:` | The site needs one more step (login only) |
| `OFFER:` | The name is not free, and it suggests another |
| `[OK]` | Appears inside a page that loaded with a valid session |

## Addresses

| What | Call | Answer |
| --- | --- | --- |
| Random address | `GET /index.php?action=addMailAddrByAuto&by_system=1&recaptcha_token=` | `OK:name@domain` |
| Random expiring address | `GET /index.php?action=addMailAddrByOnetime&by_system=1&recaptcha_token=` | `OK:name@domain` |
| Is a name free | `GET /index.php?action=checkNewMailUser&newdomain=<domain>&newuser=<name>` | `OK` free, `OFFER:...` taken or not allowed, `NG:...` invalid |
| Make a named address | `GET /index.php?action=addMailAddrByManual&by_system=1&t=<unix time>&newdomain=<domain>&newuser=<name>` | `OK:name@domain` |
| List addresses | `GET /index._addrlist.php` | HTML. Each address is a block `id="area_mail_<id>"` with `<span id="area_mailaddr_<id>">name@domain</span>` |
| Delete addresses | `GET /index._addrlist.php?action=delAddrList&num_list=<id>,<id>` | Page again |
| Domains for named addresses | `GET /` | The home page has `<input name="input_manualmaildomain" value="domain">` for each domain |

The web version sends an empty `recaptcha_token`. A created address can answer `OK:name@domain,,something`. Keep what comes before `,,`.

Name rules I found by trying: some domains reject some names, and the site answers with `OFFER:` in that case. A name that is already used on a domain gets `OFFER:` too. The two look the same, so treat both as "pick another".

## Mail

| What | Call | Answer |
| --- | --- | --- |
| List mail | `GET /recv._ajax.php?page=0` | HTML list, contains `[OK]` when logged in |
| Read one mail | `POST /smphone.app.recv.view.php` with `num=<id>&key=<key>&noscroll=1` | The mail as HTML |

In the list, each row calls `openMailData('<id>','<key>','from=...;to=...')`. That one call holds everything: the mail id, the key you need to open it, and the sender and recipient. The subject is in the first `<b><span>` after `area_mail_protect_<id>`. The date is the first part of the grey text under it, before the `|`.

The params string splits on both `;` and `&`. Values can be URL-encoded.

To find a code, strip scripts and styles from the mail HTML, turn it into plain text, then match `(?<![\w.])\d{4,8}(?![\w.])`. The lookarounds stop it from matching part of an IP address or a long number.

## Logging in to a named account

`POST /index.php` with the form fields:

| Field | Value |
| --- | --- |
| `action` | `checkLogin` |
| `number` | your InstAddr ID |
| `password` | your password |
| `confirmcode` | empty, or the 2-step code |
| `syncconfirm` | `yes` to move the mailboxes of the account you are leaving into this one, `no` to leave them |
| `nopost` | `1` |
| `csrf_token_check` | the cookie value |

Answers:

| Answer | Meaning |
| --- | --- |
| `OK:<hash>` | Logged in. Set the cookie `cookie_sessionhash` to that hash (domain `m.kuku.lu`, path `/`, secure), then reload |
| `REQ:SYNC_CONFIRM` | It wants you to choose about moving mailboxes. Send again with `syncconfirm` set |
| `REQ:2FA_AUTH_MAIL` | A code was emailed to your recovery address |
| `REQ:2FA_AUTH_OTP` | Enter the code from your authenticator app |
| `REQ:2FA_CODE_FAILED` | The code was wrong |
| `NG:...` | Wrong ID or password |

Log out with `GET /index.php?action=singleLogout&alldevice=`. The answer contains `UID=<hash>`, a fresh anonymous session. Set `cookie_sessionhash` to it and you are logged out and ready to log in to another account.

Why `syncconfirm=yes` matters: every anonymous visit starts an anonymous mailbox. If you create addresses before logging in, they sit in that anonymous account. Logging in with `yes` pulls them into your real account. That is how I keep all addresses in one InstAddr account.

## Doing it from outside the browser

You need your own cookies and a browser that Cloudflare accepts. The way that works without fighting anything is the one instaddr uses:

1. Start Chrome with `--remote-debugging-port=9333` and a separate profile folder.
2. Log in by hand in that window.
3. Connect to `http://127.0.0.1:9333/json` to find the page, open its WebSocket, and send `Runtime.evaluate` with `fetch(...)` inside it.

The `fetch` carries the page's own cookies and passes the same checks a person would. `browser.js` is about 100 lines and uses only Node 22's built-in `WebSocket`.

## Limits I noticed

- Mail is deleted after 30 days.
- Some domains are limited per account or per hour. The answer is the site's own message in `NG:`.
- A mail can take from a few seconds to a minute to arrive. `/api/otp` polls every 3 seconds.
- Some services refuse certain throwaway domains. Mobi, for example, answers "This email address is not supported" for `boxfi.uk`. Try another domain.
- The export feature in the app is paid. This project does not use it.

## What I did not do

I did not solve captchas, rotate fingerprints to dodge the bot check, or reuse someone else's cookies. If the site shows a check, you solve it in the Chrome window yourself.
