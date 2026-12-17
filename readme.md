# RUNALL

多脚本并行运行工具，提供左右分栏 TUI 日志面板与纯文本流模式。

## install

```
npm i -g runallx
```

## example

```json
"scripts": {
  "dev-api": "cross-env NODE_ENV=development nodemon --exec ts-node src/api.ts",
  "dev-tcp": "cross-env NODE_ENV=development nodemon --exec ts-node src/tcp.ts"
}
```

**run**

```
runallx yarn dev-api dev-tcp
runallx pnpm dev-api dev-tcp
runallx npm dev-api dev-tcp
```

## options

- `--plain` / `--no-tui`：禁用 TUI，回退到纯文本前缀流输出（非 TTY 环境自动启用）
- `--restart` / `--auto-restart`：开启进程退出后 1.5s 自动重启（默认仅通过快捷键手动重启）
- `--lang <zh|en>`：指定界面语言（默认自动检测系统语言）
- `-h` / `--help`：查看帮助说明

## TUI 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `↑` / `↓`、`j` / `k`、`Tab`、`0-9` | 切换左侧任务标签（`0` 为 `All` / `全部` 汇总视图） |
| `u` / `d` | 平滑小步滚动右侧日志（每次 3 行） |
| `Ctrl+U` / `Ctrl+D`、`PgUp` / `PgDn` | 平滑半页 / 整页滚动右侧日志 |
| `g` / `G` / `f` | 跳到顶部 / 回到底部并开启实时追尾 |
| `v` / `m` | 切换「纯日志选择模式」（隐藏左侧栏与边框并释放鼠标，可直接拖选多行日志复制；按 `v` 或 `Esc` 返回） |
| `y` / `Y` | 一键复制当前屏可见日志 / 复制当前标签全部日志到系统剪贴板 |
| `r` / `R` | 重启当前任务 / 重启全部任务 |
| `x` | 停止或启动当前任务 |
| `c` | 清空当前标签日志 |
| `l` | 实时切换中文 / 英文界面 |
| `q` / `Ctrl+C` | 停止全部子进程并退出 |

支持直接在右侧日志区按住鼠标左键拖选文字并松手自动复制到剪贴板（双击可复制整行），同时支持点击左侧标签切换、滚轮平滑滚动日志（自动随滚动频率调速）以及拖拽右侧滚动条定位。

## 本地链接测试与还原

在项目根目录将本地源码软链到全局命令进行调试验证：

```sh
npm link --force
```

测试完成后如需取消软链并还原为已发布版本：

```sh
npm unlink -g runallx
npm i -g runallx
```
