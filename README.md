# dsh-email-mailbox

把电子邮箱接成 DSH 的信箱插件：既可以装进干净的 DSH profile 当工具用，也可以被 `dsh-superagent` 当作 `email` Source/Channel 调用。它和 `dsh-superagent-wechat` 一样是独立插件包，发布为 npm 包 `@yakuzaryo/dsh-email-mailbox`，代码与文档都在本公开仓库维护。

- 纯 JavaScript ESM，无构建步骤；从 npm 或 git 安装后直接加载（不需要 `prepare` 或构建许可）。
- 依赖真实邮件库：`imapflow`（IMAP）、`nodemailer`（SMTP）、`mailparser`（MIME 解析）。
- 独立 DSH：注册 `mail_send`、`mail_reply`、`mail_list`、`mail_read` 四个模型工具。
- `dsh-superagent`：当宿主提供 `orchestrator` 服务时，注册 `email` SourceKind 与 Channel：IMAP 只读轮询进 Trigger/Thread，SMTP 回信走 Outbox。

## 安装

### 在干净的 DSH profile 中

```bash
dsh --profile mailbox --from-default-profile web
dsh plugin --profile mailbox add @yakuzaryo/dsh-email-mailbox@0.1.0
dsh --profile mailbox
```

也可以安装 git 分支或本地 checkout：

```bash
dsh plugin --profile mailbox add github:YakuzaMeikyu/dsh-email-mailbox#<commit-sha>
dsh plugin --profile mailbox add /path/to/dsh-email-mailbox
```

安装后 profile 的 `dsh.profile.bundles` 会包含 `@yakuzaryo/dsh-email-mailbox`，本包的 bundle patch 会自动插入插件行。没有配置账号也能加载，只是四个工具执行时会提示先配置账号。

### 在 dsh-superagent 中

```bash
dsh plugin --profile superagent add @yakuzaryo/dsh-email-mailbox@0.1.0
```

`dsh-superagent` 的 profile 里已有 `orchestrator` 服务，因此同一个插件会自动注册 `email` SourceKind。安装方式与 `dsh-superagent-wechat` 一样，只是本仓库自身带 `dsh.bundle`，由 `dsh plugin add` 负责把插件行加入 profile。

## 配置账号

两个使用方式都在 profile 根目录的 `cordis.patch.yml` 里给插件行配置邮箱账号（独立 DSH 与 Superagent 相同）：

```yaml
- id: dsh-email-mailbox
  config:
    accounts:
      - id: mesh
        address: agent-a@163.com
        passwordEnv: DSH_EMAIL_MESH_PASSWORD
    defaultAccount: mesh
```

独立 DSH 配置好账号后即可直接使用 `mail_*` 工具。Superagent 还需要在设置面板的 Sources 卡片选择账号、文件夹、收件地址或代理标签、发件人白名单与线程映射，并在 Policy 里填入允许发起工作的人；详见 [docs/superagent.md](docs/superagent.md)。

## 账号与凭据

插件只接受两种凭据来源，配置里不会保存明文密码：

1. `passwordEnv`：环境变量名，运行时读取其值。
2. `passwordFile`：密码文件路径；默认是 `$DSH_HOME/email-mailbox/<accountId>.password`（`DSH_HOME` 默认 `~/.dsh`），建议权限 `600`。

```bash
install -d -m 700 ~/.dsh/email-mailbox
install -m 600 /dev/null ~/.dsh/email-mailbox/mesh.password
printf '%s' '邮箱授权码' > ~/.dsh/email-mailbox/mesh.password
```

QQ、163、126、Foxmail、Gmail 的默认 IMAP/SMTP 主机按地址域名自动推断；其他域名需要显式配置 `imapHost` / `smtpHost`。465 端口默认隐式 TLS，993 端口默认 TLS；改成 143/587 时默认关闭直接 TLS。QQ/163 需要在网页邮箱里开启 IMAP/SMTP 并使用授权码（不是登录密码）。

完整配置字段：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `accounts[].id` | 必填 | 账号 ID，字母/数字/`_`/`-` |
| `accounts[].address` | 必填 | 邮箱地址，也是 IMAP/SMTP 登录用户名 |
| `accounts[].imapHost` / `imapPort` / `imapSecure` | 按域名推断 / 993 / true | IMAP 服务器 |
| `accounts[].smtpHost` / `smtpPort` / `smtpSecure` | 按域名推断 / 465 / true | SMTP 服务器 |
| `accounts[].fromName` | 空 | 发件显示名 |
| `accounts[].passwordEnv` | 空 | 授权码环境变量名；优先于文件 |
| `accounts[].passwordFile` | `$DSH_HOME/email-mailbox/<id>.password` | 授权码文件 |
| `accounts[].timeoutMs` | 30000 | IMAP/SMTP 超时，1000–300000 |
| `defaultAccount` | 第一个账号 | 工具未传 `account` 时使用 |
| `maxBodyBytes` | 262144 | 工具读取/触发正文的字节上限（1024–1048576） |
| `maxOutboundBytes` | 1048576 | 外发正文的字节上限（1024–10485760） |
| `allowedRecipients` | `[]` | 可选收件地址白名单；非空时 `mail_send` 与 `mail_reply` 只能发给名单内地址（数组元素可为地址字符串或 `{ address }`） |

