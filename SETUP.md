# Next AI Draw.io MCP server 接入说明

本插件把上游 npm 包 `@next-ai-drawio/mcp-server`（v0.4.15，stdio MCP 服务器）桥接为 AGH 工具
（`drawio_start_session`、`drawio_create_new_diagram`、`drawio_edit_diagram` 等 16 个 `drawio_*` 工具）。

## 1. 前置条件

- Node.js 18 及以上，并能通过 `npx` 从 npm 拉取 `@next-ai-drawio/mcp-server@0.4.15`。
- 一个可用的浏览器（draw.io 预览在浏览器中打开；无显示环境时设置 `BROWSER=none`）。
- 不需要 API Key。若你的网络需要 npm 镜像，请自行配置 `NPM_CONFIG_REGISTRY` 环境变量。

## 2. 在哪里配置

- `mcp.json` 中的 `mcpServers.drawio` 描述了启动方式（`command`、`args`、`env`），可在安装后的插件目录中编辑。
- 可在 `env` 中按需调整的环境变量（与上游 README 一致）：

| 变量 | 默认值 | 作用 |
|---|---|---|
| `PORT` | `6002` | 预览端口；被占用时顺延到 6020 |
| `DRAWIO_DATA_DIR` | `~/.next-ai-drawio` | 保存图表、版本与 `instructions.md` 的目录；`off` 关闭保存 |
| `DRAWIO_AUTO_SCREENSHOT` | 未设置 | `true` 时每次创建/编辑附加截图 |
| `DRAWIO_BASE_URL` | 内置 draw.io | 使用自托管 draw.io |
| `DRAWIO_LANG` | 未设置 | 编辑器与预览语言（`en`、`zh`、`ja` 等） |
| `DRAWIO_UI` | 未设置 | draw.io 主题 |
| `DRAWIO_DARK` | `auto` | `1` 深色、`0` 浅色、`auto` 跟随系统 |
| `BROWSER` | 未设置 | `none` 不自动打开浏览器，仅返回预览 URL |
| `DRAWIO_ALLOW_EMBED` | 未设置 | `true` 允许本机页面以 iframe 嵌入预览 |
| `DRAWIO_PREVIEW_URL` | 未设置 | 私有 HTTPS 反向代理后的受信任预览源 |
| `DRAWIO_PREVIEW_UI` | `shell` | `classic` 使用旧版预览页 |
| `DEBUG` | 未设置 | `true` 输出调试日志 |

## 3. 首次使用

1. 在 AGH 中安装本插件（`agh plugins add <本插件目录> --yes`）。
2. 让代理调用 `drawio_start_session`，按返回的预览 URL 在浏览器中打开画布。
3. 之后用 `drawio_create_new_diagram` / `drawio_edit_diagram` / `drawio_export_diagram` 绘图与导出。

若 MCP 服务器无法启动（例如离线环境中 `npx` 不可用），工具会返回可读的错误文本，提示检查 `mcp.json` 与本说明。
