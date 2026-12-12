const { EventEmitter } = require('events');
const { fork } = require('child_process');
const os = require('os');
const path = require('path');

const CORES =
  (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length) || 4;

class ViewRunner extends EventEmitter {
  constructor() {
    super();
    this.children = [];
    this.state = {
      running: false,
      episodeId: '',
      novel: null,
      total: 0,
      processes: 0,
      osProcesses: 0,
      cores: CORES,
      done: 0,
      ok: 0,
      fail: 0,
      retried: 0,
      blocked: false,
      proxies: 0,
      proxyMode: '',
      proxySwitches: 0,
      startedAt: 0,
      endedAt: 0,
      workers: []
    };
  }

  getState() {
    const s = this.state;
    const now = s.running ? Date.now() : (s.endedAt || Date.now());
    const elapsedMs = s.startedAt ? Math.max(1, now - s.startedAt) : 0;
    const rate = s.startedAt ? Number(((s.done * 1000) / elapsedMs).toFixed(1)) : 0;
    return {
      running: s.running,
      episodeId: s.episodeId,
      novel: s.novel,
      total: s.total,
      processes: s.processes,
      osProcesses: s.osProcesses,
      cores: CORES,
      done: s.done,
      ok: s.ok,
      fail: s.fail,
      retried: s.retried,
      blocked: s.blocked,
      proxies: s.proxies,
      proxyMode: s.proxyMode,
      proxySwitches: s.proxySwitches,
      elapsedMs: s.startedAt ? elapsedMs : 0,
      rate,
      workers: s.workers.map((w) => ({ ...w }))
    };
  }

  start({ token, episodeId, totalViews, processes, novel = null, retries = 4, proxy = null, kind = '' }) {
    if (this.state.running) {
      throw new Error('A run is already active');
    }
    const total = Math.max(1, Math.floor(Number(totalViews) || 0));
    const lanes = Math.max(1, Math.min(total, Math.floor(Number(processes) || 1)));
    const osCount = Math.max(1, Math.min(CORES, lanes));

    const baseViews = Math.floor(total / lanes);
    const remViews = total % lanes;
    const baseLanes = Math.floor(lanes / osCount);
    const remLanes = lanes % osCount;

    const workers = [];
    let laneCursor = 0;
    for (let i = 0; i < osCount; i++) {
      const procLanes = baseLanes + (i < remLanes ? 1 : 0);
      let procViews = 0;
      for (let j = 0; j < procLanes; j++) {
        procViews += baseViews + (laneCursor < remViews ? 1 : 0);
        laneCursor++;
      }
      workers.push({
        id: i + 1,
        lanes: procLanes,
        target: procViews,
        done: 0,
        ok: 0,
        fail: 0,
        status: 'running'
      });
    }

    this.state = {
      running: true,
      episodeId: String(episodeId),
      novel,
      total,
      processes: lanes,
      osProcesses: osCount,
      cores: CORES,
      done: 0,
      ok: 0,
      fail: 0,
      retried: 0,
      blocked: false,
      proxies: proxy && Array.isArray(proxy.list) ? proxy.list.length : 0,
      proxyMode: proxy ? proxy.mode : '',
      proxySwitches: 0,
      startedAt: Date.now(),
      endedAt: 0,
      workers
    };

    let active = osCount;
    const workerPath = path.join(__dirname, 'worker.js');
    this.children = [];

    this.emit('start', this.getState());

    for (let i = 0; i < osCount; i++) {
      const w = workers[i];
      const child = fork(workerPath, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      this.children.push(child);

      let finished = false;
      const finishOne = () => {
        if (finished) return;
        finished = true;
        if (w.status === 'running') w.status = 'done';
        active--;
        if (active === 0) {
          this.state.running = false;
          this.state.endedAt = Date.now();
          this.children = [];
          this.emit('update', this.getState());
          this.emit('done', this.getState());
        } else {
          this.emit('update', this.getState());
        }
      };

      child.on('message', (msg) => {
        if (!msg) return;
        if (msg.type === 'tick') {
          const okCount = Number(msg.ok || 0);
          const failCount = Number(msg.fail || 0);
          const delta = okCount + failCount;
          w.done += delta;
          w.ok += okCount;
          w.fail += failCount;
          this.state.done += delta;
          this.state.ok += okCount;
          this.state.fail += failCount;
          this.state.retried += Number(msg.retried || 0);
          this.state.proxySwitches += Number(msg.switches || 0);
          if (msg.blocked && !this.state.blocked) {
            this.state.blocked = true;
            this.stop();
          }
          this.emit('update', this.getState());
        } else if (msg.type === 'done') {
          finishOne();
        }
      });

      child.on('exit', finishOne);
      child.send({
        type: 'start',
        id: w.id,
        token,
        episodeId: String(episodeId),
        count: w.target,
        lanes: w.lanes,
        retries,
        proxy,
        kind
      });
    }

    return this.getState();
  }

  stop() {
    if (!this.state.running) return this.getState();
    for (const w of this.state.workers) {
      if (w.status === 'running') w.status = 'stopping';
    }
    for (const child of this.children) {
      if (child.connected) child.send({ type: 'stop' });
    }
    const snapshot = this.children.slice();
    setTimeout(() => {
      for (const child of snapshot) {
        if (!child.killed) child.kill('SIGTERM');
      }
    }, 1500).unref();
    this.emit('update', this.getState());
    return this.getState();
  }
}

module.exports = { ViewRunner, CORES };
