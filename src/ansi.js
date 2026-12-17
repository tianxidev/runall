export const ENTER_ALT_SCREEN = '\x1b[?1049h';
export const EXIT_ALT_SCREEN = '\x1b[?1049l';
export const HIDE_CURSOR = '\x1b[?25l';
export const SHOW_CURSOR = '\x1b[?25h';
export const CLEAR_SCREEN = '\x1b[2J\x1b[H';
export const ENABLE_MOUSE = '\x1b[?1000h\x1b[?1002h\x1b[?1006h';
export const DISABLE_MOUSE = '\x1b[?1006l\x1b[?1002l\x1b[?1000l';
export const BEGIN_SYNC = '\x1b[?2026h';
export const END_SYNC = '\x1b[?2026l';
export const DISABLE_WRAP = '\x1b[?7l';
export const ENABLE_WRAP = '\x1b[?7h';
export const RESET = '\x1b[0m';

export const BOLD = '\x1b[1m';
export const DIM = '\x1b[2m';
export const INVERSE = '\x1b[7m';

export const FG_BLACK = '\x1b[30m';
export const FG_RED = '\x1b[31m';
export const FG_GREEN = '\x1b[32m';
export const FG_YELLOW = '\x1b[33m';
export const FG_BLUE = '\x1b[34m';
export const FG_MAGENTA = '\x1b[35m';
export const FG_CYAN = '\x1b[36m';
export const FG_WHITE = '\x1b[37m';
export const FG_GRAY = '\x1b[90m';
export const FG_BRIGHT_CYAN = '\x1b[96m';

export const BG_BLUE = '\x1b[44m';
export const BG_GRAY = '\x1b[100m';
export const BG_DARK = '\x1b[48;5;236m';
export const BG_ACCENT = '\x1b[48;5;24m';
export const BG_SELECT = '\x1b[44m\x1b[97m';

const SGR_REGEX = /\x1b\[[0-9;]*m/g;
const CSI_REGEX = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const SGR_EXACT_REGEX = /^\x1b\[([0-9;]*)m$/;
const OSC_REGEX = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const STRING_ESC_REGEX = /\x1b[PX^_][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const TWO_BYTE_ESC_REGEX = /\x1b[@-Z\\-_]/g;
const CONTROL_CHAR_REGEX = /\x1b(?!\[[0-9;]*m)|[\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f]/g;

export function moveTo(row, col) {
  return `\x1b[${row};${col}H`;
}

/**
 * 清洗日志行 保留 SGR 颜色并移除光标移动与清屏控制序列
 */
export function sanitizeLogLine(raw) {
  if (raw == null) return '';
  let text = String(raw);

  // 处理回车覆写 取最后一个非空片段兼容进度条输出
  if (text.indexOf('\r') !== -1) {
    const parts = text.split('\r');
    let lastNonEmpty = '';
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts[i].length > 0) {
        lastNonEmpty = parts[i];
        break;
      }
    }
    text = lastNonEmpty;
  }

  text = text
    .replace(OSC_REGEX, '')
    .replace(STRING_ESC_REGEX, '')
    .replace(CSI_REGEX, seq => (SGR_EXACT_REGEX.test(seq) ? seq : ''))
    .replace(TWO_BYTE_ESC_REGEX, '')
    .replace(/\t/g, '    ')
    .replace(CONTROL_CHAR_REGEX, '');

  return text;
}

function isCombiningCodePoint(cp) {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    cp === 0x200d
  );
}

function isFullWidthCodePoint(cp) {
  if (cp < 0x1100) return false;
  return (
    cp <= 0x115f ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2600 && cp <= 0x270f) ||
    (cp >= 0x2720 && cp <= 0x27bf) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  );
}

/**
 * 计算单个 Unicode 码点的终端显示列宽
 */
export function charDisplayWidth(codePoint) {
  if (codePoint == null) return 0;
  if (codePoint === 0 || codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) {
    return 0;
  }
  if (isCombiningCodePoint(codePoint)) return 0;
  if (isFullWidthCodePoint(codePoint)) return 2;
  return 1;
}

export function stripAnsi(str) {
  if (!str) return '';
  return String(str).replace(SGR_REGEX, '');
}

export function visibleWidth(str) {
  if (!str) return 0;
  const plain = stripAnsi(str);
  let width = 0;
  for (const ch of plain) {
    width += charDisplayWidth(ch.codePointAt(0));
  }
  return width;
}

function tokenizeAnsi(str) {
  const tokens = [];
  let lastIndex = 0;
  SGR_REGEX.lastIndex = 0;
  let match;
  while ((match = SGR_REGEX.exec(str)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: str.slice(lastIndex, match.index) });
    }
    tokens.push({ type: 'ansi', value: match[0] });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < str.length) {
    tokens.push({ type: 'text', value: str.slice(lastIndex) });
  }
  return tokens;
}

function isResetSgr(seq) {
  return seq === '\x1b[0m' || seq === '\x1b[m';
}

function takeWidthPrefix(text, maxWidth) {
  let out = '';
  let width = 0;
  for (const ch of text) {
    const w = charDisplayWidth(ch.codePointAt(0));
    if (width + w > maxWidth) break;
    out += ch;
    width += w;
  }
  return { out, width };
}

/**
 * 按终端显示宽度截断带 SGR 颜色的字符串
 */
