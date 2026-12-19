# 栖页 Antigravity 插件

把栖页书房（阅读、导演模式、记忆库、待审区）嵌进 Antigravity App 的侧边栏和全屏插件页。界面就是仓库里的网页前端，打包成单文件 MCP App（`ui://qiye/app.html`）。书房接口、模型请求、暂存和导出都由本地插件服务（`qiye/server/index.mjs`，Node 22，无依赖）转发。

```
Antigravity App ─ iframe（栖页网页，无网络、无浏览器存储）
        │ tools/call（postMessage）
        ▼
qiye/server/index.mjs（stdio MCP）──► 书房服务器 QIYE_URL/api/*、/mcp
                                   ──► 模型接口（Chat Completions，流式）
                                   ──► ${PLUGIN_DATA}/storage.json、~/Downloads/Qiye/
```

## 安装

需要 Antigravity App v2.34.0 或更高版本。插件目录是 `antigravity-plugin/qiye`，构建产物已提交，安装时不用再构建。

```sh
git clone https://github.com/rainbowdoes/AI_Novel.git
agy plugin install ./AI_Novel/antigravity-plugin/qiye
```

也可以手动把 `antigravity-plugin/qiye` 复制到 `~/.gemini/config/plugins/qiye`。插件在仓库子目录里，`agy plugin install https://github.com/...` 只能安装仓库根目录，所以这里要用本地路径。

## 配置

安装后插件先处于停用状态。在 **Plugins › Installed** 打开它时会弹出配置框，只需要填一项：

| 变量 | 说明 |
| --- | --- |
| `QIYE_URL` | 书房地址。本地填 `http://127.0.0.1:3000`；也可以填已部署 Worker 的 HTTPS 地址 |

以下几项都可以不填：

- **书房密码**：书房返回 401 时面板会请你输入，密码保存在插件数据目录的 `settings.json`（权限 0600）。
- **AI**：在书房「设置 › AI 设置」里填写接口、模型和密钥。请求由插件服务发出，所以不受浏览器跨域限制。
- **默认值**：如果想让面板直接使用插件自己的模型和密钥，可以在 `${PLUGIN_DATA}/settings.json` 里写：

  ```json
  { "QIYE_PASSWORD": "…", "QIYE_AI_URL": "https://api.deepseek.com/v1/chat/completions", "QIYE_AI_MODEL": "deepseek-chat", "QIYE_AI_KEY": "sk-…" }
  ```

  同名环境变量的优先级更高。插件密钥只会发往 `QIYE_AI_URL`，不会交给页面。页面里没有填密钥时，请求才会使用这组设置。

## 使用

1. 启动书房。本地开发时，在仓库根目录运行 `npm run db:local`（只需首次运行）和 `npm run dev`。
2. 打开面板，任选一种方式：
   - 在对话里说“打开栖页书房”，智能体会调用 `qiye_open`（可以带作品编号）；
   - 侧边栏 **`+`** 菜单 › 栖页书房；
   - 左侧 **Plugins** › 栖页书房（全屏）。
3. 导出的备份和 TXT 会保存到 `~/Downloads/Qiye/`，面板左下角会提示保存路径。

智能体需要直接读写作品时，可以把书房自带的 `QIYE_URL/mcp` 添加为远程 MCP 服务器。设置了密码的书房，还要加上 `Authorization: Basic base64(author:密码)` 请求头。

## 开发

```sh
npm run plugin:build   # 构建 qiye/ui/app.html 并检查插件结构
npm run plugin:test    # 插件服务测试
node antigravity-plugin/dev/harness.mjs   # 本地预览：http://127.0.0.1:4100（模拟宿主和书房）
```

- `ui/main.tsx` 先连接宿主，再安装以下替换，最后渲染 `app/page.tsx`：
  - `fetch("/api/…")` 改走 `qiye_http`；
  - `localStorage` 和 `sessionStorage` 改为内存存储，并经 `qiye_kv_*` 持久化；
  - Blob 下载改走 `qiye_save_file`；
  - AI 请求经 `lib/ai.ts` 的 `setAITransport` 交给 `qiye_ai_*`。
- 宿主对单个工具结果有 1 MiB 上限，所以大请求和大响应都会自动分片：超过约 600 KiB 的参数先经 `qiye_upload` 分片上传，超过上限的结果则由 `qiye_chunk` 按 384 KiB 分片取回。
- 修改插件服务后，在 **Plugins › Installed › 栖页 › MCP › ⋮ › Restart** 重启服务。重新打开面板即可加载新的界面。

## 限制

- 只有 Antigravity App 能显示界面。Antigravity CLI 和 IDE 里只能调用 `qiye_open`，它返回文字状态。
- 面板里没有浏览器存储，草稿和偏好都保存在插件数据目录。面板关闭时宿主不会发通知，暂存会在改动后约 0.4 秒写入。
- 剪贴板可能被宿主拦截，这时页面会改为弹出复制框。导入文件时会使用宿主 iframe 的文件选择器，个别环境可能不支持。
- 页面不能直接访问外部网址，所有请求都要经插件服务转发。
