#!/usr/bin/env node
// Manage mobi-views licenses. Only licenses with product "mobi-views" are ever listed or changed.
//   node license-admin.js create "Owner name" [days]     make a key (no days = lifetime)
//   node license-admin.js list
//   node license-admin.js reset <key>                    unlock it from the computer it is bound to
//   node license-admin.js off <key> | on <key>           turn a key off or back on
//   node license-admin.js delete <key>
const { v4: _ } = { v4: () => require('crypto').randomUUID() };
const license = require('./license');

const [cmd, a, b] = process.argv.slice(2);

(async () => {
  const d = await license.db();
  const L = d.collection('licenses');
  const mine = (key) => L.findOne({ key: String(key || '').trim(), product: license.PRODUCT });
  const log = (id, action, details = {}) => d.collection('logs').insertOne({ licenseId: id, action, details, timestamp: new Date() });

  if (cmd === 'create') {
    const owner = a || 'Owner';
    const doc = { key: _(), owner, type: 'standard', product: license.PRODUCT, isActive: true, createdAt: new Date(), hwid: null, metadata: {} };
    if (b) doc.expiresAt = new Date(Date.now() + Number(b) * 864e5);
    const r = await L.insertOne(doc);
    await log(r.insertedId, 'CREATE', { owner, product: license.PRODUCT });
    console.log(`Created for ${owner} (${doc.expiresAt ? 'expires ' + doc.expiresAt.toISOString().slice(0, 10) : 'lifetime'}):\n\n  ${doc.key}\n`);
  } else if (cmd === 'list') {
    const rows = await L.find({ product: license.PRODUCT }).sort({ createdAt: -1 }).toArray();
    if (!rows.length) console.log('No mobi-views licenses yet.');
    for (const l of rows) console.log(`${l.key}  ${l.owner}  ${l.isActive ? 'on ' : 'OFF'}  ${l.expiresAt ? 'expires ' + new Date(l.expiresAt).toISOString().slice(0, 10) : 'lifetime'}  ${l.hwid ? 'bound to a PC' : 'unbound'}`);
  } else if (['reset', 'off', 'on', 'delete'].includes(cmd)) {
    const l = await mine(a);
    if (!l) throw new Error('No mobi-views license with that key.');
    if (cmd === 'reset') await L.updateOne({ _id: l._id }, { $unset: { hwid: '' } });
    if (cmd === 'off') await L.updateOne({ _id: l._id }, { $set: { isActive: false } });
    if (cmd === 'on') await L.updateOne({ _id: l._id }, { $set: { isActive: true } });
    if (cmd === 'delete') {
      await d.collection('mobi_data').deleteMany({ licenseId: String(l._id) });
      await L.deleteOne({ _id: l._id });
    }
    await log(l._id, cmd.toUpperCase());
    console.log(`${cmd}: done`);
  } else {
    console.log(fs_help());
  }
})().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });

function fs_help() {
  return require('fs').readFileSync(__filename, 'utf8').split('\n').slice(1, 8).map((l) => l.replace(/^\/\/ ?/, '')).join('\n');
}
