# GitBoard Electron

面向 macOS 的本地多仓库 Git / Worktree 看板。Electron + React + Ant Design。看主工作树分支、定位需要处理的仓库、原位展开附属工作树。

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
- 工具栏的文件夹加号新建分组。未分组仓库直接平铺；干净的附属工作树默认折叠。
- 支持 SourceTree、Fork、Tower、GitHub Desktop、Finder 及终端（可选 Rex）。本地刷新不访问远端；Fetch 默认手动，可显式开启每 15 分钟自动获取。领先/落后来自本地上游引用，不代表实时远端。
- 可逐条删除符合条件的附属工作树；操作前重新核验。主工作树、未推送提交、本地改动及锁定工作树受保护。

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
