import process from 'process';
import { FG_CYAN, RESET } from './ansi.js';

const PLACEHOLDER_LOCALE_REGEX = /^(c|posix)(\.utf-?8)?$/i;

export function normalizeLocale(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed === 'zh' || trimmed.startsWith('zh-') || trimmed.startsWith('zh_')) {
    return 'zh';
  }
  if (trimmed === 'en' || trimmed.startsWith('en-') || trimmed.startsWith('en_')) {
    return 'en';
  }
  return null;
}

function pickFirstValidLocale(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const parts = raw.split(':');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || PLACEHOLDER_LOCALE_REGEX.test(trimmed)) continue;
    return trimmed;
  }
  return null;
}

/**
 * 按 POSIX 环境变量优先级检测系统语言 默认回退英文
 */
export function detectLocale(env = process.env) {
  const source = env || {};
  const candidates = [source.LC_ALL, source.LC_MESSAGES, source.LANG, source.LANGUAGE];

  for (const candidate of candidates) {
    const valid = pickFirstValidLocale(candidate);
    if (valid) {
      return valid.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }
  }

  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (intlLocale && intlLocale.toLowerCase().startsWith('zh')) {
      return 'zh';
    }
  } catch {}

  return 'en';
}

const MESSAGES = {
  zh: {
    tasksTitle: '任务',
    allTab: '全部',
    allTasksTitle: '全部任务',
    runningSummary: (running, total) => `${running}/${total} 运行中`,
    statusRunning: '运行中',
    statusRestarting: '重启中',
    statusStopped: '已停止',
    statusExited: '已退出',
    statusIdle: '未启动',
    followBadge: '[追尾]',
    pausedBadge: percent => `[暂停 ${percent}%]`,
    restartsLabel: n => `重启:${n}`,
    noLogs: '暂无日志输出',
    windowTooSmall: '终端窗口过小 请放大窗口',
    stoppingAll: '正在停止所有进程...',
    restartingAll: '正在重启全部任务',
    restartingTask: name => `正在重启 ${name}`,
    selectTaskToToggle: '请先选中具体任务再执行启停',
    stoppingTask: name => `正在停止 ${name}`,
    startingTask: name => `正在启动 ${name}`,
    clearedLogs: label => `已清空 ${label} 日志`,
    switchedLang: '已切换为中文界面',
    selectModeHeader: (label, scrollInfo) =>
      ` [选择模式 · ${label}] 可直接鼠标拖选复制 | ${scrollInfo} | y 复制本屏 | Y 复制全部 | v/Esc 返回`,
    enteredSelectMode: '已进入选择模式 可直接用鼠标拖选复制',
    exitedSelectMode: '已返回分栏模式',
    copiedLines: count => `已复制当前视口 ${count} 行日志`,
    copiedAllLines: count => `已复制全部 ${count} 行日志`,
    copiedSelection: chars => `已复制选中内容 (${chars} 字符)`,
    nothingToCopy: '当前没有可复制的日志',
    copyFailed: '复制到剪贴板失败',
    helpBar: ` ${FG_CYAN}↑/↓${RESET} 切标签 ${FG_CYAN}u/d${RESET} 滚 ${FG_CYAN}f${RESET} 追尾 ${FG_CYAN}v${RESET} 选中 ${FG_CYAN}y${RESET} 复制 ${FG_CYAN}r${RESET} 重启 ${FG_CYAN}x${RESET} 启停 ${FG_CYAN}c${RESET} 清 ${FG_CYAN}l${RESET} EN ${FG_CYAN}q${RESET} 退`,
    helpBarAscii: ` ${FG_CYAN}Up/Dn${RESET} 切标签 ${FG_CYAN}u/d${RESET} 滚 ${FG_CYAN}f${RESET} 追尾 ${FG_CYAN}v${RESET} 选中 ${FG_CYAN}y${RESET} 复制 ${FG_CYAN}r${RESET} 重启 ${FG_CYAN}x${RESET} 启停 ${FG_CYAN}c${RESET} 清 ${FG_CYAN}l${RESET} EN ${FG_CYAN}q${RESET} 退`,
    cliHelp: `Usage: runallx [options] <npm|yarn|pnpm> <script1> [script2 ...]

Options:
  --plain, --no-tui          使用纯文本前缀流输出 禁用 TUI
  --tui                      强制启用 TUI 界面
  --restart, --auto-restart  任务退出后延迟 1.5s 自动重启
  --lang <zh|en>             指定界面语言 默认自动检测系统语言
  -v, --version              显示版本号
  -h, --help                 显示帮助信息

TUI 快捷键:
  ↑/↓ j/k Tab 0-9            切换左侧任务标签
  u / d                      平滑步进滚动日志 (3 行)
  Ctrl+U/D PgUp/PgDn g/G f   半页/整页滚动 跳至顶/底部追尾
  v / m                      切换无边框纯日志选择模式 释放鼠标支持拖选
  y / Y                      复制当前视口日志 / 复制当前标签全部日志
  r / R                      重启当前任务 / 重启全部任务
  x                          停止或启动当前任务
  c                          清空当前视图日志
  l                          切换中文 / 英文界面
  q / Ctrl+C                 停止全部进程并退出`,
  },
  en: {
    tasksTitle: 'Tasks',
    allTab: 'All',
    allTasksTitle: 'All Tasks',
    runningSummary: (running, total) => `${running}/${total} running`,
    statusRunning: 'running',
    statusRestarting: 'restarting',
    statusStopped: 'stopped',
    statusExited: 'exited',
    statusIdle: 'idle',
    followBadge: '[FOLLOW]',
    pausedBadge: percent => `[PAUSED ${percent}%]`,
    restartsLabel: n => `restarts:${n}`,
    noLogs: 'No logs yet',
    windowTooSmall: 'Terminal too small Please resize',
    stoppingAll: 'Stopping all processes...',
    restartingAll: 'Restarting all tasks',
    restartingTask: name => `Restarting ${name}`,
    selectTaskToToggle: 'Select a specific task to start/stop',
    stoppingTask: name => `Stopping ${name}`,
    startingTask: name => `Starting ${name}`,
    clearedLogs: label => `Cleared ${label} logs`,
    switchedLang: 'Switched to English UI',
    selectModeHeader: (label, scrollInfo) =>
      ` [SELECT · ${label}] Drag to select text | ${scrollInfo} | y Copy view | Y Copy all | v/Esc Back`,
    enteredSelectMode: 'Select mode active drag mouse to copy',
    exitedSelectMode: 'Returned to split view',
    copiedLines: count => `Copied ${count} visible lines`,
    copiedAllLines: count => `Copied all ${count} lines`,
    copiedSelection: chars => `Copied selection (${chars} chars)`,
    nothingToCopy: 'No logs to copy',
    copyFailed: 'Failed to copy to clipboard',
    helpBar: ` ${FG_CYAN}↑/↓${RESET} Tab ${FG_CYAN}u/d${RESET} Scr ${FG_CYAN}f${RESET} Fol ${FG_CYAN}v${RESET} Sel ${FG_CYAN}y${RESET} Copy ${FG_CYAN}r${RESET} Rst ${FG_CYAN}x${RESET} Tog ${FG_CYAN}c${RESET} Clr ${FG_CYAN}l${RESET} 中文 ${FG_CYAN}q${RESET} Quit`,
    helpBarAscii: ` ${FG_CYAN}Up/Dn${RESET} Tab ${FG_CYAN}u/d${RESET} Scr ${FG_CYAN}f${RESET} Fol ${FG_CYAN}v${RESET} Sel ${FG_CYAN}y${RESET} Copy ${FG_CYAN}r${RESET} Rst ${FG_CYAN}x${RESET} Tog ${FG_CYAN}c${RESET} Clr ${FG_CYAN}l${RESET} 中文 ${FG_CYAN}q${RESET} Quit`,
    cliHelp: `Usage: runallx [options] <npm|yarn|pnpm> <script1> [script2 ...]

Options:
  --plain, --no-tui          Use plain prefixed stream output disable TUI
  --tui                      Force TUI mode
  --restart, --auto-restart  Auto restart exited tasks after 1.5s
  --lang <zh|en>             Set UI language defaults to system locale
  -v, --version              Show version number
  -h, --help                 Show help message

TUI Shortcuts:
  ↑/↓ j/k Tab 0-9            Switch task tab
  u / d                      Smooth step scroll logs (3 lines)
  Ctrl+U/D PgUp/PgDn g/G f   Half/full page scroll jump top/bottom follow
  v / m                      Toggle borderless select mode for mouse drag copy
  y / Y                      Copy visible logs / Copy all logs in current tab
  r / R                      Restart current task / Restart all tasks
  x                          Stop or start current task
  c                          Clear current view logs
  l                          Toggle Chinese / English UI
  q / Ctrl+C                 Stop all processes and exit`,
  },
};

export function getMessages(locale) {
  return locale === 'zh' ? MESSAGES.zh : MESSAGES.en;
}