## 独立 DSH 工具

| 工具 | 参数 | 行为 |
| --- | --- | --- |
| `mail_send` | `to`、`subject`、`body`，可选 `account`、`inReplyTo`、`references` | 通过 SMTP 发纯文本邮件，返回确定性 Message-ID、accepted/rejected |
| `mail_reply` | `uid`、`body`，可选 `folder`（默认 INBOX）、`account` | 按 UID 读取原邮件，向原发件人回复并保留主题/`In-Reply-To`/`References` |
| `mail_list` | 可选 `folder`、`limit`（1–50，默认 20）、`account` | 列出最近邮件的信封元数据（uid、主题、发件人、收件人、日期、大小） |
| `mail_read` | `uid`，可选 `folder`、`account` | 按 UID 读取纯文本正文；HTML 降级为文本，附件忽略，正文按配置限字节 |

`mail_list` / `mail_read` 使用只读的 IMAP 会话与 `BODY.PEEK`，不会修改 `\Seen` 等服务器标志，也不会移动或删除邮件。工具返回的邮件正文是不可信外部内容，`mail_read` 的展示会明确标注这一点。

## dsh-superagent 接入

插件在 `orchestrator` 服务可用时注册 `email` SourceKind；每个 Superagent 控制面一个 `email` Source 实例。

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `account` | 空 | 插件 `accounts` 里的账号 ID |
| `folders` | `INBOX` | 只读轮询的文件夹列表 |
| `recipients` | 空 | 本实例收件地址；为空且未设 `agentId` 时接收所有白名单发件人邮件 |
| `agentId` | 空 | 匹配 `[<tagPrefix>-to:<agentId>]` 标签或 `X-SA-To` 头 |
| `fromAllowlist` | 空 | 允许进入的完整发件地址；为空时 Source 保持暂停 |
| `botAllowlist` | 空 | 这些发件人标为非人类：只送达已订阅工单，除非 Policy 的 `bots` 列出 |
| `tagPrefix` | `sa` | 主题标签前缀 |
| `threadMode` | `topic` | `channel` / `topic` / `conversation` |
| `pollSeconds` | 30 | 轮询间隔，10–300 秒 |
| `maxFetchPerPoll` | 20 | 每轮每个文件夹最多处理的邮件数 |
| `maxBodyBytes` | 262144 | 进入 Trigger 的正文字节上限 |
| `maxInboundMessageBytes` | 5242880 | 单封邮件原始大小上限 |
| `backfillExisting` | `false` | 首次启用或 UIDVALIDITY 变化时是否把邮箱里已有的历史邮件也纳入 Trigger；默认关闭，从当前最新 UID 之后开始 |

线程映射：

| `threadMode` | Thread id | 用途 |
| --- | --- | --- |
| `channel` | `channel:<account>:<folder>` | 一个工单订阅整个文件夹（固定内容） |
| `topic` | `topic:<account>:<topic>` | 按主题标签分流；无标签回退 `conversation` |
| `conversation` | `conversation:<account>:<hash>` | 按 `References` 根、`In-Reply-To` 或自身 Message-ID 归并会话 |

邮件信封约定：

```text
Subject: [sa:debug-mesh] [sa-to:agent-a] 联调请求：检查同步队列
From: alice@example.com
To: agent-a@163.com
Message-ID: <20261229.123456.abc@163.com>
In-Reply-To: <parent@163.com>
References: <root@163.com> <parent@163.com>

第一行摘要
其余为纯文本内容
```

- 路由标签可来自主题里的 `[sa:<topic>]` 与 `[sa-to:<agentId>]`，也可来自 `X-SA-Topic` 与 `X-SA-To` 邮件头。
- Trigger id 由 Message-ID 的 SHA-256 确定；没有 Message-ID 时由账号/文件夹/UIDVALIDITY/UID 生成。UID 游标与已见 Message-ID 存在 Source 的 state 中，读取成功 `receive` 后才推进；`receive` 失败时从失败邮件重试。
- 首次启用或 UIDVALIDITY 变化且 `backfillExisting` 为 false 时，先把游标初始化到当前最新 UID，历史邮件不会被回灌成工单；只有之后到达的邮件会被处理。需要回灌历史时显式打开 `backfillExisting`，此时按 Message-ID 去重。
- `Auto-Submitted`（值不是 `no`）、`Precedence: bulk/list/junk/auto_reply`、`X-Autoreply`/`X-Autorespond`、`List-*`、`X-Failed-Recipients` 与 `multipart/report` 退信会被跳过，避免自动回复/退信循环。
- 本实例自己发出的邮件（`From` 是账号地址）以及带自身 `X-SA-Agent` 头的邮件会被跳过。
- 引用历史（`>` 行、签名分隔线、`Original Message`/`On ... wrote:` 等）会被裁剪后再进入 Trigger。
- 回信由 `channel.send` 经 SMTP 发出：`To` 是原发件人，主题加 `Re:` 保留标签，`In-Reply-To`/`References` 维持会话，Message-ID 由 OutboundMessage id 确定性生成，供 Outbox 重试去重。除认证类（530/534/535/538）外的 5xx 永久失败返回 `gone`，认证与网络错误抛出以便重试。

