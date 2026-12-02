# mobi-views

A small web app that sends views to a MangaToon book, from a clean page in your browser. You search a book, pick how many views, press Start, and watch the progress ring fill up.

It started as a terminal script. Then I wanted something nicer to look at, so it grew a proper page with a profile, a history, settings, and a dark mode. It also works on a phone.

MangaToon signs every API call, so you can't just point `curl` at their server. The signing is already rebuilt in plain Node inside `mt.js`, so this app can log in, search, and read pages like the real app does. It's for your own account and your own learning.

## What you need

Just [Node.js](https://nodejs.org) 18 or newer. No `npm install`, no dependencies, nothing to set up.

## Run it

```bash
git clone https://github.com/pyhart/mobi-views.git
cd mobi-views
npm start
```

You will see:

```
mobi-views running on http://localhost:8799
```

Now open **http://localhost:8799** in your browser. That's it.

Want to open it on your phone? Put the phone on the same Wi-Fi, find your computer's IP address, and open `http://YOUR-PC-IP:8799` on the phone.

Different port? Set `PORT` first:

```bash
PORT=3000 npm start             # Mac / Linux
$env:PORT = "3000"; npm start   # Windows PowerShell
```

## Install it as an app (PWA)

The page can be installed like a normal app, with its own icon and no browser bar.

- **Computer (Chrome or Edge):** open http://localhost:8799 and click the install icon in the address bar, or go to **Settings > App > Install Mobi Views**.
- **Android:** open the page in Chrome, then menu > **Install app**.
- **iPhone:** open it in Safari, tap Share, then **Add to Home Screen**.

Once installed, the app screen opens fast and still loads without internet. Running views of course still needs internet.

One catch: browsers only allow installing on `localhost` or an `https` address. If you open the page on your phone with plain `http://YOUR-PC-IP:8799`, the page works but the install option is hidden.

## How to use it

1. **Sign in.** Use your MangaToon email and password. There are two other ways too: **Register** makes a new account with an email code, and **Token** lets you paste an `access_token` you already have.
2. **Search a book.** Type a title and tap the one you want. If you already know the episode id, tap "Use episode ID" and type it instead.
3. **Pick a speed.** Light, Standard, Fast or Turbo. Or type your own numbers for *Views* and *Concurrency*. Concurrency means how many requests run at the same time.
4. **Press Start.** It starts right away. The ring shows progress, and you can see how many views were delivered, how many failed, and the speed per second. Press **Stop** any time.

The tabs at the top (or the bottom bar on a phone):

- **Dashboard**: the page above.
- **History**: every run you did, with the result and how long it took.
- **Settings**: light or dark theme, how many times to retry a failed view, your default numbers, and a notification when a run ends.
- **Profile**: your name, email, user ID, and a hidden version of your token. You can sign out here.

## Why do fewer views fail now?

Each view is one request. Requests fail sometimes: the network drops, or the server is busy. So the app does three things:

- **It retries.** A failed view tries again (4 times by default, you can change it in Settings) and waits a little longer each time.
- **It slows down by itself.** If the server starts saying "too busy", the app sends fewer requests at once. When the server is calm again, it speeds back up.
- **It checks first.** Before a run, it sends one test request. If your login or the episode id is wrong, you get the real reason straight away, instead of 500 failed views.

That test request counts as one view.

## If you see "Access has been restricted"

If you get this message:

```
Monitoring has detected excessive request frequency. Access has been restricted!
```

That is **MangaToon's server** talking, not this app. It means their system saw too many requests from your account and blocked it. When the app sees this, it stops the run so it doesn't make things worse.

What helps:

- Wait a while and try a small run first, like 10 views.
- Use smaller runs and lower concurrency.
- Use a separate account for this. MangaToon only allows one active login per account, so using it here can log your phone app out.

## Use it from the terminal

There is also a command-line version:

```bash
npm run cli
```

It asks you to sign in, then you search a book and choose the numbers. You can also skip the questions:

```bash
node cli.js --episode 884700 --views 100 --processes 20
```

## Files

| File | What it does |
| --- | --- |
| `server.js` | The web server and the `/api/...` routes |
| `mt.js` | Talks to MangaToon: signing, login, search, read |
| `runner.js` | Splits a run across your CPU cores |
| `worker.js` | Does the actual requests: retries and auto speed |
| `cli.js` | The terminal version |
| `public/` | The page you see: HTML, CSS, JS and the logo |
| `public/sw.js` | Makes the page work as an installable app (PWA) |

## Good to know

- Your login is saved in `.session.json` and your runs in `.history.json`. Both stay on your computer and are in `.gitignore`, so they never get uploaded.
- It talks to `api.itoon.org` by default, because the older `sg.mangatoon.mobi` server was returning errors. To use another host, set `MT_HOST` before `npm start`.
- It needs Node 18+. That's the only requirement.

## A note

Use your own account, keep the numbers reasonable, and don't use this to bother anyone. It's here for learning how the app works.
