import { spawn } from 'child_process';
import process from 'process';

export function buildOsc52Sequence(text) {
  const encoded = Buffer.from(String(text || ''), 'utf8').toString('base64');
  return `\x1b]52;c;${encoded}\x07`;
}

function runClipboardCommand(cmd, args, text, timeoutMs = 2000) {
  return new Promise(resolve => {
    let settled = false;
    let timer = null;

    const finish = ok => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(ok);
    };

    let child;
    try {
      child = spawn(cmd, args, {
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
      });
    } catch {
      finish(false);
      return;
    }

    timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {}
      finish(false);
    }, timeoutMs);
    if (timer.unref) timer.unref();

    child.on('error', () => finish(false));
    child.on('close', code => finish(code === 0));

    if (child.stdin) {
      child.stdin.on('error', () => {});
      try {
        child.stdin.end(text, 'utf8');
      } catch {
        finish(false);
      }
    } else {
      finish(false);
    }
  });
}

function getPlatformCommands() {
  if (process.platform === 'darwin') {
    return [['pbcopy', [], 2000]];
  }
  if (process.platform === 'win32') {
    return [
      [
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[Console]::InputEncoding=[System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())',
        ],
        4000,
      ],
      ['clip', [], 2000],
    ];
  }
  return [
    ['wl-copy', [], 2000],
    ['xclip', ['-selection', 'clipboard'], 2000],
    ['xsel', ['--clipboard', '--input'], 2000],
  ];
}

/**
 * 写入文本到系统剪贴板 原生命令不可用时回退 OSC52 终端序列
 */
export async function copyToClipboard(text, options = {}) {
  const content = String(text || '');
  const commands = getPlatformCommands();

  for (const [cmd, args, timeoutMs] of commands) {
    const ok = await runClipboardCommand(cmd, args, content, timeoutMs);
    if (ok) {
      return { ok: true, method: cmd };
    }
  }

  if (options.stdout && typeof options.stdout.write === 'function') {
    try {
      options.stdout.write(buildOsc52Sequence(content));
      return { ok: true, method: 'osc52' };
    } catch {}
  }

  return { ok: false, method: 'none' };
}
