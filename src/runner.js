import { EventEmitter } from 'events';
import { spawn } from 'child_process';
import readline from 'readline';
import process from 'process';
import { sanitizeLogLine } from './ansi.js';

function pad2(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatTime(date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function killProcessTree(child, signal) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      killer.on('error', () => {
        try {
          child.kill(signal);
        } catch {}
      });
    } catch {
      try {
        child.kill(signal);
      } catch {}
    }
    return;
  }

  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {}
  }
}

export class TaskRunner extends EventEmitter {
  constructor(options) {
    super();
    const {
      pm,
      scriptNames,
      autoRestart = false,
      restartDelay = 1500,
      maxLinesPerTask = 3000,
      maxAllLines = 5000,
      cwd = process.cwd(),
      color = true,
    } = options;

    this.pm = pm;
    this.autoRestart = autoRestart;
    this.restartDelay = restartDelay;
    this.maxLinesPerTask = maxLinesPerTask;
    this.maxAllLines = maxAllLines;
    this.cwd = cwd;
    this.color = color;
    this.shuttingDown = false;
    this._restarting = new Set();
    this._shutdownPromise = null;

    this.tasks = scriptNames.map((name, id) => ({
      id,
      name,
      status: 'idle',
      pid: null,
      exitCode: null,
      signal: null,
      restarts: 0,
      child: null,
      restartTimer: null,
      killTimer: null,
      manualStop: false,
      logs: [],
      _stopWaiters: [],
    }));
    this.allLogs = [];
  }

  startAll() {
    for (let i = 0; i < this.tasks.length; i++) {
      this.startTask(i);
    }
  }

  _clearTimers(task) {
    if (task.restartTimer) {
      clearTimeout(task.restartTimer);
      task.restartTimer = null;
    }
    if (task.killTimer) {
      clearTimeout(task.killTimer);
      task.killTimer = null;
    }
  }

  _appendLog(index, text, stream) {
    const task = this.tasks[index];
    if (!task) return;
    const entry = {
      text,
      stream,
      time: formatTime(new Date()),
      taskName: task.name,
      taskIndex: index,
    };

    task.logs.push(entry);
    if (task.logs.length > this.maxLinesPerTask) {
      task.logs.splice(0, task.logs.length - this.maxLinesPerTask);
    }

    this.allLogs.push(entry);
    if (this.allLogs.length > this.maxAllLines) {
      this.allLogs.splice(0, this.allLogs.length - this.maxAllLines);
    }

    this.emit('log', index, entry);
  }

  appendSystemLog(index, text, stream = 'system') {
    this._appendLog(index, sanitizeLogLine(text), stream);
  }

  _resolveStopWaiters(task) {
    if (task._stopWaiters.length === 0) return;
    const waiters = task._stopWaiters.splice(0, task._stopWaiters.length);
    for (const resolve of waiters) {
      resolve();
    }
  }

  startTask(index) {
    const task = this.tasks[index];
    if (!task || this.shuttingDown || task.child) return;

    if (task.restartTimer) {
      clearTimeout(task.restartTimer);
      task.restartTimer = null;
    }

    task.manualStop = false;
    task.exitCode = null;
    task.signal = null;

    const args = this.pm === 'npm' ? ['run', task.name] : [task.name];
    const env = { ...process.env };
    if (this.color) {
      env.FORCE_COLOR = process.env.FORCE_COLOR || '1';
    }

    let child;
    try {
      child = spawn(this.pm, args, {
        shell: true,
        cwd: this.cwd,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      });
    } catch (err) {
      task.status = 'exited';
      this.appendSystemLog(index, `spawn failed ${err.message}`, 'stderr');
      this.emit('status', index, task);
      return;
    }

    task.child = child;
    task.pid = child.pid || null;
    task.status = 'running';
    this.emit('status', index, task);

    const interfaces = [];
    if (child.stdout) {
      const rlOut = readline.createInterface({ input: child.stdout });
      rlOut.on('line', line => {
        this._appendLog(index, sanitizeLogLine(line), 'stdout');
      });
      interfaces.push(rlOut);
    }
    if (child.stderr) {
      const rlErr = readline.createInterface({ input: child.stderr });
      rlErr.on('line', line => {
        this._appendLog(index, sanitizeLogLine(line), 'stderr');
      });
      interfaces.push(rlErr);
    }

    const closeInterfaces = () => {
      for (const rl of interfaces) {
        try {
          rl.close();
        } catch {}
      }
    };

    child.on('error', err => {
      if (task.child !== child) return;
      closeInterfaces();
      if (task.killTimer) {
        clearTimeout(task.killTimer);
        task.killTimer = null;
      }
      task.child = null;
      task.pid = null;
      task.status = 'exited';
      this.appendSystemLog(index, `process error ${err.message}`, 'stderr');
      this.emit('status', index, task);
      this._resolveStopWaiters(task);
    });

    child.on('exit', (code, signal) => {
      // 忽略已被新进程替换的旧子进程退出事件
      if (task.child !== child) return;
      closeInterfaces();
      if (task.killTimer) {
        clearTimeout(task.killTimer);
        task.killTimer = null;
      }

      task.child = null;
      task.pid = null;
      task.exitCode = code;
      task.signal = signal;

      const stoppedByUser = task.manualStop || this.shuttingDown;
      task.status = stoppedByUser ? 'stopped' : 'exited';

      const detail = signal ? `code ${code} signal ${signal}` : `code ${code}`;
      this.appendSystemLog(index, stoppedByUser ? `stopped (${detail})` : `exited with ${detail}`);
      this.emit('status', index, task);
      this._resolveStopWaiters(task);

      if (this.autoRestart && !stoppedByUser) {
        task.status = 'restarting';
        this.emit('status', index, task);
        task.restartTimer = setTimeout(() => {
          task.restartTimer = null;
          if (this.shuttingDown || task.manualStop) return;
          task.restarts += 1;
          this.appendSystemLog(index, `auto restarting #${task.restarts}`);
          this.startTask(index);
        }, this.restartDelay);
      }
    });
  }

