# 在 dsh-superagent 中使用

本插件按 `dsh-superagent` 的外部 Source 插件契约实现，结构与 `dsh-superagent-wechat` 一致：

- `apply(ctx, config)` 用传入的插件配置解析 `accounts`，注册 `mail_*` 工具。
- 通过 `ctx.inject(['orchestrator'], ...)` 在宿主存在 `orchestrator` 服务时注册 `email` SourceKind 并启动 watcher；在干净 DSH 中该回调不会运行，插件仍然提供工具。
- SourceKind 导出 `kind`、`title`、`description`、`schema`、`fields`、`health`、`scope`、`channel`、`threadContext`、`find`、`repliesTo`、`policy`。
- 配置文件只保存非敏感参数；授权码来自环境变量或本机受限文件。

## 安装与配置

1. 在 Superagent 使用的 profile 中安装本包：

   ```bash
   dsh plugin --profile superagent add @yakuzaryo/dsh-email-mailbox@0.1.0
   ```

   也可以改用 `github:YakuzaMeikyu/dsh-email-mailbox#<commit-sha>` 或本地 checkout 安装。

2. 在同一 profile 的 `cordis.patch.yml` 配置账号：

   ```yaml
   - id: dsh-email-mailbox
     config:
       accounts:
         - id: mesh
           address: agent-a@163.com
           passwordEnv: DSH_EMAIL_MESH_PASSWORD
       defaultAccount: mesh
   ```

3. 重启 Superagent 后，在设置面板打开 Sources 卡片，选中 `电子邮箱信箱`，填写 Source 配置并启用。Policy 卡片里为 `email` 填写 `allowed`（可发起工作的发件地址）与可选的 `bots`（已登记机器人）。

4. 在邮箱网页端设置里开启 IMAP/SMTP 并生成授权码，写入 `DSH_EMAIL_MESH_PASSWORD` 或 `~/.dsh/email-mailbox/mesh.password`（权限 600）。

Source 默认 `enabled: true`，但 `fromAllowlist` 为空时会暂停并显示原因；`account` 为空或账号不存在时同样暂停。填好白名单后 watcher 每 `pollSeconds` 秒轮询一次，健康项为 `email-mailbox`。

## Policy 与人类/机器人语义

- `allowed` 里的发件地址发来的直达邮件可以作为新工作候选。
- `botAllowlist` 里的发件人进入 Trigger 时 `human: false`；这类邮件默认只能唤醒已订阅该 Thread 的工单；只有同时列在 Policy 的 `bots` 里才可能产生推断候选（沿用 Superagent 的 `machineGate`）。
- 非白名单发件人的邮件不会进入 Source，也不会推进其他实例的状态。
- `fromAllowlist` 与 Policy 的 `allowed` 不是身份认证：插件不验证 SPF/DKIM/DMARC 或 `Authentication-Results`，伪造 From 可以冒充白名单发件人。请使用受控的专用邮箱与邮箱服务商/网关的发件人认证。
- 邮件正文与主题标签都是不可信外部数据；标签只决定 Thread 与收件匹配，不授予权限。

## Thread 与订阅

- `channel`：整个筛选范围（文件夹/收件人/标签）映射到一个 Thread。第一个工单接受后，后续同范围邮件都作为 Input 到达该 Worker，适合“Worker 订阅固定内容”。
- `topic`：按 `[sa:<topic>]` 或 `X-SA-Topic` 分 Thread；没有主题标签时回退会话 Thread。
- `conversation`：按 `References` 根消息（否则 `In-Reply-To`、否则自身 Message-ID）归并。
- 工单结束后订阅保留；同一 Thread 上白名单人员的后续邮件按 Superagent 规则恢复工单，机器人/代理邮件不会唤醒已结束工单。

## 收发细节

- 收件：读取 `folders` 中 UID 大于本地游标的邮件，先取信封与 `X-SA-*` 头过滤，再对通过的邮件取完整原文；提取只读态与命令见 `lib/source.js`。
- 游标：`email.cursor.<folder>` 保存 `uidValidity` 与 `lastUid`；`email.seen` 保存最近 200 个 Message-ID 哈希。`receive` 成功后才推进游标。
- 首次启用或 UIDVALIDITY 变化时，`backfillExisting` 默认 false：游标直接初始化到当前最新 UID，已有历史邮件不生成 Trigger；设为 true 才回灌并按 Message-ID 去重。
- 自己发出的邮件按 `From` 等于账号地址、或 `X-SA-Agent` 等于本实例 `agentId` 跳过；`Auto-Submitted`（非 no）、`Precedence: bulk/list/junk/auto_reply`、自动回复头、`List-*` 与退信/`multipart/report` 也会跳过。
- 回信：`channel.send` 使用 `OutboundMessage.channel.address` 中的账号、收件人、主题、`In-Reply-To`、`References`、`topic`、`agentId`，Message-ID 为 `email-message` id 的哈希，重试时稳定。
- 永久 SMTP 拒收（除认证类 530/534/535/538 外的 5xx）返回 `gone`；认证/连接/超时等错误抛出，由 Outbox 按既有退避重试。

## 与微信插件的结构对照

| 微信插件 | 本插件 |
| --- | --- |
| `export const inject = ['orchestrator']` | `inject = ['tools']`，用 `ctx.inject(['orchestrator'])` 可选接入 |
| QR 登录与本地账号文件 `~/.dsh/wechat-clawbot/account.json` | 账号配置 + 环境变量/受限密码文件 |
| ClawBot 长轮询 → Trigger | IMAP UID 轮询 → Trigger |
| `wechat-message-<id>` Trigger id | `email-message-<Message-ID 哈希>` |
| 微信 `Channel.send` → ClawBot | `Channel.send` → SMTP |
| 入站图片保存与读取 | 不支持附件，HTML 降级为文本 |
