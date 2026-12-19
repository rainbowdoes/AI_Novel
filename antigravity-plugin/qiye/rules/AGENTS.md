# 栖页（Qiye）插件

- 用户想打开、查看或使用栖页书房（阅读、导演续写、记忆库、待审区）时，调用 `qiye_studio` 服务器的 `qiye_open` 工具。它会在侧边栏打开书房界面；可选参数 `book` 为作品编号（如 `B002`），用于直接定位一本书。调用后简短告诉用户面板已打开，不要复述工具返回的全部内容。
- 用户也可以自己从侧边栏 **`+`** 菜单或左侧 **Plugins** 打开“栖页书房”。
- `qiye_http`、`qiye_ai_*`、`qiye_kv_*`、`qiye_chunk`、`qiye_upload`、`qiye_save_file`、`qiye_set_password`、`qiye_host_info` 是界面专用的辅助工具，不要自行调用。
- 书房服务器本身还提供 MCP 接口 `<QIYE_URL>/mcp`（工具如 `qiye_books`、`qiye_brief`、`qiye_draft`），适合智能体直接读取作品和提交草稿。若用户需要，请指导其把它作为远程 MCP 服务器添加，设置了密码时附带 `Authorization: Basic base64(author:密码)` 请求头。写入正文前必须得到用户明确授权，未定稿内容不得擅自发布。
- 书房连不上时，提醒用户在仓库目录运行 `npm run dev`（默认 http://127.0.0.1:3000），或在插件设置中修改 `QIYE_URL`。