  stopTask(index) {
    const task = this.tasks[index];
    if (!task) return Promise.resolve();

    task.manualStop = true;
    if (task.restartTimer) {
      clearTimeout(task.restartTimer);
      task.restartTimer = null;
    }

    if (!task.child) {
      if (task.status !== 'stopped') {
        task.status = 'stopped';
        this.emit('status', index, task);
      }
      return Promise.resolve();
    }

    const targetChild = task.child;
    return new Promise(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      task._stopWaiters.push(done);

      if (!task.killTimer) {
        killProcessTree(targetChild, 'SIGTERM');
        task.killTimer = setTimeout(() => {
          task.killTimer = null;
          if (task.child === targetChild) {
            killProcessTree(targetChild, 'SIGKILL');
          }
          const forceResolveTimer = setTimeout(() => {
            if (task.child === targetChild) {
              task.child = null;
              task.pid = null;
              task.status = 'stopped';
              this.emit('status', index, task);
            }
            this._resolveStopWaiters(task);
            done();
          }, 300);
          if (forceResolveTimer.unref) forceResolveTimer.unref();
        }, 2500);
        if (task.killTimer.unref) task.killTimer.unref();
      }
    });
  }

  async restartTask(index) {
    const task = this.tasks[index];
    if (!task || this.shuttingDown || this._restarting.has(index)) return;

    this._restarting.add(index);
    try {
      await this.stopTask(index);
      if (this.shuttingDown) return;
      task.manualStop = false;
      task.restarts += 1;
      this.appendSystemLog(index, `restarting #${task.restarts}`);
      this.startTask(index);
    } finally {
      this._restarting.delete(index);
    }
  }

  restartAll() {
    return Promise.all(this.tasks.map((_, index) => this.restartTask(index)));
  }

  toggleTask(index) {
    const task = this.tasks[index];
    if (!task || this.shuttingDown) return Promise.resolve();

    if (task.status === 'running' || task.status === 'restarting') {
      return this.stopTask(index);
    }

    task.manualStop = false;
    this.appendSystemLog(index, 'starting');
    this.startTask(index);
    return Promise.resolve();
  }

  clearLogs(index) {
    if (index === -1) {
      this.allLogs.length = 0;
    } else if (this.tasks[index]) {
      this.tasks[index].logs.length = 0;
    }
    this.emit('clear', index);
  }

  shutdown() {
    if (this._shutdownPromise) return this._shutdownPromise;

    this.shuttingDown = true;
    const stopAll = Promise.all(
      this.tasks.map((task, index) => {
        if (task.restartTimer) {
          clearTimeout(task.restartTimer);
          task.restartTimer = null;
        }
        return this.stopTask(index);
      })
    );

    let fallbackTimer = null;
    const fallback = new Promise(resolve => {
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        for (const task of this.tasks) {
          this._clearTimers(task);
          if (task.child) {
            killProcessTree(task.child, 'SIGKILL');
            task.child = null;
            task.pid = null;
          }
          this._resolveStopWaiters(task);
        }
        resolve();
      }, 2800);
      if (fallbackTimer.unref) fallbackTimer.unref();
    });

    this._shutdownPromise = Promise.race([stopAll, fallback]).then(() => {
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    });
    return this._shutdownPromise;
  }
}