export function truncateAnsi(str, maxWidth, ellipsis = '…') {
  if (!str || maxWidth <= 0) return '';
  const input = String(str);
  const totalWidth = visibleWidth(input);
  if (totalWidth <= maxWidth) {
    return input.indexOf('\x1b[') !== -1 ? `${input}${RESET}` : input;
  }

  const ellipsisWidth = visibleWidth(ellipsis);
  if (ellipsisWidth >= maxWidth) {
    return takeWidthPrefix(stripAnsi(ellipsis), maxWidth).out;
  }

  const limit = maxWidth - ellipsisWidth;
  const tokens = tokenizeAnsi(input);
  let out = '';
  let currentWidth = 0;
  let hasAnsi = false;

  for (const token of tokens) {
    if (token.type === 'ansi') {
      out += token.value;
      hasAnsi = true;
      continue;
    }
    for (const ch of token.value) {
      const w = charDisplayWidth(ch.codePointAt(0));
      if (currentWidth + w > limit) {
        return hasAnsi ? `${out}${RESET}${ellipsis}` : `${out}${ellipsis}`;
      }
      out += ch;
      currentWidth += w;
    }
  }

  return hasAnsi ? `${out}${RESET}` : out;
}

/**
 * 将字符串对齐到固定显示宽度 超出截断不足右侧补空格
 */
export function padRightAnsi(str, width) {
  if (width <= 0) return '';
  const truncated = truncateAnsi(str || '', width);
  const current = visibleWidth(truncated);
  const pad = Math.max(0, width - current);
  return pad > 0 ? `${truncated}${' '.repeat(pad)}` : truncated;
}

/**
 * 将带 SGR 颜色的长行按指定宽度折行并延续当前样式
 */
export function wrapAnsi(str, maxWidth) {
  if (!str || maxWidth <= 0) return [''];
  const input = String(str);
  const tokens = tokenizeAnsi(input);
  const lines = [];
  let currentLine = '';
  let currentWidth = 0;
  let activeStyle = '';
  let lineHasAnsi = false;

  const pushCurrentLine = () => {
    lines.push(lineHasAnsi ? `${currentLine}${RESET}` : currentLine);
    currentLine = activeStyle;
    currentWidth = 0;
    lineHasAnsi = activeStyle.length > 0;
  };

  for (const token of tokens) {
    if (token.type === 'ansi') {
      currentLine += token.value;
      lineHasAnsi = true;
      if (isResetSgr(token.value)) {
        activeStyle = '';
      } else {
        activeStyle += token.value;
      }
      continue;
    }

    for (const ch of token.value) {
      const w = charDisplayWidth(ch.codePointAt(0));
      if (w > 0 && currentWidth + w > maxWidth && currentWidth > 0) {
        pushCurrentLine();
      }
      if (w > maxWidth && currentWidth === 0) {
        // 单字符宽于整行时直接输出避免死循环
        currentLine += ch;
        currentWidth += w;
        pushCurrentLine();
        continue;
      }
      currentLine += ch;
      currentWidth += w;
    }
  }

  if (currentLine.length > 0 || lines.length === 0) {
    lines.push(lineHasAnsi ? `${currentLine}${RESET}` : currentLine);
  }

  return lines;
}

/**
 * 按 0-based 终端显示列闭区间提取纯文本
 */
export function slicePlainByColumns(ansiLine, startCol, endCol) {
  if (!ansiLine || startCol > endCol || endCol < 0) return '';
  const plain = stripAnsi(ansiLine);
  let col = 0;
  let out = '';
  let lastIncluded = false;

  for (const ch of plain) {
    const w = charDisplayWidth(ch.codePointAt(0));
    if (w === 0) {
      if (lastIncluded) out += ch;
      continue;
    }
    if (col + w - 1 >= startCol && col <= endCol) {
      out += ch;
      lastIncluded = true;
    } else {
      lastIncluded = false;
    }
    col += w;
  }

  return out;
}

/**
 * 为指定显示列区间叠加选区高亮并补齐固定行宽
 */
export function highlightAnsiRange(ansiLine, startCol, endCol, width, highlightSeq = BG_SELECT) {
  if (width <= 0) return '';
  if (startCol > endCol || endCol < 0) {
    return padRightAnsi(ansiLine, width);
  }

  const truncated = truncateAnsi(ansiLine || '', width);
  const tokens = tokenizeAnsi(truncated);
  let out = '';
  let activeStyle = '';
  let col = 0;
  let inHighlight = false;
  let hasAnsi = false;

  for (const token of tokens) {
    if (token.type === 'ansi') {
      if (isResetSgr(token.value)) {
        activeStyle = '';
      } else {
        activeStyle += token.value;
      }
      if (!inHighlight) {
        out += token.value;
        hasAnsi = true;
      }
      continue;
    }

    for (const ch of token.value) {
      const w = charDisplayWidth(ch.codePointAt(0));
      if (w === 0) {
        out += ch;
        continue;
      }
      const selected = col + w - 1 >= startCol && col <= endCol;
      if (selected && !inHighlight) {
        out += `${RESET}${highlightSeq}`;
        inHighlight = true;
        hasAnsi = true;
      } else if (!selected && inHighlight) {
        out += `${RESET}${activeStyle}`;
        inHighlight = false;
        hasAnsi = true;
      }
      out += ch;
      col += w;
    }
  }

  if (col === 0 && startCol === 0 && endCol >= 0 && width >= 1) {
    out += `${RESET}${highlightSeq} ${RESET}`;
    col = 1;
    inHighlight = false;
    hasAnsi = true;
  } else if (inHighlight) {
    out += RESET;
    inHighlight = false;
    hasAnsi = true;
  } else if (hasAnsi && !out.endsWith(RESET)) {
    out += RESET;
  }

  const pad = Math.max(0, width - col);
  return pad > 0 ? `${out}${' '.repeat(pad)}` : out;
}
