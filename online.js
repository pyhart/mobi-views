// npm run online  ->  starts the app on this computer and keeps it reachable from https://mobi-suite.pages.dev.
// No browser window is opened (add --open if you want one). If this computer is not connected to your database yet, it asks for your ID and password right here.
process.env.MOBI_RELAY = '1';
const { spawn } = require('child_process');
const port = process.env.PORT || 8799;
const open = process.argv.includes('--open');
(async () => {
  try { await require('./connect').connect(); } catch (e) { console.log(e.message); }
  require('./server');
  if (open) openPage();
})();
function openPage() {
setTimeout(() => {
  const url = `http://localhost:${port}`;
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
    else if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    else spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}, 1500);
}
