# 开发与验证

## 环境

- Node.js 24.22.3+ 或 26.13.1+（与 DSH 保持一致）；本仓库在 Node 26 上验证。
- npm；运行 DSH 集成脚本还需要 PATH 上有 `dsh` 与 `pnpm`。
- `npm run lint` / `npm run verify` 需要 `pfk`（project-framework-kit 0.2.3+）在 PATH。

```bash
npm ci
npm test
npm run lint
```

## 测试地图

- `test/message.test.mjs`：Message-ID 归一化、主题/头部标签、引用裁剪、HTML 降级、UTF-8 裁剪、References、线程映射、MIME 解析。
- `test/config.test.mjs`：账号/插件/Source/Policy 配置校验、默认值、凭据解析。
- `test/source.test.mjs`：Trigger 构造、过滤、机器人标记、自动化/退信跳过、首次启用历史跳过与显式回灌、线程模式、UID 游标与 UIDVALIDITY、receive 失败重试、批量上限、abort、watcher 健康、Channel 回信与失败分类、SourceKind 契约。
- `test/tools.test.mjs`：`apply` 注册工具与可选 orchestrator 注入、四个工具的参数校验与输出、只读列表/读取、回复线程头、`allowedRecipients` 外发白名单、bundle 清单。
- `test/mailbox.test.mjs`：用 `hoodiecrow-imap` 启动本地 IMAP、用 `smtp-server` 启动本地 SMTP，驱动真实 `imapflow`/`nodemailer`/`mailparser` 完成发送、列表、读取、回复、Source 轮询与 Channel 回信，并断言未修改 `\Seen` 标志。

测试不读取真实邮箱凭据，也不访问外网。

## 验证框架

本仓库用 project-framework-kit（`pfk`）管理验证清单：

```bash
npm run verify -- doctor
npm run verify -- run --feature mailbox
npm run verify -- latest
```

`verify.config.json` 中的 `mailbox` feature 依次执行：

1. `npm test`
2. `npm run lint`
3. `node scripts/e2e-dsh-tools.mjs`：用已安装 DSH 的 `@deepseek-ai/dsh-tools` 校验工具参数与输出 JSON Schema。
4. `node scripts/e2e-dsh.mjs`：在临时 `DSH_HOME` 里用 `dsh plugin --profile mailbox add <本仓库>` 安装，再 `--dump-config` 确认 bundle 层被组合。

完成标准：manifest `verdict=pass`、`git_sha` 等于最终提交、工作区干净。manifests 位于 `.task/evidence/`（已忽略，不入库）。

## 状态机证据

功能更新后由独立 subagent 读取最终源码、测试与 diff，在 `state-machine-evidence/acceptance/<id>/acceptance.yaml` 绘制并运行：

```bash
npm run state-machine -- validate state-machine-evidence/acceptance/<id>/acceptance.yaml
npm run state-machine -- render state-machine-evidence/acceptance/<id>/acceptance.yaml
```

仓库只提交 `acceptance.yaml`、`evidence.json` 与 `README.md`；PNG/SVG/HTML 不提交，作为 PR 附件给人类审核。

## 边界与扩展点

- 新增 IMAP 行为时优先通过 `lib/source.js` 中可注入的 `createImap` / `lib/mailbox.js` 的客户端封装测试；本地协议级测试用 hoodiecrow。
- 新增外发行为时保持 `sendMail` 的单行头部校验与 Message-ID 幂等；失败分类集中在 `isPermanentSmtpFailure`。
- 真实账户上线前仍需在 dsh-superagent profile 实装一次并做低敏邮箱联调；CI 只跑本地 IMAP/SMTP 与假 orchestrator。
- 凭据永远只通过 `resolvePassword` 读取，不进入日志、Source 配置或 manifest。
