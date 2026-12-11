# GitBoard

**Git worktree manager and multi-repository Git dashboard for macOS.**

在一个看板里查看多个本地 Git 仓库：先看主工作树分支，再找出冲突、改动和远端差异，最后展开对应的 Worktree。支持分组、拖动排序、分支搜索，以及用 SourceTree、Fork 或 Tower 打开仓库。

<img src="docs/screenshots/gitboard-dashboard-light.png" alt="GitBoard multi-repository Git dashboard on macOS, showing primary branches, repository status, and worktree counts" width="1340">

## 界面截图

| 深色模式 · 工作树展开 | 浅色模式 · 仓库详情 |
| --- | --- |
| [![GitBoard Git worktree manager in dark mode, with an expanded worktree list and missing worktree indicators](docs/screenshots/gitboard-worktrees-dark.png)](docs/screenshots/gitboard-worktrees-dark.png) | [![GitBoard repository details showing the current branch, latest commit, and linked worktrees](docs/screenshots/gitboard-repository-details.png)](docs/screenshots/gitboard-repository-details.png) |

图片来自 macOS 应用实拍，使用虚构仓库。点击查看 2680 × 1720 原图。

## 精读看板
- 主看板优先显示主工作树分支、异常和树数；完整提交信息放在详情。
- 状态超过两项时保留最优先的状态，点击常驻的 `+N` 看全部；没有获取或没有上游时不会算作已核验干净。
- `⌘F` 搜索，`Esc` 清除搜索或关闭详情；仓库行聚焦时用上下键浏览，左右键或空格展开/收起，回车看详情。

## 快速开始

需要 Apple Silicon Mac、macOS 14+、Node.js 24+ 和 Xcode Command Line Tools。

```sh
npm ci
npm run build
npm start
```

首次打开点击「添加仓库」选择本机 Git 目录；无需安装 SwiftUI 版。已有 [GitBoard SwiftUI](https://github.com/onegaop/GitBoard) 的仓库与分组会以只读方式加载。Electron 新增的仓库、分组和排序保存在自己的本地数据中，不写 SwiftUI 配置，不上传仓库信息。

- 拖分组或仓库名旁的拖柄排序；分组和未分组仓库能穿插。拖到分组标题的中间是移入，两侧边缘是插入前后；仓库拖到另一仓库行的上半段或下半段即插到前后。
- 按住 ⌘ 点击多个仓库行，再拖任一选中的拖柄可一起移动。筛选或搜索时先回到「全部仓库」并清空搜索，再调整顺序。
- 工具栏的文件夹加号新建分组。未分组仓库仍可跨分组穿插排序，「未分组」仅作标题；确认干净的附属工作树默认折叠。
- 支持 SourceTree、Fork、Tower、GitHub Desktop、Finder 及终端（可选 Rex）。本地刷新不访问远端；Fetch 默认手动，可显式开启每 15 分钟自动获取。领先/落后来自本地上游引用，不代表实时远端。
- 可逐条删除符合条件的附属工作树；操作前重新核验。主工作树、锁定、游离 HEAD（目录存在）及未提交内容受保护。删除附属工作树保留本地分支和已提交改动，不检查远端；确认前列出将随工作树删除的 Git 忽略项；清单变化时需要重新确认。

`npm run pack` 生成 macOS ARM64 的本地 .app。本仓库不提供已公证安装包。

## 验证和预览

- `npm test`：Git 状态、Fetch、客户端与布局单元测试。
- `npm run test:organize`：在隔离的 Electron 配置中测试首次添加仓库、建组、拖入和重启恢复。
- `npm run test:removal`：只在临时 Git 仓库测试单条工作树删除与安全校验。
- `npm run dev:ab`：访问 `http://127.0.0.1:4184/`，使用虚构样例测试 A/B 与交互；不访问真实仓库，不能 Fetch 或删除。服务启动后可运行 `npm run test:organize:browser`（需要安装 Google Chrome）。
- `npm run dev:ego`：只读本机 Git 调试，访问 `http://127.0.0.1:4183/`。不会启动外部 App 或写入 Git。

更多差异见[新旧版功能对照](docs/feature-parity.md)。

## 许可

[MIT](LICENSE)。工作树删除校验来自同作者的 [GitBoard SwiftUI](https://github.com/onegaop/GitBoard)，随本仓库提供源码，构建时不需要旁边另一个 checkout。
