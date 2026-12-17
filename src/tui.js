import process from 'process';
import {
  BEGIN_SYNC,
  BG_ACCENT,
  BG_SELECT,
  BOLD,
  CLEAR_SCREEN,
  DIM,
  DISABLE_MOUSE,
  DISABLE_WRAP,
  ENABLE_MOUSE,
  ENABLE_WRAP,
  END_SYNC,
  ENTER_ALT_SCREEN,
  EXIT_ALT_SCREEN,
  FG_BLUE,
  FG_BRIGHT_CYAN,
  FG_CYAN,
  FG_GRAY,
  FG_GREEN,
  FG_MAGENTA,
  FG_RED,
  FG_WHITE,
  FG_YELLOW,
  HIDE_CURSOR,
  RESET,
  SHOW_CURSOR,
  highlightAnsiRange,
  moveTo,
  padRightAnsi,
  slicePlainByColumns,
  stripAnsi,
  truncateAnsi,
  visibleWidth,
  wrapAnsi,
} from './ansi.js';
import { detectLocale, getMessages, normalizeLocale } from './i18n.js';
import { copyToClipboard } from './clipboard.js';

const TASK_COLORS = [
  FG_CYAN,
  FG_GREEN,
  FG_YELLOW,
  FG_MAGENTA,
  FG_BLUE,
  FG_BRIGHT_CYAN,
];

