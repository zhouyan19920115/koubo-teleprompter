# 口播提词器 · MCP

把「在线文档 / 本地 Word」读成纯文本稿子，并直接推进提词器。装好之后：

- 不需要再点任何 `.cmd`：DSH 启动时会自动拉起 `index.js`，它会同时把网页用的本机桥拉起来。
- 工具名：`mcp__teleprompter__read_doc`、`read_article`、`read_file`、`push_draft`、`open_prompter`、`feishu_auth`、`feishu_auth_finish`。

## 目录

本插件目录里两个文件 + 仓库根目录的页面，就是全部依赖，纯 Node（≥18），零 npm 包：

- `index.js` —— MCP 服务本体
- `teleprompter-bridge.mjs` —— 本机桥（HTTP，默认 8791）
- `../../口播提词器.html` —— 提词器页面（桥会依次找同目录、仓库根目录、当前工作目录）

## 工具

| 工具 | 作用 |
|---|---|
| `read_doc {url}` | 读飞书文档链接 → 纯文本。未授权时返回 `need_auth: true` 和授权提示。 |
| `read_article {url}` | 读公开网页 / 微信公众号文章 → 纯文本。**不需要授权**（平台反爬另说）。 |
| `read_file {path}` | 读本地 `.docx` / `.md` / `.txt`（`.docx` 不需要 Office）。 |
| `push_draft {text}` | 把稿子推进提词器，浏览器打开 `http://127.0.0.1:8791/` 即可读到；同一 WiFi 的手机也能读。页面开着的话，6 秒内会弹出「收到新稿子 · 载入」。 |
| `open_prompter {}` | 在默认浏览器打开提词器页面。 |
| `feishu_auth {}` | 生成飞书扫码授权二维码，返回授权链接 + 本机 PNG 路径。 |
| `feishu_auth_finish {}` | 用户扫完后调用，把授权落地（最多等 90 秒）。 |

## 依赖

纯 Node，无 npm 依赖。读飞书链接需要本机装有 `lark-cli` 并授权过一次
（`lark-cli auth login --domain docx`）；没有 `lark-cli` 时，`read_file` 和拖文件仍然完全可用。

## 安装

1. 把本目录的绝对路径（正斜杠）填进 `cordis.patch.yml` 的 `__PLUGIN_DIR__`，
   或直接跑仓库根目录的 `scripts/install.ps1`。
2. 在 DSH 里 **Plugins → Add plugin** 选择本目录（和 `plugins/teleprompter-ui`）。
3. 装好后重启一次 DSH，让条目生效。

## 安全边界

- 桥默认监听 `0.0.0.0:8791`，同一局域网的人都能打开页面、读到共享稿。
  **只在可信网络里用**；不需要手机访问时，把 `teleprompter-bridge.mjs` 里的监听地址改成 `127.0.0.1`。
- 桥的 CORS 是 `*`，只为了本机另一个端口（DSH 页面）能查状态；不涉及云端。
- 桥只监听本机，不向上游发请求；读飞书/网页走的是本机的 `lark-cli` 与 Node `fetch`。