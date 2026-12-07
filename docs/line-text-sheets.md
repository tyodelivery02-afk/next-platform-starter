# LINE 文本 → Google 表格

## Netlify 环境变量

| 名称 | 值 |
| --- | --- |
| `LINE_CHANNEL_SECRET` | 现有 LINE Bot 的 Channel secret，沿用现有配置。 |
| `LINE_CHANNEL_ACCESS_TOKEN` | 现有 Bot 的 Channel access token，用于获取群名称。原图片功能也需要它。 |
| `LINE_SHEETS_GAS_URL` | 下文现有 Apps Script Web App 更新后的 `/exec` 地址。 |
| `LINE_SHEETS_BRIDGE_KEY` | 自己生成的随机连接密钥，与 Apps Script 的同名脚本属性完全一致。建议用 32 个随机字节，例如 `node -p "require('node:crypto').randomBytes(32).toString('hex')"`。 |

沿用 LINE Developers 现有的 `/api/line/webhook`。符合条件的文本交给 `line-text-ingest-background` 后，Webhook 即可响应 LINE。后台任务再向 GAS 写表。队列提交失败时可由 LINE Webhook 重新发送，后台调用 GAS 失败时由 Netlify 后台函数重试。

排查写入问题时，在 Netlify 函数日志查看 `line-text-ingest-background`。`stored` 包含已经写过的去重事件，`unbound` 表示群还没绑定。`GAS_BRIDGE_KEY` 表示连接密钥不一致，`GAS_DEPLOYMENT` 表示 GAS 部署版本未更新，`GAS_SHEETS_SERVICE` 表示 Sheets 高级服务未启用，`GAS_SHEET_ACCESS` 表示 GAS 执行账号无法访问表格。

## 现有 Apps Script 项目

1. 从 `C:\Users\ESP\Downloads\caution-bot\gas` 添加 `line-text-sheets.gs` 和 `line-text-gemini.gs`，并更新 `caution-sheets.gs`、`daily-template-sheet.gs`。添加高级服务 **Google Sheets API (Sheets v4)**，或者合并新版 `appsscript.json` 的 `dependencies`。如果项目关联标准 Google Cloud 项目，在该项目启用 Google Sheets API。
2. 新增脚本属性 `LINE_SHEETS_BRIDGE_KEY` 和 `GEMINI_API_KEY`。可选 `LINE_GEMINI_MODEL`，默认 `gemini-3.1-flash-lite`。Gemini 调用由 GAS 发起，Netlify 上用于现有图片功能的 Gemini 密钥继续由图片功能使用。
3. 更新现有 Web App 部署。在 Apps Script 的「トリガー」页面选择函数 `runLineTextGemini`、事件来源「時間主導型」，再按需要选择执行时间。已创建每分钟触发器时，编辑那一条触发器并调整间隔。
4. 网站登录后打开 `/line-text`，绑定群 ID 与 Google 表格 URL。群在 Bot 所在群里出现一条符合条件的消息后会出现在列表；绑定好之后发送的消息才写表。如果知道群 ID，也可直接输入。GAS 执行账号要有目标表格编辑权限，每张表需有 `テンプレート(記入禁止)` 标签。

## 表格行为

- `LINE` 没有标题行。A 列保存完整原文，B 列 `〇` 表示已封行，C 列保存消息元数据，D、E 列显示整理进度及诊断。B 列的 `〇` 在调用 Gemini 前写入，Gemini 失败后它也保留。追加从 A1 开始，B 未封时原文以换行追加，超过 Google 单元格容量时分行排队。
- 日期标签页按 A 状态、B 包裹号、C 收件人、D 注意内容写入。已有日期页如果仍保留旧的「荷物の種類」列，按其表头兼容写入。缺页时复制模板，旧模板的种类列只从新副本里移除。缺少日期时按这一行首条 LINE 消息的日本日期分表。已有配送登记继续按原有表格名单执行，绑定网页管理的是 LINE 收件去向。
- `要確認` 的行保留在 `LINE`，D、E 列提供状态和原因；整理完成状态与明细写入同一次 Sheets API 批更新。
