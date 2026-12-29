# npm-publish 状态机验收

- 验收 id：`npm-publish`
- kind：`pr`
- 场景：把 `dsh-email-mailbox` 发布为 npm 包 `@yakuzaryo/dsh-email-mailbox`：GitHub Actions 在 `v*` tag 上校验 tag 与 `package.json` 版本一致，串行执行 `npm ci`、测试、lint、工具契约与 DSH profile 安装检查，再按 registry 同版本是否已存在决定 `npm publish --access public --provenance` 或幂等跳过；同时校验作用域包名、`publishConfig`、bundle 清单、`npm pack` 文件集合、全新 DSH profile 的 tarball/registry 安装与 `--dump-config` 组合结果，以及四个工具的注册与可选 orchestrator `email` SourceKind。CI 与发布工作流改用 npm 安装 `@yakuzaryo/project-framework-kit@0.3.0` 提供 `pfk`，不再从 GitHub Release 下载二进制。
- 基线提交：`18e398e`
- 改动提交：`9b6c6c2`（工作流安装源切换、测试与文档）及本次证据刷新提交
- 定义文件：`acceptance.yaml`
- 证据记录：`evidence.json`

## 状态机图

| machine id | 说明 | SVG | PNG |
| --- | --- | --- | --- |
| `publish-workflow` | `.github/workflows/publish.yml`：`v*` tag 触发、Node 26.13.1、tag 与版本校验、从 npm 安装 `@yakuzaryo/project-framework-kit@0.3.0` 提供 pfk 与 pnpm/DSH CLI、`npm ci`、`npm test`、`npm run lint`、`e2e-dsh-tools.mjs`、`e2e-dsh.mjs`、`npm view` 版本探测、`npm publish` 成功或同版本跳过，以及各步骤失败分支。 | `publish-workflow.svg` | `publish-workflow.png` |
| `package-install` | `test/package.test.mjs` 的包清单/作用域包名与 `cordis.patch.yml` 断言、`npm pack --dry-run` 内容校验；`scripts/e2e-dsh.mjs` 生成 tarball，在临时 `DSH_HOME` 的全新 mailbox profile 安装（e2e 用 tarball，README 记录 registry 安装），校验 `dsh.profile.bundles` 与 `--dump-config` 的 bundle 层和插件行，失败抛错并清理。 | `package-install.svg` | `package-install.png` |
| `tool-contract` | `scripts/e2e-dsh-tools.mjs`：定位已安装 DSH、加载 `@deepseek-ai/dsh-tools`/`@deepseek-ai/cordis`、逐项校验 `mail_send`/`mail_reply`/`mail_list`/`mail_read` 参数与输出 Schema 及 render、注册四个工具、校验可选 orchestrator 的 `email` SourceKind 与 watcher `paused` 健康上报。 | `tool-contract.svg` | `tool-contract.png` |

## 图与哈希（来自 evidence.json）

- 定义 `acceptance.yaml`：16664 bytes，sha256 `873822883ac5ea6e53dd3a598248e567f83e1d2a155cd4fe1679e83d13a6a3b3`
- `publish-workflow.svg`：28254 bytes，5687×1276，sha256 `7f6a530f00f97a395de2e1c395dc10db0ac4268167def4aba07296d4c5d8884e`
- `publish-workflow.png`：1183866 bytes，11374×2552，sha256 `b505897b5f91e6f05e5a9cf4cc23f3725985582a540b3d1d41fdb32bf1e0db4d`
- `package-install.svg`：25921 bytes，4100×1199，sha256 `c8548dfc38799ba90f4fc4d9e19a86c50634154aa9ac6999447909be3a1da379`
- `package-install.png`：980464 bytes，8200×2398，sha256 `9521ba575d1e309d79fe8d8c31691470ecaf7007ae820ee3d40a9c4e594be9ab`
- `tool-contract.svg`：22926 bytes，3995×1127，sha256 `bae163525d6cacf69946d4b533be19ae0fd12696f57918e128e0514fd3148dd1`
- `tool-contract.png`：736314 bytes，7990×2254，sha256 `90ea2e0d4084f4e85e93e73769acc07df1d5c06282402d8260718d2f13de4cbd`

## PR 附件链接

PR：https://github.com/YakuzaMeikyu/dsh-email-mailbox/pull/4#issuecomment-8183420078

- `publish-workflow.png`：https://github.com/user-attachments/assets/0a290551-4814-4ab6-899f-1b6545c34540
- `publish-workflow.svg`：https://github.com/user-attachments/assets/2e0a86fe-10e1-4f2d-ae27-e9fe97654027
- `package-install.png`：https://github.com/user-attachments/assets/369fa48b-9195-48c9-b077-5d17860c3dbb
- `package-install.svg`：https://github.com/user-attachments/assets/65d9807a-9848-4116-80b0-242f60c84aa6
- `tool-contract.png`：https://github.com/user-attachments/assets/20d5fab0-632d-4ea0-9e02-c867952b2e68
- `tool-contract.svg`：https://github.com/user-attachments/assets/7078cf70-7ac8-425e-8199-f5a82036bd80
