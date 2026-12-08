# AGENTS.md — headup-nav (HeadUp Nav, public Even Hub plugin)

给接手的 AI（Codex / Claude / Grok…）的规则。Rules for any agent working here.

1. 先读 `HANDOFF.md`（状态/未解决/下一步）、`docs/SERVICES.md`（第三方服务政策）和 `README.md`。
2. 这是**公开**插件：构建里不能出现任何个人基础设施（gist、Claw、ntfy、PC 服务、个人邮箱/姓名/本机路径）。`npm run pack` 会先跑 `scripts/audit-dist.mjs`，失败就不打包。
3. 永远不提交密钥；`.evenhub-config/`、`.env*` 已忽略。提交前 `git diff --cached` 自查。
4. 不经用户当场同意，不运行 `evenhub login/create/upload/promote`，不进 Dev Portal，不接受比赛条款，不发布。
5. 改动后：`npm test`、`npm run build` 全绿；改 UI 要用模拟器（`.\start-sim.ps1` + `node scripts/capture.mjs`）看截图。改版本号同时改 `app.json` 和 `src/app-info.ts`（测试会检查）。
6. 不要修改 `D:\GIT_PROJECT\g2-plugin`（G2 Dash 保留自己的导航，与本项目分开维护）。
7. 每次有实质进展更新 `HANDOFF.md`。
