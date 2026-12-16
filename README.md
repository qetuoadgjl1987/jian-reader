# 简读 · 本地电子书阅读器

支持 Windows 和 Android 手机 / 平板的本地阅读器，支持 TXT、EPUB、PDF、DOCX、DOC、Markdown、RTF、ODT 和 HTML。当前源码版本 **1.4.3**，支持在 Android 阅读区双指缩放文档，书库和工具栏保持原大小。需求与实现见 [产品设计](docs/产品设计.md)、[技术方案](docs/技术方案.md) 和 [1.4 验收记录](docs/验收记录-1.4.md)。

## 开始阅读

Windows 已发布版本：**1.4.3**。从 [GitHub Releases](https://github.com/qetuoadgjl1987/jian-reader/releases/latest) 查看发布说明，或直接[下载 Windows x64 安装包](https://github.com/qetuoadgjl1987/jian-reader/releases/download/v1.4.3/JianReader-1.4.3-Setup.exe)，运行后按向导安装，无需安装 Node.js 或 Office。

[SHA256SUMS.txt](https://github.com/qetuoadgjl1987/jian-reader/releases/download/v1.4.3/SHA256SUMS.txt) 包含 Windows 和 Android 安装包的校验值。下载后可在 PowerShell 运行 `Get-FileHash .\JianReader-1.4.3-Setup.exe -Algorithm SHA256`，与文件中记录的值比对。

本地执行 `npm run dist` 后，可运行 `release/JianReader-1.4.3-Setup.exe` 安装，或直接运行 `release/win-unpacked/简读.exe`。

### Android 手机与平板

点顶部书签左侧的锁形按钮可禁用双指缩放，再点一次恢复。锁定时仍可用加减按钮调节页面或字号，也能单指滚动或拖动。锁定状态保存在本机，换书和重启后仍然有效。

Android 已发布版本：**1.4.3**。[下载 Android APK](https://github.com/qetuoadgjl1987/jian-reader/releases/download/v1.4.3/JianReader-1.4.3-Android.apk) 后按系统提示安装。已安装 1.4.0、1.4.1 或 1.4.2 同签名版本的用户可直接覆盖升级，保留书库和阅读进度。支持 Android 7.0 及以上，需 Android System WebView（Chromium 109 或以上）。

下载后可运行 `Get-FileHash .\JianReader-1.4.3-Android.apk -Algorithm SHA256`，与 [APK SHA-256](https://github.com/qetuoadgjl1987/jian-reader/releases/download/v1.4.3/JianReader-1.4.3-Android.apk.sha256) 比对。本地执行 `npm run android:apk` 后，安装包位于 `release/JianReader-1.4.3-Android.apk`。

手机通过左上角打开书库，“更多阅读工具”提供字号 / 缩放、搜索、主题、专注与数据迁移；可用宽度达到 900 CSS 像素时，平板显示书库和正文并排布局。在阅读区双指开合可围绕指尖中点缩放 PDF，放大后可单指左右拖动。阅读 TXT、EPUB 等流式文档时，双指开合会调整字号并重新排版。支持触摸滚动、横竖屏和系统返回键；右上角保留书签、打开文件和计时器。

使用系统文件选择器导入，成功后在应用私有存储保留副本，移走原文件仍可从书库继续阅读。移除清理应用内副本，原文件不变；卸载 / 清除应用数据会清除书库，换设备前导出 JSON 阅读数据并另存原书。JSON 可在 Windows 和 Android 之间迁移，原书需重新定位核对。Markdown / HTML 的独立图片文件未获单文件授权，不读取相邻图片并显示提示；可使用内嵌图片的 EPUB / DOCX / ODT。

移动端单文件上限：Markdown / HTML 8 MiB、DOC / RTF 16 MiB、TXT / EPUB / DOCX / ODT 32 MiB、PDF 256 MiB。通知权限在设置提醒时请求；后台提醒可能因系统省电、强制停止或通知设置延迟，返回应用时补检。进程重启后阅读计时暂停，保留已保存累计值。

1.4.3 已在 Android 16 平板上验证覆盖升级、PDF 双指缩放和手势锁定。锁定后双指开合不改变比例，加减按钮仍可调整页面大小。1.4.2 已在 Android 16 平板上验证覆盖安装、系统文件选择、88.2 MiB PDF 导入和冷启动恢复。其他设备、后台通知和系统返回手势仍需另行验证。1.4.0 发布时的验证范围见验收记录。

点击右上角“打开文件”或按 `Ctrl+O`，选择本地电子书（可多选，最多 100 个），也可拖入本地文件。首个成功文件展示，其余加入书库；逐项结果可展开查看，支持取消剩余任务：

| 格式 | 阅读方式 |
| --- | --- |
| TXT | UTF-8（含 BOM）、GBK、GB18030；保留缩进、空行和段落，连续滚动。 |
| EPUB | 按 spine 顺序展示正文、标题、书内位图插图、列表、基础表格和脚注链接；支持目录与字号调整。 |
| PDF | 保留原始分页、文字、图片和版式，连续滚动，支持文字选择及页面缩放。扫描 PDF 可以直接查看图像。 |

DOCX / ODT 支持基本图文与标题目录；DOC / RTF 提取正文、分段和表格文本。Markdown 保留代码空白；HTML 优先提取文章正文。文档只读重排，不还原复杂 Office 布局，无需安装 Office。Windows Markdown / HTML 本地位图真实路径必须在文档目录内；Android 图片边界见上，各端均不加载外部资源。

EPUB 使用受控样式，不完整复刻原 CSS，不加载外部资源及 SVG 插图；缺失图片显示提示和替代文字。加密正文与需密码 PDF 会明确提示，PDF 文档脚本、附件操作和交互表单不启用。

TXT / EPUB 字号范围 14–32，步长 2，默认 20；PDF 手动缩放为 50%–200%，按钮每次调整 10 个百分点，双指缩放精确到 1 个百分点。更改字号、缩放或窗口宽度后，尽量保持原来的阅读内容。

“排版与主题”可选择明亮 / 深色 / 跟随系统，以及 TXT / EPUB 字体、行距和宽度。PDF 可选择适应宽度或整页，输入页码跳转；手动缩放时切回手动模式。这些设置会跨启动保存。

左侧“目录”显示 EPUB 目录、PDF 大纲或尝试识别的 TXT 章节；TXT 识别可在设置关闭。按 `Ctrl+F` 搜索整本当前书籍，查看结果数量、高亮和前后结果。扫描 PDF 无文字层时无法搜索，不做 OCR。目录、搜索、书签、脚注和跳页后可点“返回”，历史按书籍隔离且只保留当前会话。

F11 切换全屏，Esc 优先关闭弹窗或面板再退出。“专注阅读”隐藏工具栏与侧栏，右上角可退出并恢复原布局。正文 PageUp / PageDown / 空格按屏滚动，Shift+空格向上，Alt+左箭头返回。输入时不触发阅读滚动。

TXT 可用“TXT 编码”预览自动、UTF-8、GBK 或 GB18030，确认后按书保存；取消保留正文和位置。

## 书库与书签

- 左上角菜单按钮显示或隐藏左侧小菜单，应用会记住此设置；窄窗口中菜单作为浮层显示。
- “我的书库”保存成功打开过的电子书，点击名称即可继续阅读。EPUB 优先显示书内标题，悬停可查看文件名。
- 每本书分别记录进度，不同目录下的同名书互不混淆。
- 工具栏的书签按钮或 `Ctrl+D` 收藏当前位置；左侧“书签”可查看、点击跳转和删除。重复收藏同一位置不会增加重复项。
- TXT / EPUB 书签记录字符位置，PDF 书签记录页码及页内位置；书签、进度和字号都会在正常关闭后恢复。
- 书库支持按名称查找及确认移除。移除只删除应用记录及关联进度、书签，原文件不变。
- 文件移动或改名后使用书库“定位文件”，内容核对相同后保留原进度、书签及书籍身份。无法确认时可保留旧记录或作为新书导入；不会覆盖已有书籍。
- 文件时间变化会进一步核对内容。内容变化或缺少旧指纹时，旧记录先备份保留，可选择继续使用或确认重置；取消和备份失败不会删除原记录。

## 阅读计时和闹钟

点击右上角的时钟，展开计时面板：

- “开始计时 / 暂停计时”手动记录阅读时间，“重置计时”归零。正常退出会暂停，重新启动后保留累计读书时间。
- “倒计时”可设置 1–1440 分钟后提醒；“指定时间”设置下一次到达该时刻时提醒。
- 可查看剩余时间、取消提醒。到时会有应用内提示与提示音，并尝试发出 Windows 系统通知；可以延后 5 分钟。
- 保持应用打开才能准时提醒，最小化后仍有效。关闭期间到期的提醒会在下次启动时提示一次。

## 本地数据

内容不上传，不依赖服务端。Windows 设置、书库、书签、进度和计时保存在 Electron `app.getPath('userData')` 下的 `state.json`（通常为 `%APPDATA%/简读/state.json`），不会写到原始电子书旁。Android 在私有 IndexedDB 保存状态和原书副本，禁用系统云备份，不申请广泛存储权限。

数据版本为 4，自动迁移版本 1 / 2 / 3，先保留 `state.json.v1-backup-时间戳` 、`state.json.v2-backup-时间戳` 或 `state.json.v3-backup-时间戳`。EPUB 图文模型升级时保留原锚点并尝试映射；不确定时提示核对。修改、重置、定位或移除前另存 `state.json.recovery-UUID` 恢复副本。损坏状态保留 `.corrupt-时间戳` 后使用默认值，保存失败会提示。

“导出阅读数据”选择 JSON 目的地，不包含原书；“导入阅读数据”先校验预览，逐书选择冲突后合并，可选采用排版设置。合并前备份，失败保留本机；重复导入去重，不恢复计时或闹钟。新导入记录需通过“定位文件”核对原书后阅读，备份路径不自动读取。备份上限 16 MiB / 5000 本 / 50000 条书签。

## 开发和打包

需要 Windows x64、Node.js **24 LTS** 和 npm。首次依赖安装及打包工具下载需要网络。

```powershell
npm ci
npm run dev

npm run build
npm start

npm run dist  # Windows NSIS 安装包
npm run pack  # 免安装目录
```

安装包尚未配置代码签名。macOS 和 Linux 不在本次验证范围。

Android 构建另外需要 JDK 21、Android SDK Platform 36 / Build Tools / platform-tools，设置 `JAVA_HOME` 和 `ANDROID_HOME`（也可在忽略的 `.android-tools/jdk`、`.android-tools/sdk` 中放置工具）：

```powershell
npm run build:android          # 类型检查、离线网页构建、Capacitor 同步
npm run android:apk            # 正式签名 APK、原生单元测试与 Android Lint
npm run test:android-package   # 离线资产、版本、签名、权限与 zipalign
npm run android:qa             # 独立 local.jian.reader.qa 调试包
```

首次正式构建会在 `.android-tools/signing` 生成私有签名密钥并在后续复用，请安全备份该目录，以便后续安装升级。不要将密钥提交 Git 或随 APK 发送。已有密钥可通过 `JIAN_ANDROID_KEYSTORE`、`JIAN_ANDROID_STORE_PASSWORD`、`JIAN_ANDROID_KEY_ALIAS`、`JIAN_ANDROID_KEY_PASSWORD` 提供。Android APK 使用 Android 安装所需签名，前述未签名说明仅针对 Windows 安装包。

打包脚本会复用已安装的固定版本 Electron 运行时；首次缺少运行时时，Electron 自身的安装器会先下载，再执行打包，避免构建工具重复下载同一运行时。

## 验证

```powershell
npm test                  # 文档、编码、EPUB、位置、存储、迁移、计时和图标
npm run test:e2e          # TXT / EPUB / PDF、书库、书签、计时器、闹钟及异常恢复
npm run test:dev          # 开发服务器、React 和 IPC
npm run test:performance  # 5 MiB / 20 MiB TXT、连续滚动、重排和深处恢复
npm run dist
npm run test:packaged     # TXT 与新增格式、书签和计时的打包冒烟
npm run test:mobile       # 360 / 390 手机、1024 平板触摸上下文与真实解析 Worker
npm run android:apk
npm run test:android-package
npm audit
```

验证安装后的应用时，设置 `$env:READER_PACKAGED_EXE` 为安装目录中的 `简读.exe`，再运行 `npm run test:packaged`。

测试使用合成文本、EPUB、PDF、DOCX、Markdown、RTF、ODT、HTML，以及带来源和许可的真实 DOC / OpenOffice ODT 样本。各用独立临时数据目录；选择器仅替换返回值，其后读取、解析、工作线程、实际窗口及落盘均走真实实现；拖拽使用原生 File。权限失败在测试进程中注入。闹钟测试实际等待调度触发并检查最小化提醒，替换系统通知显示以避免打扰桌面。

性能测量和 Chromium 时间线位于 `test-results/performance/`；界面截图、失败追踪和生成的安装包不提交 Git。

## 代码结构

| 路径 | 职责 |
| --- | --- |
| `src/main` | 窗口、受限 IPC、文件服务、书库与书签存储、退出刷新 |
| `src/preload` | 沙箱中的有限桌面接口 |
| `src/renderer` | 阅读页面、虚拟列表、PDF 画布与文字层、侧栏、计时面板 |
| `src/core` | 编码、多格式受控正文解析、位置计算、主进程计时与闹钟调度 |
| `src/shared` | 通信类型、字号和 PDF 缩放配置 |
| `src/mobile` | Capacitor API、IndexedDB 私有文件系统、浏览器解析 Worker 与触摸布局 |
| `android` | Android 原生工程、SAF 文件插件、图标和原生边界测试 |
| `tests` | 文档、单元、真实窗口、性能与打包验证 |

窗口启用沙箱与上下文隔离，关闭 Node.js 集成并校验 IPC 来源；书库只能打开已知记录。TXT 使用文本节点，EPUB 转为受控的 React 图文元素和校验过的图片，不注入原 HTML、不访问外部资源。PDF.js 独立工作线程及字体、CMap、WASM 随应用打包，不从 CDN 加载。外部导航和新窗口均被拒绝。

图标可用 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/generate-icon.ps1` 重新生成。依赖锁保留 minimatch 修复覆盖，`npm audit` 用于验证依赖状态。
