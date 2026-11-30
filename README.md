# 简读 · TXT 阅读器

面向 Windows 的本地 TXT 桌面阅读器，根据 [产品设计](docs/产品设计.md) 和 [技术方案](docs/技术方案.md) 实现。

## 使用

构建后的安装程序位于 `release/JianReader-1.0.0-Setup.exe`。也可以直接运行 `release/win-unpacked/简读.exe`，无需安装。

- 点击“打开文件”或按 `Ctrl+O`，选择本地 `.txt` 文件。
- 支持 UTF-8（含 BOM）、GBK、GB18030，保留缩进、空行与段落；正文连续滚动、自动换行。
- 使用 `A−`、`A+` 调整字号，范围 14–32，步长 2，默认 20。
- 自动保存字号及各文件的阅读位置。正常关闭后，再次启动会继续阅读最近文件。
- 修改字号或窗口宽度时，尽量保持原来的阅读内容。同名不同目录的文件分别记录位置；文件内容变化时从开头打开并提示。

所有文本仅在本地内存中处理，不上传。设置与进度保存在 Electron `app.getPath('userData')` 下的 `state.json`，通常为 `%APPDATA%/简读/state.json`；不会在原始 TXT 旁写入文件。设置损坏时保留 `state.json.corrupt-时间戳`，再使用默认设置。保存失败时显示提示，正常退出前也会明确告知。

编码推断无法覆盖所有歧义文本；明显二进制、损坏或无法可靠解码的内容会提示重新选择。MVP 不包含书架、章节识别、搜索、书签、深色模式、EPUB、PDF 或云同步。

## 开发

需要 Windows x64、Node.js 22.12+（推荐 24 LTS）和 npm。首次安装依赖、下载 Electron 和打包工具需要网络；应用本身不需要服务端。

```powershell
npm ci
npm run dev
```

构建与运行生产版本：

```powershell
npm run build
npm start
```

生成 Windows 安装程序或免安装目录：

```powershell
npm run dist
npm run pack
```

安装包目前未配置代码签名。Windows 可能显示未识别发布者提示。发布到外部前可在构建环境中配置签名证书。

## 验证

```powershell
npm test                 # 文档检查、编码、分块、锚点、存储及图标测试
npm run test:e2e         # 构建并启动真实 Electron 窗口
npm run test:dev         # 开发服务器、React 入口和 IPC
npm run test:performance # 5 MiB / 20 MiB、连续滚动、重排与恢复
npm run dist
npm run test:packaged    # 验证 release/win-unpacked/简读.exe
```

验证安装后的应用时，可设置 `$env:READER_PACKAGED_EXE` 为安装目录中的 `简读.exe`，再运行 `npm run test:packaged`。

测试使用临时数据目录与公开的合成文本，不读取个人书籍或覆盖日常阅读记录。应用测试只替换系统文件选择器的返回值，后续读取、工作线程、编码、IPC、页面及写入均走实际代码；权限错误测试在测试进程中注入文件系统错误。性能测试输出 `test-results/performance/results.json` 与可用 Chrome tracing / Perfetto 打开的 Chromium 时间线。

验收结果、运行环境与性能测量见 [验收记录](docs/验收记录.md)。

## 代码结构

| 路径 | 职责 |
| --- | --- |
| `src/main` | 窗口、安全 IPC、文件身份、后台处理调度、JSON 存储与退出刷新 |
| `src/preload` | 沙箱中的受限桌面接口 |
| `src/renderer` | React 阅读页、动态高度虚拟列表与字符锚点恢复 |
| `src/core` | 编码、UTF-16 文本块与锚点纯逻辑 |
| `src/shared` | 通信类型与字号集中配置 |
| `tests` | 文档、单元、Electron、性能及打包验证 |

窗口开启沙箱与上下文隔离，关闭 Node.js 集成；只接受自身主页面的 IPC，正文通过 React 文本节点显示，拦截外部导航及新窗口。较大正文在 Node.js 工作线程内解码、分块，并通过虚拟列表限制 DOM 数量。

`assets/icon.ico` 的六种尺寸可通过 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/generate-icon.ps1` 重新生成。锁文件中的 minimatch 覆盖用于修复构建工具间接依赖的已知漏洞，保留旧版 API 使用方所需的 3.x / 5.x 分支。
