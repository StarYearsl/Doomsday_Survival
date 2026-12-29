# 末日生存维护约定

每次更新都要在同一提交中维护 CHANGELOG.md 的「未发布」区，沿用 docs/CHANGELOG-TEMPLATE.md。写明玩家影响和数值前后变化，保留历史版本。发布时同步 package.json 与锁文件版本。

玩法、操作、配置或存档格式变更时同步更新 README.md 和 docs/wiki。运行 npm run wiki:build 刷新图鉴与更新日志，再运行 npm test。禁止提交存档、角色码、访问凭证和依赖目录。