const SGR_MOUSE_REGEX = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/;
const CSI_KEY_REGEX = /^\x1b\[[0-9;]*[A-Za-z~]/;
const SS3_KEY_REGEX = /^\x1bO[A-Za-z]/;

export class TuiApp {
  constructor(runner, options = {}) {
    this.runner = runner;
    this.stdin = options.stdin || process.stdin;
    this.stdout = options.stdout || process.stdout;
    this.onExit = typeof options.onExit === 'function' ? options.onExit : null;
    this.bindProcessHooks = options.bindProcessHooks !== false;
    this.locale = normalizeLocale(options.locale) || detectLocale();
    this.copyFn = typeof options.copyFn === 'function' ? options.copyFn : copyToClipboard;
    this.platform = options.platform || process.platform;
    this.env = options.env || process.env;

    const isWindows = this.platform === 'win32';
    const isModernWinTerm = Boolean(
      this.env.WT_SESSION ||
        this.env.TERM_PROGRAM ||
        this.env.ConEmuPID ||
        this.env.TERM === 'xterm-256color'
    );
    this.useAsciiIcons = isWindows;
    this.useAsciiBorders = isWindows && !isModernWinTerm;
    this.reserveBottomRow = isWindows && !isModernWinTerm;
    this.glyphs = {
      running: this.useAsciiIcons ? '*' : '●',
      restarting: this.useAsciiIcons ? '~' : '↻',
      error: this.useAsciiIcons ? 'x' : '✕',
      stopped: this.useAsciiIcons ? '-' : '○',
      all: this.useAsciiIcons ? '@' : '◈',
      stderrBar: this.useAsciiBorders ? '|' : '│',
      ellipsis: this.useAsciiIcons ? '...' : '…',
      thumb: this.useAsciiBorders ? '#' : '┃',
      topLeft: this.useAsciiBorders ? '+' : '┌',
      topMid: this.useAsciiBorders ? '+' : '┬',
      topRight: this.useAsciiBorders ? '+' : '┐',
      midLeft: this.useAsciiBorders ? '+' : '├',
      midCross: this.useAsciiBorders ? '+' : '┼',
      midRight: this.useAsciiBorders ? '+' : '┤',
      botLeft: this.useAsciiBorders ? '+' : '└',
      botMid: this.useAsciiBorders ? '+' : '┴',
      botRight: this.useAsciiBorders ? '+' : '┘',
      horiz: this.useAsciiBorders ? '-' : '─',
      vert: this.useAsciiBorders ? '|' : '│',
    };

    this.selectMode = false;
    this._lastVisibleEntries = [];
    this.selectingText = false;
    this.selectionMoved = false;
    this.selection = null;
    this.lastClickInfo = { time: 0, line: -1, col: -1 };
    this._viewportStartLine = 0;
    this._viewportTotalLines = 0;
    this.tabIndex = 0;
    this.sidebarScroll = 0;
    this.tabStates = [];
    for (let i = 0; i <= runner.tasks.length; i++) {
      this.tabStates.push({
        scrollOffset: 0,
        targetOffset: 0,
        follow: true,
        unread: 0,
        hasError: false,
      });
    }

    this.toastText = '';
    this.toastTimer = null;
    this.renderTimer = null;
    this.scrollAnimTimer = null;
    this.lastRenderAt = 0;
    this.lastWheelAt = 0;
    this.draggingScrollbar = false;
    this.dragGrabOffset = 0;
    this.lastScrollbar = {
      col: 0,
      topRow: 4,
      height: 1,
      thumbTop: 0,
      thumbHeight: 0,
      maxOffset: 0,
      scrollable: false,
    };
    this.started = false;
    this.cleanedUp = false;
    this.exiting = false;
    this.lastLayout = {
      cols: 80,
      rows: 24,
      sidebarWidth: 20,
      logWidth: 57,
      logTextWidth: 56,
      logLeftCol: 23,
      scrollbarCol: 80,
      bodyHeight: 18,
    };

    this._onLog = this._handleLog.bind(this);
    this._onStatus = this._handleStatus.bind(this);
    this._onClear = this._handleClear.bind(this);
    this._onResize = () => {
      this._clearSelectionState();
      this.scheduleRender();
    };
    this._onData = chunk => this._handleInput(chunk);
    this._onSignal = () => {
      this.quit();
    };
    this._onProcessExit = () => {
      this.cleanup();
    };
    this._onFatalError = err => {
      this.cleanup();
      console.error(err);
      process.exit(1);
    };
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.cleanedUp = false;

    this.runner.on('log', this._onLog);
    this.runner.on('status', this._onStatus);
    this.runner.on('clear', this._onClear);

    this.stdout.on('resize', this._onResize);
    this.stdin.on('data', this._onData);

    if (this.bindProcessHooks) {
      process.on('SIGINT', this._onSignal);
      process.on('SIGTERM', this._onSignal);
      process.on('exit', this._onProcessExit);
      process.on('uncaughtException', this._onFatalError);
      process.on('unhandledRejection', this._onFatalError);
    }

    if (this.stdin.isTTY && typeof this.stdin.setRawMode === 'function') {
      try {
        this.stdin.setRawMode(true);
      } catch {}
    }
    if (typeof this.stdin.setEncoding === 'function') {
      this.stdin.setEncoding('utf8');
    }
    if (typeof this.stdin.resume === 'function') {
      this.stdin.resume();
    }

    this.stdout.write(
      `${ENTER_ALT_SCREEN}${HIDE_CURSOR}${DISABLE_WRAP}${ENABLE_MOUSE}${CLEAR_SCREEN}`
    );
    this.render();
  }

  cleanup() {
    if (this.cleanedUp) return;
    this.cleanedUp = true;

    if (this.renderTimer) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }
    this._stopScrollAnim();
    this.draggingScrollbar = false;
    this._clearSelectionState();
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    this.runner.off('log', this._onLog);
    this.runner.off('status', this._onStatus);
    this.runner.off('clear', this._onClear);

    this.stdout.off('resize', this._onResize);
    this.stdin.off('data', this._onData);

    if (this.bindProcessHooks) {
      process.off('SIGINT', this._onSignal);
      process.off('SIGTERM', this._onSignal);
      process.off('exit', this._onProcessExit);
      process.off('uncaughtException', this._onFatalError);
      process.off('unhandledRejection', this._onFatalError);
    }

    try {
      this.stdout.write(
        `${DISABLE_MOUSE}${ENABLE_WRAP}${SHOW_CURSOR}${EXIT_ALT_SCREEN}${RESET}`
      );
    } catch {}

    if (this.stdin.isTTY && typeof this.stdin.setRawMode === 'function') {
      try {
        this.stdin.setRawMode(false);
      } catch {}
    }
    if (typeof this.stdin.pause === 'function') {
      try {
        this.stdin.pause();
      } catch {}
    }
  }

  _t() {
    return getMessages(this.locale);
  }

  _clearSelectionState() {
    this.selectingText = false;
    this.selectionMoved = false;
    this.selection = null;
  }

  _getNormalizedSelection() {
    if (!this.selection || this.selection.tabIndex !== this.tabIndex) return null;
    const { anchor, focus } = this.selection;
    const forward =
      anchor.line < focus.line || (anchor.line === focus.line && anchor.col <= focus.col);
    const start = forward ? anchor : focus;
    const end = forward ? focus : anchor;
    return {
      startLine: start.line,
      startCol: start.col,
      endLine: end.line,
      endCol: end.col,
    };
  }

  _extractSelectionText(normSel) {
    if (!normSel) return '';
    const logs = this._getTabLogs(this.tabIndex);
    const showPrefix = this.tabIndex === 0;
    const width = this.lastLayout.logTextWidth;
    const parts = [];
    let cursor = 0;
    let prevEntryIndex = -1;
    let prevReachedEnd = false;

    for (let i = 0; i < logs.length; i++) {
      const wrapped = this._getWrappedLines(logs[i], width, showPrefix);
      const entryStart = cursor;
      const entryEnd = cursor + wrapped.length - 1;
      cursor += wrapped.length;

      if (entryEnd < normSel.startLine) continue;
      if (entryStart > normSel.endLine) break;

      for (let j = 0; j < wrapped.length; j++) {
        const lineIdx = entryStart + j;
        if (lineIdx < normSel.startLine) continue;
        if (lineIdx > normSel.endLine) break;

        const fromCol = lineIdx === normSel.startLine ? normSel.startCol : 0;
        const toCol = lineIdx === normSel.endLine ? normSel.endCol : width - 1;
        const piece = slicePlainByColumns(wrapped[j], fromCol, toCol);

        // 同一条日志跨折行连续选中时直接拼接 避免产生假换行
        if (parts.length > 0 && i === prevEntryIndex && prevReachedEnd && fromCol === 0) {
          parts[parts.length - 1] += piece;
        } else {
          parts.push(piece);
        }

        prevEntryIndex = i;
        prevReachedEnd = toCol >= width - 1 || visibleWidth(wrapped[j]) <= toCol + 1;
      }
    }

    return parts.join('\n');
  }

  async _copySelectedText() {
    const normSel = this._getNormalizedSelection();
    const text = this._extractSelectionText(normSel);
    const t = this._t();
    if (!text) {
      this._showToast(t.nothingToCopy);
      this.scheduleRender(true);
      return;
    }
    const result = await this.copyFn(text, { stdout: this.stdout });
    if (result && result.ok) {
      this._showToast(t.copiedSelection(text.length));
    } else {
      this._showToast(t.copyFailed);
    }
    this.scheduleRender(true);
  }

  _toggleSelectMode(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !this.selectMode;
    if (next === this.selectMode) return;
    this.selectMode = next;
    this._stopScrollAnim();
    this.draggingScrollbar = false;
    this._clearSelectionState();

    if (next) {
      if (this.toastTimer) {
        clearTimeout(this.toastTimer);
        this.toastTimer = null;
      }
      this.toastText = '';
      const state = this.tabStates[this.tabIndex];
      if (state) {
        state.follow = false;
        state.targetOffset = state.scrollOffset;
      }
      this.stdout.write(`${DISABLE_MOUSE}${CLEAR_SCREEN}`);
      this.render();
      return;
    }

    this.stdout.write(`${ENABLE_MOUSE}${CLEAR_SCREEN}`);
    this._showToast(this._t().exitedSelectMode);
    this.render();
  }

  async _copyLogs(all = false) {
    const t = this._t();
    const tabLogs = this._getTabLogs(this.tabIndex);
    let entries;
    if (all) {
      entries = tabLogs;
    } else if (this._lastVisibleEntries.length > 0) {
      entries = this._lastVisibleEntries;
    } else {
      entries = tabLogs.slice(-this.lastLayout.bodyHeight);
    }

    if (entries.length === 0) {
      this._showToast(t.nothingToCopy);
      this.scheduleRender();
      return;
    }

    const isAllTab = this.tabIndex === 0;
    const lines = entries.map(entry => {
      const cleanText = stripAnsi(entry.text);
      return isAllTab
        ? `${entry.time} [${entry.taskName}] ${cleanText}`
        : `${entry.time} ${cleanText}`;
    });

    const result = await this.copyFn(lines.join('\n'), { stdout: this.stdout });
    if (result && result.ok) {
      this._showToast(all ? t.copiedAllLines(entries.length) : t.copiedLines(entries.length));
    } else {
      this._showToast(t.copyFailed);
    }
    this.scheduleRender();
  }

  async quit() {
    if (this.exiting) return;
    this.exiting = true;
    this._showToast(this._t().stoppingAll);
    this.render();

    try {
      await this.runner.shutdown();
    } finally {
      this.cleanup();
      if (this.onExit) {
        this.onExit(0);
      } else {
        process.exit(0);
      }
    }
  }

  scheduleRender(immediate = false) {
    if (this.cleanedUp) return;
    const now = Date.now();
    const elapsed = now - this.lastRenderAt;

    if (immediate || elapsed >= 16) {
      if (this.renderTimer) {
        clearTimeout(this.renderTimer);
        this.renderTimer = null;
      }
      this.render();
      return;
    }

    if (this.renderTimer) return;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = null;
      if (!this.cleanedUp) {
        this.render();
      }
    }, Math.max(1, 16 - elapsed));
    if (this.renderTimer.unref) this.renderTimer.unref();
  }

  _showToast(message) {
    this.toastText = message;
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toastText = '';
      this.scheduleRender();
    }, 2000);
    if (this.toastTimer.unref) this.toastTimer.unref();
  }

  _handleLog(taskIndex, entry) {
    const { logTextWidth } = this.lastLayout;

    const allState = this.tabStates[0];
    if (this.tabIndex !== 0) {
      allState.unread += 1;
    } else if (!allState.follow) {
      const added = this._getWrappedLines(entry, logTextWidth, true).length;
      allState.scrollOffset += added;
      allState.targetOffset += added;
    }

    const tabPos = taskIndex + 1;
    const taskState = this.tabStates[tabPos];
    if (taskState) {
      if (this.tabIndex !== tabPos) {
        taskState.unread += 1;
      } else if (!taskState.follow) {
        const added = this._getWrappedLines(entry, logTextWidth, false).length;
        taskState.scrollOffset += added;
        taskState.targetOffset += added;
      }
    }

    this.scheduleRender();
  }

  _handleStatus(taskIndex, task) {
    const tabPos = taskIndex + 1;
    const state = this.tabStates[tabPos];
    if (state && task.status === 'exited' && task.exitCode !== 0 && this.tabIndex !== tabPos) {
      state.hasError = true;
    }
    this.scheduleRender();
  }

  _handleClear(taskIndex) {
    const tabPos = taskIndex === -1 ? 0 : taskIndex + 1;
    const state = this.tabStates[tabPos];
    if (state) {
      if (tabPos === this.tabIndex) {
        this._stopScrollAnim();
        this._clearSelectionState();
      }
      state.scrollOffset = 0;
      state.targetOffset = 0;
      state.follow = true;
    }
    this.scheduleRender(true);
  }

  selectTab(nextIndex) {
    const totalTabs = this.tabStates.length;
    if (totalTabs === 0) return;
    this._stopScrollAnim();
    this.draggingScrollbar = false;
    this._clearSelectionState();
    const normalized = ((nextIndex % totalTabs) + totalTabs) % totalTabs;
    this.tabIndex = normalized;
    const state = this.tabStates[normalized];
    state.unread = 0;
    state.hasError = false;
    state.targetOffset = state.scrollOffset;
    this.scheduleRender(true);
  }

  _stopScrollAnim() {
    if (this.scrollAnimTimer) {
      clearTimeout(this.scrollAnimTimer);
      this.scrollAnimTimer = null;
    }
  }

  _getCurrentMaxOffset() {
    const { logTextWidth, bodyHeight } = this.lastLayout;
    const totalLines = this._countTotalWrappedLines(this.tabIndex, logTextWidth);
    return Math.max(0, totalLines - bodyHeight);
  }

  _setScrollOffset(offset) {
    const state = this.tabStates[this.tabIndex];
    if (!state) return;
    this._stopScrollAnim();
    const maxOffset = this._getCurrentMaxOffset();
    const clamped = Math.max(0, Math.min(maxOffset, Math.round(offset)));
    state.scrollOffset = clamped;
    state.targetOffset = clamped;
    state.follow = clamped === 0;
    this.scheduleRender(true);
  }

  _smoothScrollLogs(delta) {
    const state = this.tabStates[this.tabIndex];
    if (!state) return;
    const maxOffset = this._getCurrentMaxOffset();
    const nextTarget = Math.max(0, Math.min(maxOffset, state.targetOffset + delta));
    state.targetOffset = nextTarget;

    if (state.scrollOffset === nextTarget) {
      state.follow = nextTarget === 0;
      this._stopScrollAnim();
      this.scheduleRender(true);
      return;
    }

    const advanceStep = () => {
      const currentMax = this._getCurrentMaxOffset();
      state.targetOffset = Math.max(0, Math.min(currentMax, state.targetOffset));
      const diff = state.targetOffset - state.scrollOffset;
      if (diff === 0) {
        state.follow = state.scrollOffset === 0;
        this._stopScrollAnim();
        return false;
      }
      const absDiff = Math.abs(diff);
      const step = absDiff <= 3 ? 1 : Math.max(1, Math.ceil(absDiff * 0.35));
      state.scrollOffset = Math.max(
        0,
        Math.min(currentMax, state.scrollOffset + (diff > 0 ? step : -step))
      );
      state.follow = state.scrollOffset === 0;
      this.scheduleRender(true);
      return state.scrollOffset !== state.targetOffset;
    };

    const hasMore = advanceStep();
    if (hasMore && !this.scrollAnimTimer) {
      const tick = () => {
        this.scrollAnimTimer = null;
        if (this.cleanedUp) return;
        if (advanceStep()) {
          this.scrollAnimTimer = setTimeout(tick, 16);
          if (this.scrollAnimTimer.unref) this.scrollAnimTimer.unref();
        }
      };
      this.scrollAnimTimer = setTimeout(tick, 16);
      if (this.scrollAnimTimer.unref) this.scrollAnimTimer.unref();
    }
  }

  _scrollToTop() {
    const maxOffset = this._getCurrentMaxOffset();
    this._setScrollOffset(maxOffset);
  }

  _scrollToBottom() {
    this._setScrollOffset(0);
  }

  _handleInput(chunk) {
    if (this.cleanedUp || !chunk) return;
    const data = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let i = 0;

    while (i < data.length) {
      const rest = data.slice(i);

      const mouseMatch = SGR_MOUSE_REGEX.exec(rest);
      if (mouseMatch) {
        this._handleMouse(
          Number(mouseMatch[1]),
          Number(mouseMatch[2]),
          Number(mouseMatch[3]),
          mouseMatch[4]
        );
        i += mouseMatch[0].length;
        continue;
      }

      if (rest.startsWith('\x1b[M') && rest.length >= 6) {
        const cb = rest.charCodeAt(3) - 32;
        const cx = rest.charCodeAt(4) - 32;
        const cy = rest.charCodeAt(5) - 32;
        const isRelease = (cb & 3) === 3;
        const button = isRelease ? 0 : cb;
        const kind = isRelease ? 'm' : 'M';
        this._handleMouse(button, cx, cy, kind);
        i += 6;
        continue;
      }

      const csiMatch = CSI_KEY_REGEX.exec(rest);
      if (csiMatch) {
        this._handleEscapeKey(csiMatch[0]);
        i += csiMatch[0].length;
        continue;
      }

      const ss3Match = SS3_KEY_REGEX.exec(rest);
      if (ss3Match) {
        this._handleEscapeKey(ss3Match[0]);
        i += ss3Match[0].length;
        continue;
      }

      this._handleSingleKey(data[i]);
      i += 1;
    }
  }

  _handleMouse(button, x, y, kind) {
    const { sidebarWidth, logLeftCol, logTextWidth, bodyHeight, rows } = this.lastLayout;
    const inSidebar = x <= sidebarWidth + 1;

    if (kind === 'm') {
      if (this.draggingScrollbar) {
        this.draggingScrollbar = false;
        this.scheduleRender(true);
        return;
      }
      if (this.selectingText) {
        this.selectingText = false;
        if (this.selectionMoved && this.selection) {
          this._copySelectedText();
        } else {
          this.selection = null;
          this.scheduleRender(true);
        }
      }
      return;
    }

    if ((button & 32) !== 0 && (button & 3) === 0 && kind === 'M') {
      if (this.draggingScrollbar) {
        const sb = this.lastScrollbar;
        if (sb.scrollable) {
          const relY = y - sb.topRow - this.dragGrabOffset;
          const trackRange = Math.max(1, sb.height - sb.thumbHeight);
          const ratio = Math.max(0, Math.min(1, relY / trackRange));
          const targetOffset = Math.round((1 - ratio) * sb.maxOffset);
          this._setScrollOffset(targetOffset);
        }
        return;
      }

      if (this.selectingText && !this.selectMode) {
        const state = this.tabStates[this.tabIndex];
        let rowIdx;
        if (y < 4) {
          if (state) this._setScrollOffset(state.scrollOffset + 1);
          rowIdx = 0;
        } else if (y >= 4 + bodyHeight) {
          if (state) this._setScrollOffset(state.scrollOffset - 1);
          rowIdx = bodyHeight - 1;
        } else {
          rowIdx = y - 4;
        }
        const colIdx = Math.max(0, Math.min(logTextWidth - 1, x - logLeftCol));
        const maxLine = Math.max(0, this._viewportTotalLines - 1);
        const targetLine = Math.max(0, Math.min(maxLine, this._viewportStartLine + rowIdx));
        if (this.selection) {
          this.selection.focus = { line: targetLine, col: colIdx };
        }
        this.selectionMoved = true;
        if (state) {
          state.follow = false;
          state.targetOffset = state.scrollOffset;
        }
        this.scheduleRender(true);
        return;
      }
    }

    if (button === 64 || button === 65) {
      const up = button === 64;
      if (!this.selectMode && inSidebar) {
        this.selectTab(this.tabIndex + (up ? -1 : 1));
      } else {
        const now = Date.now();
        const dt = now - this.lastWheelAt;
        this.lastWheelAt = now;
        const step = dt < 20 ? 3 : dt < 45 ? 2 : 1;
        const state = this.tabStates[this.tabIndex];
        this._setScrollOffset(state.scrollOffset + (up ? step : -step));
      }
      return;
    }

    if (button === 0 && kind === 'M' && !this.selectMode) {
      if (x >= 2 && x <= sidebarWidth + 1 && y >= 4 && y <= rows - 3) {
        this._clearSelectionState();
        const clickedTab = this.sidebarScroll + (y - 4);
        if (clickedTab >= 0 && clickedTab < this.tabStates.length) {
          this.selectTab(clickedTab);
        }
        return;
      }

      const sb = this.lastScrollbar;
      if (
        sb.scrollable &&
        x >= sb.col - 1 &&
        x <= sb.col &&
        y >= sb.topRow &&
        y < sb.topRow + sb.height
      ) {
        this._clearSelectionState();
        this.draggingScrollbar = true;
        const relY = y - sb.topRow;
        if (relY >= sb.thumbTop && relY < sb.thumbTop + sb.thumbHeight) {
          this.dragGrabOffset = relY - sb.thumbTop;
          this.scheduleRender(true);
        } else {
          this.dragGrabOffset = Math.floor(sb.thumbHeight / 2);
          const trackRange = Math.max(1, sb.height - sb.thumbHeight);
          const clampedRel = Math.max(0, Math.min(trackRange, relY - this.dragGrabOffset));
          const ratio = clampedRel / trackRange;
          const targetOffset = Math.round((1 - ratio) * sb.maxOffset);
          this._setScrollOffset(targetOffset);
        }
        return;
      }

      if (x >= logLeftCol && x < logLeftCol + logTextWidth && y >= 4 && y < 4 + bodyHeight) {
        this._stopScrollAnim();
        const rowIdx = y - 4;
        const colIdx = x - logLeftCol;
        const lineIdx = this._viewportStartLine + rowIdx;
        if (this._viewportTotalLines === 0 || lineIdx >= this._viewportTotalLines) {
          if (this.selection) {
            this._clearSelectionState();
            this.scheduleRender(true);
          }
          return;
        }

        const now = Date.now();
        if (now - this.lastClickInfo.time < 350 && this.lastClickInfo.line === lineIdx) {
          this.selection = {
            tabIndex: this.tabIndex,
            anchor: { line: lineIdx, col: 0 },
            focus: { line: lineIdx, col: logTextWidth - 1 },
          };
          this.selectingText = false;
          this.selectionMoved = false;
          this.lastClickInfo = { time: 0, line: -1, col: -1 };
          const state = this.tabStates[this.tabIndex];
          if (state) {
            state.follow = false;
            state.targetOffset = state.scrollOffset;
          }
          this.scheduleRender(true);
          this._copySelectedText();
          return;
        }

        this.lastClickInfo = { time: now, line: lineIdx, col: colIdx };
        this.selectingText = true;
        this.selectionMoved = false;
        this.selection = {
          tabIndex: this.tabIndex,
          anchor: { line: lineIdx, col: colIdx },
          focus: { line: lineIdx, col: colIdx },
        };
      }
    }
  }

  _handleEscapeKey(seq) {
    const pageStep = Math.max(1, this.lastLayout.bodyHeight - 2);
    switch (seq) {
      case '\x1b[A':
      case '\x1bOA':
      case '\x1b[Z':
        this.selectTab(this.tabIndex - 1);
        break;
      case '\x1b[B':
      case '\x1bOB':
        this.selectTab(this.tabIndex + 1);
        break;
      case '\x1b[5~':
        this._smoothScrollLogs(pageStep);
        break;
      case '\x1b[6~':
        this._smoothScrollLogs(-pageStep);
        break;
      case '\x1b[H':
      case '\x1b[1~':
      case '\x1bOH':
        this._scrollToTop();
        break;
      case '\x1b[F':
      case '\x1b[4~':
      case '\x1bOF':
        this._scrollToBottom();
        break;
      default:
        break;
    }
  }

  _handleSingleKey(ch) {
    const halfPage = Math.max(1, Math.floor(this.lastLayout.bodyHeight / 2));

    if (ch === '\x1b') {
      if (this.selectMode) {
        this._toggleSelectMode(false);
      } else if (this.selection) {
        this._clearSelectionState();
        this.scheduleRender(true);
      }
      return;
    }

    if (ch === 'v' || ch === 'V' || ch === 'm' || ch === 'M') {
      this._toggleSelectMode();
      return;
    }

    if (ch === 'y') {
      const normSel = this._getNormalizedSelection();
      if (
        normSel &&
        (this.selectionMoved ||
          normSel.startLine !== normSel.endLine ||
          normSel.startCol !== normSel.endCol)
      ) {
        this._copySelectedText();
      } else {
        this._copyLogs(false);
      }
      return;
    }

    if (ch === 'Y') {
      this._copyLogs(true);
      return;
    }

    if (ch === '\x03' || ch === 'q' || ch === 'Q') {
      this.quit();
      return;
    }

    if (ch === '\t' || ch === 'j') {
      this.selectTab(this.tabIndex + 1);
      return;
    }
    if (ch === 'k') {
      this.selectTab(this.tabIndex - 1);
      return;
    }
    if (ch === '0') {
      this.selectTab(0);
      return;
    }
    if (ch >= '1' && ch <= '9') {
      const target = Number(ch);
      if (target < this.tabStates.length) {
        this.selectTab(target);
      }
      return;
    }

    if (ch === 'u') {
      this._smoothScrollLogs(3);
      return;
    }
    if (ch === 'd') {
      this._smoothScrollLogs(-3);
      return;
    }
    if (ch === '\x15') {
      this._smoothScrollLogs(halfPage);
      return;
    }
    if (ch === '\x04') {
      this._smoothScrollLogs(-halfPage);
      return;
    }
    if (ch === 'g') {
      this._scrollToTop();
      return;
    }
    if (ch === 'G' || ch === 'f') {
      this._scrollToBottom();
      return;
    }

    if (ch === 'r') {
      const t = this._t();
      if (this.tabIndex === 0) {
        this._showToast(t.restartingAll);
        this.runner.restartAll();
      } else {
        const task = this.runner.tasks[this.tabIndex - 1];
        this._showToast(t.restartingTask(task.name));
        this.runner.restartTask(this.tabIndex - 1);
      }
      this.scheduleRender();
      return;
    }

    if (ch === 'R') {
      this._showToast(this._t().restartingAll);
      this.runner.restartAll();
      this.scheduleRender();
      return;
    }

    if (ch === 'x') {
      const t = this._t();
      if (this.tabIndex === 0) {
        this._showToast(t.selectTaskToToggle);
      } else {
        const task = this.runner.tasks[this.tabIndex - 1];
        const isActive = task.status === 'running' || task.status === 'restarting';
        this._showToast(isActive ? t.stoppingTask(task.name) : t.startingTask(task.name));
        this.runner.toggleTask(this.tabIndex - 1);
      }
      this.scheduleRender();
      return;
    }

    if (ch === 'c') {
      const t = this._t();
      const targetIndex = this.tabIndex === 0 ? -1 : this.tabIndex - 1;
      const label = this.tabIndex === 0 ? t.allTab : this.runner.tasks[targetIndex].name;
      this.runner.clearLogs(targetIndex);
      this._showToast(t.clearedLogs(label));
      this.scheduleRender();
      return;
    }

    if (ch === 'l' || ch === 'L') {
      this.locale = this.locale === 'zh' ? 'en' : 'zh';
      this._showToast(this._t().switchedLang);
      this.scheduleRender(true);
    }
  }

  _getEffectiveRows(rawRows = this.stdout.rows || 24) {
    return this.reserveBottomRow ? Math.max(8, rawRows - 1) : rawRows;
  }

  _computeLayout() {
    const cols = this.stdout.columns || 80;
    const rows = this._getEffectiveRows(this.stdout.rows || 24);

    let maxNameWidth = 3;
    for (const task of this.runner.tasks) {
      const w = visibleWidth(task.name);
      if (w > maxNameWidth) maxNameWidth = w;
    }

    const maxAllowed = Math.max(14, Math.floor(cols * 0.35));
    const desired = Math.max(18, Math.min(28, maxNameWidth + 10));
    const sidebarWidth = Math.min(desired, maxAllowed);
    const logWidth = Math.max(2, cols - sidebarWidth - 3);
    const logTextWidth = Math.max(1, logWidth - 1);
    const logLeftCol = sidebarWidth + 3;
    const scrollbarCol = cols;
    const bodyHeight = Math.max(1, rows - 6);

    const layout = {
      cols,
      rows,
      sidebarWidth,
      logWidth,
      logTextWidth,
      logLeftCol,
      scrollbarCol,
      bodyHeight,
    };
    this.lastLayout = layout;
    return layout;
  }

  _computeScrollbar(totalLines, bodyHeight, scrollOffset, col) {
    const maxOffset = Math.max(0, totalLines - bodyHeight);
    if (maxOffset === 0) {
      const sb = {
        col,
        topRow: 4,
        height: bodyHeight,
        thumbTop: 0,
        thumbHeight: 0,
        maxOffset: 0,
        scrollable: false,
      };
      this.lastScrollbar = sb;
      return sb;
    }

    const minThumb = bodyHeight >= 4 ? 2 : 1;
    const thumbHeight =
      bodyHeight === 1
        ? 1
        : Math.max(minThumb, Math.min(bodyHeight - 1, Math.round((bodyHeight / totalLines) * bodyHeight)));
    const ratio = 1 - scrollOffset / maxOffset;
    const thumbTop = Math.round(ratio * (bodyHeight - thumbHeight));

    const sb = {
      col,
      topRow: 4,
      height: bodyHeight,
      thumbTop,
      thumbHeight,
      maxOffset,
      scrollable: true,
    };
    this.lastScrollbar = sb;
    return sb;
  }

  _getStatusIcon(task) {
    const g = this.glyphs;
    if (task.status === 'running') return `${FG_GREEN}${g.running}${RESET}`;
    if (task.status === 'restarting') return `${FG_YELLOW}${g.restarting}${RESET}`;
    if (task.status === 'exited' && task.exitCode !== 0) return `${FG_RED}${g.error}${RESET}`;
    return `${FG_GRAY}${g.stopped}${RESET}`;
  }

  _getStatusPlainIcon(task) {
    const g = this.glyphs;
    if (task.status === 'running') return g.running;
    if (task.status === 'restarting') return g.restarting;
    if (task.status === 'exited' && task.exitCode !== 0) return g.error;
    return g.stopped;
  }

  _getStatusBadge(task) {
    const t = this._t();
    const g = this.glyphs;
    if (task.status === 'running') return `${FG_GREEN}${g.running} ${t.statusRunning}${RESET}`;
    if (task.status === 'restarting') return `${FG_YELLOW}${g.restarting} ${t.statusRestarting}${RESET}`;
    if (task.status === 'stopped') return `${FG_GRAY}${g.stopped} ${t.statusStopped}${RESET}`;
    if (task.status === 'exited') {
      const codeText = task.exitCode != null ? `:${task.exitCode}` : '';
      const color = task.exitCode === 0 ? FG_GRAY : FG_RED;
      const icon = task.exitCode === 0 ? g.stopped : g.error;
      return `${color}${icon} ${t.statusExited}${codeText}${RESET}`;
    }
    return `${FG_GRAY}${g.stopped} ${t.statusIdle}${RESET}`;
  }

  _formatEntryLine(entry, showTaskPrefix) {
    const timePart = `${DIM}${entry.time}${RESET}`;
    let prefixPart = '';
    if (showTaskPrefix) {
      const color = TASK_COLORS[entry.taskIndex % TASK_COLORS.length];
      prefixPart = ` ${color}[${entry.taskName}]${RESET}`;
    }

    let body = entry.text;
    if (entry.stream === 'system') {
      body = `${FG_GRAY}${body}${RESET}`;
    } else if (entry.stream === 'stderr') {
      body =
        body.indexOf('\x1b[') === -1
          ? `${FG_RED}${body}${RESET}`
          : `${FG_RED}${this.glyphs.stderrBar}${RESET} ${body}`;
    }

    return `${timePart}${prefixPart} ${body}`;
  }

  _getWrappedLines(entry, logWidth, showTaskPrefix) {
    const key = `${logWidth}:${showTaskPrefix ? 1 : 0}`;
    if (entry._wrapKey === key && entry._wrappedLines) {
      return entry._wrappedLines;
    }
    const formatted = this._formatEntryLine(entry, showTaskPrefix);
    const wrapped = wrapAnsi(formatted, logWidth);
    entry._wrapKey = key;
    entry._wrappedLines = wrapped;
    return wrapped;
  }

  _getTabLogs(tabIndex) {
    return tabIndex === 0 ? this.runner.allLogs : this.runner.tasks[tabIndex - 1].logs;
  }

  _countTotalWrappedLines(tabIndex, logWidth) {
    const logs = this._getTabLogs(tabIndex);
    const showPrefix = tabIndex === 0;
    let total = 0;
    for (let i = 0; i < logs.length; i++) {
      total += this._getWrappedLines(logs[i], logWidth, showPrefix).length;
    }
    return total;
  }

  _getVisibleLogLines(tabIndex, logWidth, bodyHeight) {
    const logs = this._getTabLogs(tabIndex);
    const showPrefix = tabIndex === 0;
    const state = this.tabStates[tabIndex];

    if (logs.length === 0) {
      state.scrollOffset = 0;
      state.targetOffset = 0;
      state.follow = true;
      this._lastVisibleEntries = [];
      return {
        lines: [` ${FG_GRAY}${this._t().noLogs}${RESET}`],
        scrollOffset: 0,
        totalLines: 0,
        startLine: 0,
      };
    }

    let total = 0;
    for (let i = 0; i < logs.length; i++) {
      total += this._getWrappedLines(logs[i], logWidth, showPrefix).length;
    }

    const maxOffset = Math.max(0, total - bodyHeight);
    if (state.follow) {
      state.scrollOffset = 0;
      state.targetOffset = 0;
    } else {
      if (state.scrollOffset > maxOffset) state.scrollOffset = maxOffset;
      if (state.targetOffset > maxOffset) state.targetOffset = maxOffset;
    }

    const end = total - state.scrollOffset;
    const start = Math.max(0, end - bodyHeight);
    const visible = [];
    const visibleEntries = [];

    // 从后往前收集视口内折行 避免构造全量展开数组
    let cursor = total;
    for (let i = logs.length - 1; i >= 0 && cursor > start; i--) {
      const wrapped = this._getWrappedLines(logs[i], logWidth, showPrefix);
      const entryStart = cursor - wrapped.length;
      if (entryStart < end && cursor > start) {
        visibleEntries.push(logs[i]);
        const sliceFrom = Math.max(0, start - entryStart);
        const sliceTo = Math.min(wrapped.length, end - entryStart);
        for (let j = sliceTo - 1; j >= sliceFrom; j--) {
          visible.push(wrapped[j]);
        }
      }
      cursor = entryStart;
    }

    visible.reverse();
    visibleEntries.reverse();
    this._lastVisibleEntries = visibleEntries;
    return { lines: visible, scrollOffset: state.scrollOffset, totalLines: total, startLine: start };
  }

  _renderSidebarRow(tabIdx, width, runningCount, totalCount) {
    const isSelected = tabIdx === this.tabIndex;
    const state = this.tabStates[tabIdx];
    const pointer = isSelected ? '>' : ' ';

    const g = this.glyphs;
    let icon;
    let name;
    let badge = '';

    if (tabIdx === 0) {
      icon = `${FG_CYAN}${g.all}${RESET}`;
      name = this._t().allTab;
      if (state.unread > 0) {
        badge = `${FG_YELLOW}(${state.unread > 99 ? '99+' : state.unread})${RESET}`;
      } else {
        badge = `${FG_GRAY}${runningCount}/${totalCount}${RESET}`;
      }
    } else {
      const task = this.runner.tasks[tabIdx - 1];
      icon = this._getStatusIcon(task);
      name = stripAnsi(task.name);
      if (state.hasError) {
        badge = `${FG_RED}(!)${RESET}`;
      } else if (state.unread > 0) {
        badge = `${FG_YELLOW}(${state.unread > 99 ? '99+' : state.unread})${RESET}`;
      }
    }

    const badgeWidth = visibleWidth(badge);
    const prefix = ` ${pointer} ${icon} `;
    const prefixWidth = visibleWidth(prefix);
    const gap = badgeWidth > 0 ? 1 : 0;
    const nameMax = Math.max(1, width - prefixWidth - badgeWidth - gap - 1);
    const nameText = truncateAnsi(name, nameMax, g.ellipsis);
    const nameWidth = visibleWidth(nameText);
    const spacerCount = Math.max(0, width - prefixWidth - nameWidth - badgeWidth - 1);

    if (isSelected) {
      const plainIcon = tabIdx === 0 ? g.all : this._getStatusPlainIcon(this.runner.tasks[tabIdx - 1]);
      const plainBadge = badgeWidth > 0 ? stripAnsi(badge) : '';
      const rawLine = ` ${pointer} ${plainIcon} ${nameText}${' '.repeat(spacerCount)}${plainBadge} `;
      return `${BG_ACCENT}${BOLD}${FG_WHITE}${padRightAnsi(rawLine, width)}${RESET}`;
    }

    const line = `${prefix}${nameText}${' '.repeat(spacerCount)}${badge} `;
    return padRightAnsi(line, width);
  }

  _renderRightHeader(logWidth, runningCount, totalCount, scrollOffset, totalLines, bodyHeight) {
    const t = this._t();
    const state = this.tabStates[this.tabIndex];
    const maxOffset = Math.max(0, totalLines - bodyHeight);
    const scrollPercent = maxOffset > 0 ? Math.round((1 - scrollOffset / maxOffset) * 100) : 100;
    const scrollTag = state.follow
      ? `${FG_GREEN}${t.followBadge}${RESET}`
      : `${FG_YELLOW}${t.pausedBadge(scrollPercent)}${RESET}`;
    const scrollTagWidth = visibleWidth(scrollTag);

    let leftText;
    if (this.tabIndex === 0) {
      leftText = ` ${BOLD}${t.allTasksTitle}${RESET} ${FG_GRAY}(${t.runningSummary(runningCount, totalCount)})${RESET}`;
    } else {
      const task = this.runner.tasks[this.tabIndex - 1];
      const badge = this._getStatusBadge(task);
      const pidPart = task.pid ? ` ${FG_GRAY}pid:${task.pid}${RESET}` : '';
      const restartPart = task.restarts > 0 ? ` ${FG_GRAY}${t.restartsLabel(task.restarts)}${RESET}` : '';
      leftText = ` ${BOLD}${stripAnsi(task.name)}${RESET}  [${badge}]${pidPart}${restartPart}`;
    }

    const leftMax = Math.max(1, logWidth - scrollTagWidth - 2);
    const trimmedLeft = truncateAnsi(leftText, leftMax, this.glyphs.ellipsis);
    const leftWidth = visibleWidth(trimmedLeft);
    const gap = Math.max(1, logWidth - leftWidth - scrollTagWidth - 1);
    const full = `${trimmedLeft}${' '.repeat(gap)}${scrollTag} `;
    return padRightAnsi(full, logWidth);
  }

  _renderSelectMode(cols, rows) {
    const t = this._t();
    const logWidth = cols;
    const bodyHeight = Math.max(1, rows - 1);
    this.lastLayout = {
      cols,
      rows,
      sidebarWidth: 0,
      logWidth,
      logTextWidth: logWidth,
      logLeftCol: 1,
      scrollbarCol: 0,
      bodyHeight,
    };

    const { lines: visibleLogs, scrollOffset, totalLines, startLine } = this._getVisibleLogLines(
      this.tabIndex,
      logWidth,
      bodyHeight
    );
    this._viewportStartLine = startLine;
    this._viewportTotalLines = totalLines;

    const state = this.tabStates[this.tabIndex];
    const label = this.tabIndex === 0 ? t.allTab : stripAnsi(this.runner.tasks[this.tabIndex - 1].name);
    const maxOffset = Math.max(0, totalLines - bodyHeight);
    const scrollPercent = maxOffset > 0 ? Math.round((1 - scrollOffset / maxOffset) * 100) : 100;
    const scrollInfo = state.follow ? t.followBadge : t.pausedBadge(scrollPercent);
    const headerContent = this.toastText
      ? ` ${this.toastText}`
      : t.selectModeHeader(label, scrollInfo);

    const frame = [];
    frame.push(
      `${moveTo(1, 1)}${BG_ACCENT}${BOLD}${FG_WHITE}${padRightAnsi(headerContent, cols)}${RESET}`
    );

    for (let rowIdx = 0; rowIdx < bodyHeight; rowIdx++) {
      const logLine = rowIdx < visibleLogs.length ? visibleLogs[rowIdx] : '';
      frame.push(`${moveTo(2 + rowIdx, 1)}${padRightAnsi(logLine, cols)}`);
    }

    this.lastRenderAt = Date.now();
    this.stdout.write(`${BEGIN_SYNC}${frame.join('')}${END_SYNC}`);
  }

  render() {
    if (this.cleanedUp) return;
    const t = this._t();
    const g = this.glyphs;
    const cols = this.stdout.columns || 80;
    const rows = this._getEffectiveRows(this.stdout.rows || 24);

    if (cols < 40 || rows < 8) {
      const msg = t.windowTooSmall;
      const lines = [];
      const mid = Math.max(1, Math.floor(rows / 2));
      for (let r = 1; r <= rows; r++) {
        const content = r === mid ? padRightAnsi(msg, cols) : ' '.repeat(cols);
        lines.push(`${moveTo(r, 1)}${content}`);
      }
      this.lastRenderAt = Date.now();
      this.stdout.write(`${BEGIN_SYNC}${lines.join('')}${END_SYNC}`);
      return;
    }

    if (this.selectMode) {
      this._renderSelectMode(cols, rows);
      return;
    }

    const { sidebarWidth, logWidth, logTextWidth, scrollbarCol, bodyHeight } = this._computeLayout();

    let runningCount = 0;
    for (const task of this.runner.tasks) {
      if (task.status === 'running') runningCount += 1;
    }
    const totalCount = this.runner.tasks.length;

    if (this.tabIndex < this.sidebarScroll) {
      this.sidebarScroll = this.tabIndex;
    } else if (this.tabIndex >= this.sidebarScroll + bodyHeight) {
      this.sidebarScroll = this.tabIndex - bodyHeight + 1;
    }

    const { lines: visibleLogs, scrollOffset, totalLines, startLine } = this._getVisibleLogLines(
      this.tabIndex,
      logTextWidth,
      bodyHeight
    );
    this._viewportStartLine = startLine;
    this._viewportTotalLines = totalLines;
    const sb = this._computeScrollbar(totalLines, bodyHeight, scrollOffset, scrollbarCol);
    const thumbChar = this.draggingScrollbar
      ? `${FG_YELLOW}${g.thumb}${RESET}`
      : `${FG_CYAN}${g.thumb}${RESET}`;
    const normSel = this._getNormalizedSelection();
    const showSelection = Boolean(
      normSel &&
        (this.selectionMoved ||
          normSel.startLine !== normSel.endLine ||
          normSel.startCol !== normSel.endCol)
    );

    const border = text => `${FG_GRAY}${text}${RESET}`;
    const vBar = border(g.vert);
    const frame = [];

    const topBorder = border(
      `${g.topLeft}${g.horiz.repeat(sidebarWidth)}${g.topMid}${g.horiz.repeat(logWidth)}${g.topRight}`
    );
    frame.push(`${moveTo(1, 1)}${topBorder}`);

    const leftHeader = padRightAnsi(
      ` ${BOLD}${t.tasksTitle}${RESET} ${FG_GRAY}(${runningCount}/${totalCount})${RESET}`,
      sidebarWidth
    );
    const rightHeader = this._renderRightHeader(
      logWidth,
      runningCount,
      totalCount,
      scrollOffset,
      totalLines,
      bodyHeight
    );
    frame.push(`${moveTo(2, 1)}${vBar}${leftHeader}${vBar}${rightHeader}${vBar}`);

    const headerSep = border(
      `${g.midLeft}${g.horiz.repeat(sidebarWidth)}${g.midCross}${g.horiz.repeat(logWidth)}${g.midRight}`
    );
    frame.push(`${moveTo(3, 1)}${headerSep}`);

    for (let rowIdx = 0; rowIdx < bodyHeight; rowIdx++) {
      const tabIdx = this.sidebarScroll + rowIdx;
      const leftCell =
        tabIdx < this.tabStates.length
          ? this._renderSidebarRow(tabIdx, sidebarWidth, runningCount, totalCount)
          : ' '.repeat(sidebarWidth);
      const logLine = rowIdx < visibleLogs.length ? visibleLogs[rowIdx] : '';
      const globalLine = startLine + rowIdx;
      let textCell;
      if (
        showSelection &&
        globalLine >= normSel.startLine &&
        globalLine <= normSel.endLine &&
        rowIdx < visibleLogs.length
      ) {
        const selStart = globalLine === normSel.startLine ? normSel.startCol : 0;
        const selEnd = globalLine === normSel.endLine ? normSel.endCol : logTextWidth - 1;
        textCell = highlightAnsiRange(logLine, selStart, selEnd, logTextWidth, BG_SELECT);
      } else {
        textCell = padRightAnsi(logLine, logTextWidth);
      }
      const isThumb =
        sb.scrollable && rowIdx >= sb.thumbTop && rowIdx < sb.thumbTop + sb.thumbHeight;
      const rightBorderChar = isThumb ? thumbChar : vBar;
      frame.push(
        `${moveTo(4 + rowIdx, 1)}${vBar}${leftCell}${vBar}${textCell} ${rightBorderChar}`
      );
    }

    const footerSep = border(
      `${g.midLeft}${g.horiz.repeat(sidebarWidth)}${g.botMid}${g.horiz.repeat(logWidth)}${g.midRight}`
    );
    frame.push(`${moveTo(rows - 2, 1)}${footerSep}`);

    const defaultHelpBar = this.useAsciiIcons ? t.helpBarAscii : t.helpBar;
    const helpText = this.toastText ? ` ${FG_YELLOW}${this.toastText}${RESET}` : defaultHelpBar;
    const footerContent = padRightAnsi(helpText, cols - 2);
    frame.push(`${moveTo(rows - 1, 1)}${vBar}${footerContent}${vBar}`);

    const bottomBorder = border(`${g.botLeft}${g.horiz.repeat(cols - 2)}${g.botRight}`);
    frame.push(`${moveTo(rows, 1)}${bottomBorder}`);

    this.lastRenderAt = Date.now();
    this.stdout.write(`${BEGIN_SYNC}${frame.join('')}${END_SYNC}`);
  }
}
