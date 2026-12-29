# email-mailbox 状态机验收

- 验收 id：`email-mailbox`
- kind：`feature`
- 场景：DSH 插件 `dsh-email-mailbox` 注册 `mail_send` / `mail_reply` / `mail_list` / `mail_read` 工具，并在 dsh-superagent 中注入 orchestrator 的 `email` SourceKind 与 Channel；IMAP 只读轮询白名单邮件生成 Trigger，Channel 回信经 SMTP 返回 `sent` / `gone` / 抛出重试。
- 基线提交：`fd6c014`
- 改动提交：`da84430`
- 定义文件：`acceptance.yaml`
- 证据记录：`evidence.json`

## 状态机图

| machine id | 说明 | SVG | PNG |
| --- | --- | --- | --- |
| `imap-polling` | `watchEmailSource` / `pollSourceOnce`：启动与部署检查、读取 Source 配置、暂停分支、注入凭据并连接 IMAP、只读锁与游标/UIDVALIDITY、过滤与解析、生成 Trigger、`source.receive`、游标推进、成功等待与失败退避/健康 error、中止与 AbortError。 | `imap-polling.svg` | `imap-polling.png` |
| `channel-reply` | `sendEmailReply` / `channel.send`：OutboundMessage、解析账号与收件人、凭据缺失、构造校验、SMTP、`sent` / `gone` / 抛出重试。 | `channel-reply.svg` | `channel-reply.png` |

## 图与哈希（来自 evidence.json）

- 定义 `acceptance.yaml`：17805 bytes，sha256 `8ec12421fa55ebd7b138c5f8de5d0044cdeafc87d177606582378e69b1016a4a`
- `imap-polling.svg`：53286 bytes，2630×3405，sha256 `1c53038284cb85b42815f6d740e18f4e0b5df3c33df2eda22af357616d07d69a`
- `imap-polling.png`：2002860 bytes，5260×6810，sha256 `f8d360e72c3799020da27ef07978a7d00ed95b8ab0ea4afa3bac758e9fe70ec3`
- `channel-reply.svg`：24047 bytes，3668×1400，sha256 `b1c21c189da4399f78d6a71e486163706c21987c97fa9f64592e01f6b3b86c82`
- `channel-reply.png`：835843 bytes，7336×2800，sha256 `e60ad80bc37c36caff99b9880f2b805fcb26e593dbc376324b991755bacc4c95`

## PR 附件链接

- PR：https://github.com/YakuzaMeikyu/dsh-email-mailbox/pull/1
- `imap-polling.png`：https://github.com/user-attachments/assets/ff6b270a-efd9-483f-9d23-3b282eaeb870
- `imap-polling.svg`：https://github.com/user-attachments/assets/b2f5167c-3e70-4a6c-bab1-9311eba3db80
- `channel-reply.png`：https://github.com/user-attachments/assets/bb49a782-eb9a-4710-b79f-fcfeb6cee69b
- `channel-reply.svg`：https://github.com/user-attachments/assets/8a79c093-b568-478d-9d15-3bfda07b39f3
