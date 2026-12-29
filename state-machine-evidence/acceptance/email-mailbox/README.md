# email-mailbox 状态机验收

- 验收 id：`email-mailbox`
- kind：`feature`
- 场景：DSH 插件 `dsh-email-mailbox` 注册 `mail_send` / `mail_reply` / `mail_list` / `mail_read` 工具，并在 dsh-superagent 中注入 orchestrator 的 `email` SourceKind 与 Channel；IMAP 只读轮询白名单邮件生成 Trigger（默认不回灌既有历史、跳过自动化/退信邮件），Channel 回信经 SMTP 返回 `sent` / `gone` / 抛出重试。
- 基线提交：`dfc72d8`
- 改动提交：`01e89b0`
- 定义文件：`acceptance.yaml`
- 证据记录：`evidence.json`

## 状态机图

| machine id | 说明 | SVG | PNG |
| --- | --- | --- | --- |
| `imap-polling` | `watchEmailSource` / `pollSourceOnce`：启动与部署检查、读取 Source 配置、暂停分支、注入凭据并连接 IMAP、只读锁与游标/UIDVALIDITY（按 `backfillExisting` 跳过历史或回灌）、过滤与解析（含 `automatedReason`）、生成 Trigger、`source.receive`、游标推进、成功等待与失败退避/健康 error、中止与 AbortError。 | `imap-polling.svg` | `imap-polling.png` |
| `channel-reply` | `sendEmailReply` / `channel.send`：OutboundMessage、解析账号与收件人、凭据缺失、构造校验、SMTP、`sent` / `gone`（永久失败含 5xx，认证码除外）/ 抛出重试。 | `channel-reply.svg` | `channel-reply.png` |

## 图与哈希（来自 evidence.json）

- 定义 `acceptance.yaml`：18433 bytes，sha256 `de854dad34cbb141970a88f707e4e7298ffc6bb7b40871d499171a92d626dea6`
- `imap-polling.svg`：55828 bytes，2630×3516，sha256 `8c81e92329117535109d830adbed955146931fe755b54d2451f2a89bb649447e`
- `imap-polling.png`：2097075 bytes，5260×7032，sha256 `ebd92689bd960a4a596804349c50c1a9c7d16c4ad66433f21dbc2e9302177083`
- `channel-reply.svg`：24397 bytes，3668×1445，sha256 `931dba9b71d72bfb81a5c9be08c2d403e86563cd4dca52932c3f16d97a690721`
- `channel-reply.png`：850256 bytes，7336×2890，sha256 `6ba351f9c2cdca8a67e6e04d624d98911853397106d7cda91cc081301255ff09`

## PR 附件链接

- PR #1（初版，已合并）：https://github.com/YakuzaMeikyu/dsh-email-mailbox/pull/1
- PR #2（审查修复与状态机更新）：https://github.com/YakuzaMeikyu/dsh-email-mailbox/pull/2
- `imap-polling.png`：https://github.com/user-attachments/assets/752c8c64-9423-4342-9a30-fecbaadeeed7
- `imap-polling.svg`：https://github.com/user-attachments/assets/747814e6-ec34-403e-9e3f-91c1cb1ccea7
- `channel-reply.png`：https://github.com/user-attachments/assets/71a264fd-467b-4c65-b863-be646b299b9c
- `channel-reply.svg`：https://github.com/user-attachments/assets/dd9d0572-8025-40dd-b919-80d93dc92e14
