# pfk-framework 状态机验收

- 验收 id：`pfk-framework`
- kind：`feature`
- 场景：把 project-framework-kit 从临时安装/Release 下载改为固定版本 devDependency `@yakuzaryo/project-framework-kit@0.3.0`，`npm ci` 后直接使用本地 `pfk` 执行 `npm run lint`、`npm run state-machine`、`npm run verify`；`test/framework.test.mjs` 守卫 devDependency 固定版本、npm scripts、本地 CLI 可执行、`.agents/skills` 与已安装 pfk 内置 skill 一致，以及 `AGENTS.md`、PR 模板、`verify.config.json`、`.gitignore` 的框架规则与证据忽略规则，漂移即失败、同步后重跑通过；`pfk verify` 运行 doctor、按序执行 `verify.config.json` 的 checks、校验声明的 artifacts 并写 manifest，verdict 为 pass/fail/inconclusive，完成门槛要求 pass manifest 的 `git_sha` 等于最终提交且工作区干净。
- 基线提交：`29be1d1`
- 改动提交：`7da0c4a`
- 定义文件：`acceptance.yaml`
- 证据记录：`evidence.json`

## 状态机图

| machine id | 说明 | SVG | PNG |
| --- | --- | --- | --- |
| `pfk-integration` | `package.json` 声明固定版本 devDependency `0.3.0` 与 `pfk lint` / `pfk state-machine` / `pfk verify` scripts；`npm ci` 安装本地 pfk 后，`test/framework.test.mjs` 的 4 个测试依次守卫 devDependency/scripts、本地 `dist/cli.js version --json`、`.agents/skills` 与已安装内置 skill 一致、`AGENTS.md` / PR 模板 / `verify.config.json` / `.gitignore` 集成；任一项断言失败则 `npm test` 非 0 退出，按已安装 pfk 同步后重跑通过。 | `pfk-integration.svg` | `pfk-integration.png` |
| `verify-gate` | `pfk verify run --feature mailbox`：doctor 预检 Node/git/配置/`no-comment lint`/工作区，通过后按 `verify.config.json` 顺序执行 mailbox 的 4 个 check（`npm test`、`npm run lint`、`node scripts/e2e-dsh-tools.mjs`、`node scripts/e2e-dsh.mjs`），校验声明的 artifacts，写 manifest / `latest.json` / decisions；verdict 为 `pass`（exit 0）/ `fail`（exit 1）/ `inconclusive`（exit 2），完成门槛要求 pass manifest 的 `git_sha` 等于最终提交且工作区干净。 | `verify-gate.svg` | `verify-gate.png` |

## 图与哈希（来自 evidence.json）

- 定义 `acceptance.yaml`：13947 bytes，sha256 `8ae031d11b0a8320ce556c6b2e17d28d27a9cc31500ef144103ee19f464f6b44`
- `pfk-integration.svg`：27145 bytes，2118×1584，sha256 `13de9ca6732d41f9dab65c26495017895df1efc49e6e6efa222cf983f3d7b011`
- `pfk-integration.png`：924189 bytes，4236×3168，sha256 `df941a1ec1e79de8c397010a21b308fa4fcd488d3b8b7c7cdd2417ba7558015c`
- `verify-gate.svg`：30193 bytes，4675×1263，sha256 `63b53aa83d1222f1549602e5cd14f191cd2a374e62b7f9204f935a31f22a158c`
- `verify-gate.png`：1272695 bytes，9350×2526，sha256 `335aad34335f1b5c48761a5dd83029f3f019fc25572f1e894ac64adc3ff338c3`

## PR 附件链接

- PR #6：https://github.com/YakuzaMeikyu/dsh-email-mailbox/pull/6
- `pfk-integration.png`：https://github.com/user-attachments/assets/cba263dc-a7e3-4cc8-82b6-840a3edb936a
- `pfk-integration.svg`：https://github.com/user-attachments/assets/2ab1b6f9-f076-4342-88c3-f0cb4e4ad215
- `verify-gate.png`：https://github.com/user-attachments/assets/9878ece2-df49-432e-96ce-a7c468149b84
- `verify-gate.svg`：https://github.com/user-attachments/assets/9ee4be0e-5335-4317-9e14-6c0b26b85b29