## 安全边界

- 邮件内容一律按不可信输入处理；只取纯文本，HTML 降级为文本，附件忽略，不渲染、不执行。
- 收件必须在 `fromAllowlist` 中；新工作还需 Superagent Policy 的 `allowed` 或 admission 规则授权。
- **From 不是身份认证**：本插件不验证 SPF/DKIM/DMARC，也不验证 `Authentication-Results`；白名单与 Policy 的 `allowed` 只是路由和授权名单，伪造的发件人地址仍可能冒充名单内的人。请使用仅受控账号可发信的专用邮箱、依赖邮箱服务商/网关的发件人认证，且不要用这个通道承载高敏授权或密钥。
- 配置非空 `allowedRecipients` 后，模型工具 `mail_send` / `mail_reply` 只能发往名单内地址；Superagent 的 Channel 回信仍只回复已进入 Source 的白名单发件人，不受该工具名单影响。
- 多机共用邮箱时每台机器各自维护游标，只用 `BODY.PEEK` 只读读取，不依赖 `\Seen`、移动或删除协同。
- 插件日志与健康信息不打印正文和凭据；配置里只放凭据引用。
- 幂等语义是至少一次投递、按 Message-ID 去重；邮件延迟、服务商限流与垃圾邮件判定仍需真实账号评估。

## 验证

```bash
npm ci
npm test
npm run lint
npm run verify -- run --feature mailbox
```

- `npm test`：配置/解析/线程/游标/工具/插件注册单测，并用本地 hoodiecrow IMAP 与 smtp-server SMTP 配合真实 `imapflow`/`nodemailer`/`mailparser` 跑通收发、回复与只读轮询。
- `npm run lint`：project-framework-kit 的禁止注释检查（需 `pfk` 0.3.0+，可执行 `npm install -g @yakuzaryo/project-framework-kit@0.3.0`；CI 同样从 npm 安装）。
- `verify` 的 manifest 位于 `.task/evidence/<run-id>/manifest.json`，`verdict=pass` 且 `git_sha` 必须是最终提交、工作区干净。
- 工具契约还会用已安装 DSH 的 `@deepseek-ai/dsh-tools` 校验；`dsh plugin add` 会在全新 `DSH_HOME` 里安装 `npm pack` 生成的 tarball 并验证 bundle 安装与配置组合。

开发细节见 [docs/development.md](docs/development.md)。

## 发布

npm 包名为 `@yakuzaryo/dsh-email-mailbox`，发布到 `https://registry.npmjs.org`。推送 `v<version>` tag 会触发 `.github/workflows/publish.yml`，校验 tag 与 `package.json` 版本一致后运行测试、lint 与 DSH 安装检查，再执行 `npm publish --access public --provenance`（已存在同版本则跳过；CI 需要 npm Trusted Publishing 或 `NPM_TOKEN` secret）。本地发布可在已登录 npm 的环境执行：

```bash
npm run verify -- run --feature mailbox
npm publish --access public --registry=https://registry.npmjs.org
```

## 剩余限制

- 当前只实现 UID 轮询（默认 30 秒，最低 10 秒），没有 IMAP IDLE；163 预登录未声明 IDLE，轮询是兼容基线，QQ 的 IDLE 可后续作为可选项加入。
- 每个 Superagent 控制面只有一个 `email` Source 实例；多邮箱/多订阅通过在 Source 配置里切换账号与文件夹、或多台 Superagent 实例实现。
- 不支持附件、图片、HTML 渲染与附件下载；纯 HTML 邮件降级成纯文本。
- 仓库内自动化测试未连接真实 QQ/163 账号；真实邮箱的授权码登录、163 的 IMAP ID、限频与垃圾邮件判定需要人工用低敏专用邮箱验收。
- `dsh-superagent` 的自动化测试使用假 orchestrator 与真实 Cordis/DSH 工具契约做验证，没有在 CI 中拉起真实的 `dsh-superagent` 控制面；上线前应在一个 profile 中实装并完成一次真实邮箱联调。
