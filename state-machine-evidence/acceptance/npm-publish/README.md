# npm-publish 状态机验收

- 验收 id：`npm-publish`
- kind：`pr`
- 场景：把 `dsh-email-mailbox` 发布为 npm 包 `@yakuzaryo/dsh-email-mailbox`：GitHub Actions 在 `v*` tag 上校验 tag 与 `package.json` 版本一致，串行执行 `npm ci`、测试、lint、工具契约与 DSH profile 安装检查，再按 registry 同版本是否已存在决定 `npm publish --access public --provenance` 或幂等跳过；同时校验作用域包名、`publishConfig`、bundle 清单、`npm pack` 文件集合、全新 DSH profile 的 tarball/registry 安装与 `--dump-config` 组合结果，以及四个工具的注册与可选 orchestrator `email` SourceKind。
- 基线提交：`c2e4df0`
- 改动提交：`5523a21`
- 定义文件：`acceptance.yaml`
- 证据记录：`evidence.json`

## 状态机图

| machine id | 说明 | SVG | PNG |
| --- | --- | --- | --- |
| `publish-workflow` | `.github/workflows/publish.yml`：`v*` tag 触发、Node 26.13.1、tag 与版本校验、安装 pfk/pnpm/DSH CLI、`npm ci`、`npm test`、`npm run lint`、`e2e-dsh-tools.mjs`、`e2e-dsh.mjs`、`npm view` 版本探测、`npm publish` 成功或同版本跳过，以及各步骤失败分支。 | `publish-workflow.svg` | `publish-workflow.png` |
| `package-install` | `test/package.test.mjs` 的包清单/作用域包名与 `cordis.patch.yml` 断言、`npm pack --dry-run` 内容校验；`scripts/e2e-dsh.mjs` 生成 tarball，在临时 `DSH_HOME` 的全新 mailbox profile 安装（e2e 用 tarball，README 记录 registry 安装），校验 `dsh.profile.bundles` 与 `--dump-config` 的 bundle 层和插件行，失败抛错并清理。 | `package-install.svg` | `package-install.png` |
| `tool-contract` | `scripts/e2e-dsh-tools.mjs`：定位已安装 DSH、加载 `@deepseek-ai/dsh-tools`/`@deepseek-ai/cordis`、逐项校验 `mail_send`/`mail_reply`/`mail_list`/`mail_read` 参数与输出 Schema 及 render、注册四个工具、校验可选 orchestrator 的 `email` SourceKind 与 watcher `paused` 健康上报。 | `tool-contract.svg` | `tool-contract.png` |

## 图与哈希（来自 evidence.json）

- 定义 `acceptance.yaml`：16665 bytes，sha256 `99a57559a5942f3de4eb5fcd3b93b4c1817a62283ca83350e05f50009ec71a7d`
- `publish-workflow.svg`：28396 bytes，5687×1288，sha256 `62d054512ffcd790f23f13fbced53a8dd26b6458d08ccdc76f26ebf9da4cd54b`
- `publish-workflow.png`：1186828 bytes，11374×2576，sha256 `ec8655d72232c42b5a9d9de35d800de238cc6912a70cd2bfd134b3f67ba1a65e`
- `package-install.svg`：25921 bytes，4100×1199，sha256 `c550a7618e2f5b856a648ff0329ed91b1c6371f3344c46258fa78a23db438012`
- `package-install.png`：980448 bytes，8200×2398，sha256 `e0cee93b4226eb6fab932238985533e130302c258e059a5ecdb64303bfef89df`
- `tool-contract.svg`：22926 bytes，3995×1127，sha256 `66729814a38330fb6a86577fbf05be3dc097067545f3f9d86a177d93196fd555`
- `tool-contract.png`：736296 bytes，7990×2254，sha256 `e6de561c5a830ad8176139166606e7acb274d83024fe2915b8b612d836b28b8a`

## PR 附件链接

PR：https://github.com/YakuzaMeikyu/dsh-email-mailbox/pull/3#issuecomment-8182860548

- `publish-workflow.png`：https://github.com/user-attachments/assets/3a002de4-e9ce-4be7-b2e0-1d10af1b33c0
- `publish-workflow.svg`：https://github.com/user-attachments/assets/35d13b20-fe6e-4cff-8511-a26d16960e6f
- `package-install.png`：https://github.com/user-attachments/assets/e2c64780-25fd-4728-88c4-0a893fac5c94
- `package-install.svg`：https://github.com/user-attachments/assets/98ba8e3a-c253-4e55-b6ff-944598e1f5f7
- `tool-contract.png`：https://github.com/user-attachments/assets/d2bb93fb-3fbb-4a48-8505-78c77475d864
- `tool-contract.svg`：https://github.com/user-attachments/assets/914d827a-4cce-4a5e-8bca-02bbae63f635
