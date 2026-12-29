# npm-publish 状态机验收

- 验收 id：`npm-publish`
- kind：`pr`
- 场景：把 `dsh-email-mailbox` 发布为 npm 包 `@yakuzaryo/dsh-email-mailbox`：GitHub Actions 在 `v*` tag 上校验 tag 与 `package.json` 版本一致，串行执行 `npm ci`、测试、lint、工具契约与 DSH profile 安装检查，再按 registry 同版本是否已存在决定 `npm publish --access public --provenance` 或幂等跳过；同时校验作用域包名、`publishConfig`、bundle 清单、`npm pack` 文件集合、全新 DSH profile 的 tarball/registry 安装与 `--dump-config` 组合结果，以及四个工具的注册与可选 orchestrator `email` SourceKind。CI 与发布工作流从 npm 安装 `@yakuzaryo/project-framework-kit@0.3.0` 提供 `pfk`（不再从 GitHub Release 下载二进制），并安装 `@deepseek-ai/dsh@latest`（不固定 DSH 版本）；`test/package.test.mjs` 断言两个工作流只安装 `@latest`，`test/workflows.test.mjs` 断言 pfk 从 npm 固定版本安装且 `npm run lint` 位于安装之后。
- 基线提交：`b344827`
- 改动提交：`38502ef`（两个工作流安装 `@deepseek-ai/dsh@latest`、`test/package.test.mjs` 断言与文档）及证据刷新提交 `9f9ce72` / 链接回填提交 `6cfb3e0`
- 定义文件：`acceptance.yaml`
- 证据记录：`evidence.json`

## 状态机图

| machine id | 说明 | SVG | PNG |
| --- | --- | --- | --- |
| `publish-workflow` | `.github/workflows/publish.yml`：`v*` tag 触发、Node 26.13.1、tag 与版本校验、从 npm 安装固定版本 `@yakuzaryo/project-framework-kit@0.3.0` 提供 pfk 与 `pnpm@12.18.0`/`@deepseek-ai/dsh@latest`、`npm ci`、`npm test`（含工作流安装断言）、`npm run lint`、`e2e-dsh-tools.mjs`、`e2e-dsh.mjs`、`npm view` 版本探测、`npm publish` 成功或同版本跳过，以及各步骤失败分支。 | `publish-workflow.svg` | `publish-workflow.png` |
| `ci-workflow` | `.github/workflows/ci.yml`：`push` main 与 `pull_request` 触发、Node 24、从 npm 安装固定版本 pfk、`pnpm@12.18.0` 与 `@deepseek-ai/dsh@latest`、`npm ci`、`npm test`（含工作流安装断言）、`npm run lint`、`e2e-dsh-tools.mjs`、`e2e-dsh.mjs` 成功，以及各步骤失败分支。 | `ci-workflow.svg` | `ci-workflow.png` |
| `package-install` | `test/package.test.mjs` 的包清单/作用域包名与 `cordis.patch.yml` 断言、`npm pack --dry-run` 内容校验、两工作流只安装 `@deepseek-ai/dsh@latest` 的断言；`test/workflows.test.mjs` 的 pfk npm 安装与 lint 顺序断言；`scripts/e2e-dsh.mjs` 生成 tarball，在临时 `DSH_HOME` 的全新 mailbox profile 安装（e2e 用 tarball，README 记录 registry 安装），校验 `dsh.profile.bundles` 与 `--dump-config` 的 bundle 层和插件行，失败抛错并清理。 | `package-install.svg` | `package-install.png` |
| `tool-contract` | `scripts/e2e-dsh-tools.mjs`：定位已安装 DSH、加载 `@deepseek-ai/dsh-tools`/`@deepseek-ai/cordis`、逐项校验 `mail_send`/`mail_reply`/`mail_list`/`mail_read` 参数与输出 Schema 及 render、注册四个工具、校验可选 orchestrator 的 `email` SourceKind 与 watcher `paused` 健康上报。 | `tool-contract.svg` | `tool-contract.png` |

## 图与哈希（来自 evidence.json）

- 定义 `acceptance.yaml`：23236 bytes，sha256 `8431ee10745a2d6210dbd7971e32703c851d92a7e7baa48fe109d7cd8fe3f324`
- `publish-workflow.svg`：29403 bytes，5687×1314，sha256 `ea8ee1320a7a3217804579d7c1b12bab7c757136cd592a0412876b66496e6a12`
- `publish-workflow.png`：1260362 bytes，11374×2628，sha256 `f00ba9727d737b44425ef73c4c7069d94c45bc0bb01479d9a59cfa89d7439409`
- `ci-workflow.svg`：23454 bytes，4749×1233，sha256 `3309f0e6a8fbd2bd38abe0bd3caa8322fe06ed985f2f6c45404fa48b0ffc8403`
- `ci-workflow.png`：980728 bytes，9498×2466，sha256 `05b785f70aa80b760e6f36248470ae9d287494f87e010ea1e597e5fd186634b1`
- `package-install.svg`：30059 bytes，4630×1301，sha256 `c54ca0461b9caf306de7382410c261ab7c06c423ad24cb90e89f8d818799244e`
- `package-install.png`：1301835 bytes，9260×2602，sha256 `f005796d01647a0e3bde840c831c4f6612772c80c3e8ddcfc7d1ab55b185dbfc`
- `tool-contract.svg`：22926 bytes，3995×1127，sha256 `bae163525d6cacf69946d4b533be19ae0fd12696f57918e128e0514fd3148dd1`
- `tool-contract.png`：736314 bytes，7990×2254，sha256 `90ea2e0d4084f4e85e93e73769acc07df1d5c06282402d8260718d2f13de4cbd`

## PR 附件链接

PR：https://github.com/YakuzaMeikyu/dsh-email-mailbox/pull/5

- `publish-workflow.png`：https://github.com/user-attachments/assets/045384f4-52a6-4908-8b60-4502e3eaa660
- `publish-workflow.svg`：https://github.com/user-attachments/assets/3cfda1ca-45a3-4edc-99cc-e6f039fc3a80
- `ci-workflow.png`：https://github.com/user-attachments/assets/6fcd4242-03fe-413a-8dd3-710e1c8c6f90
- `ci-workflow.svg`：https://github.com/user-attachments/assets/05e60f95-be3c-4be4-9e6b-e112225d3ee4
- `package-install.png`：https://github.com/user-attachments/assets/b556ebb3-c59c-4ca9-9d4a-3079b2e2ef53
- `package-install.svg`：https://github.com/user-attachments/assets/bcec2976-7156-4ed0-8073-10b71fbce2e2
- `tool-contract.png`：https://github.com/user-attachments/assets/20d5fab0-632d-4ea0-9e02-c867952b2e68
- `tool-contract.svg`：https://github.com/user-attachments/assets/7078cf70-7ac8-425e-8199-f5a82036bd80
