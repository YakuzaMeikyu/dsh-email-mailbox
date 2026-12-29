import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("GitHub Actions workflows install pfk from npm instead of downloading a release binary", () => {
  for (const workflowName of ["ci.yml", "publish.yml"]) {
    const workflow = readFileSync(join(root, ".github", "workflows", workflowName), "utf8");
    assert.doesNotMatch(workflow, /project-framework-kit\/releases\/download/, workflowName + " 不应再从 GitHub Release 下载 pfk");
    const install = workflow.match(/npm install -g @yakuzaryo\/project-framework-kit@\d+\.\d+\.\d+/);
    assert.ok(install, workflowName + " 应从 npm 安装固定版本的 pfk");
    assert.ok(workflow.indexOf("npm run lint") > install.index, workflowName + " 应先安装 pfk 再运行 npm run lint");
  }
});
