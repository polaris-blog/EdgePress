# 安装（最短路径）

EdgePress 的安装全部在浏览器中完成。

1. **Fork** 仓库到你的 GitHub。
2. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Connect to Git** → 选择仓库与分支，构建配置：
   - Build command：`npm run build`
   - Deploy command：`npm run deploy`
   - Root directory：`/`
3. 点击部署：首次部署会在你的账号里自动创建 D1 / KV / R2（名称见 `wrangler.jsonc`），
   之后每次部署自动复用，不需要手动创建资源。
4. 打开 Worker 域名，浏览器会自动进入 `/admin/setup`：
   - 确认环境检查通过
   - 创建管理员
   - 填写站点名称、描述、URL
   - 选择默认主题
   - 完成初始化并登录

无需在本地运行 npm、wrangler、迁移脚本或 Docker。

如果页面显示数据库未初始化，请先确认 D1 绑定变量名严格为 `DB`，然后刷新初始化页面；Worker 会自动执行版本化迁移。

更多细节：[DEPLOYMENT.md](DEPLOYMENT.md) · [CLOUDFLARE-BINDINGS.md](CLOUDFLARE-BINDINGS.md)
