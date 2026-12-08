// npm run online  ->  starts the app on this computer, keeps it reachable from https://mobi-suite.pages.dev,
// and opens the page. The first time on a new computer, type your app ID and password once.
process.env.MOBI_RELAY = '1';
const { spawn } = require('child_process');
const port = process.env.PORT || 8799;
require('./server');
setTimeout(() => {
  const url = `http://localhost:${port}`;
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    else spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}, 1500);
