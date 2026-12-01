# 音乐盒 · Vnite Music Box

> **Tags / 标签**: `vnite-plugin` · `common` · `music` · `bgm` · `ost` · `audio` · `galgame` · `visual-novel`

*English summary: Ported and expanded from [potato-vn-musicbox](https://github.com/sgsjsgzy-commits/potato-vn-musicbox) for **Vnite (v4.x)**. Extracts and plays OST / BGM directly from installed Galgame & visual novel archives without launching the game, using an isolated `.NET 8` worker and a local HTTP range streaming server.*

给桌面端游戏管理工具 **Vnite（v4.x，实测基于 v4.15.0）** 使用的本地游戏原声播放器插件：**不用启动游戏，直接在 Vnite 内扫描并播放本地游戏安装目录 / 封包归档里的 BGM 音乐**。

---

## 用在哪（适用范围）

本插件运行在 **Vnite 主进程 + 主界面渲染进程**，作用于以下位置与场景：

| 使用位置 | 作用与交互 |
| :--- | :--- |
| **Vnite 左侧导航栏（Top Icon Group）** | 注册一个独立 **音乐盒按钮（音符图标）**，点击弹出全屏/浮层音乐盒面板（挂载后自动断开 DOM 监听，不影响游戏库滚动帧率） |
| **Vnite 游戏库 (`GameDB`)** | 自动读取你在 Vnite 中已配置本地路径 (`rootPath` / `gamePath` / `markPath`) 的全部游戏、名称与封面 |
| **主界面底部迷你播放条** | 切换回游戏库或详情页时继续后台播放音乐，可通过底部常驻迷你条切歌、拖动进度、调整音量或回到音乐盒面板 |
| **独立后台 `.NET 8` Worker** | 通过 `worker/bin/Release/net8.0-windows/MusicBoxWorker.exe` 在独立进程扫描归档与按需提取单曲，避免长时间占用 Vnite UI 线程 |

---

## 怎么用（安装与使用步骤）

### 前置运行环境
- Windows 10 / 11 + **.NET 8 Desktop / Runtime**（供 `MusicBoxWorker.exe` 运行）
- **Vnite v4.x**（实测兼容 v4.15.0）

### 安装方法

1. **方式一：通过 `.vnpkg` 离线安装（推荐）**
   - 前往 [Releases](https://github.com/sgsjsgzy-commits/vnite-plugin-musicbox/releases/latest) 下载 `vnite-plugin-musicbox-v1.1.0.vnpkg`
   - 打开 **Vnite** → **设置** → **插件** → **从文件安装** → 选择 `.vnpkg` 文件并启用插件
2. **方式二：Vnite 插件商店安装**
   - 仓库带 `vnite-plugin` 与 `common` 标签，可在 Vnite 插件商店检索并安装
3. **方式三：手动放入插件目录**
   - 将仓库目录放置到 `%AppData%\vnite\app\plugins\vnite-plugin-musicbox\`（确保 `worker\bin\Release\net8.0-windows\MusicBoxWorker.exe` 存在）
   - 重启 Vnite 并在 **设置 → 插件** 中开启 **音乐盒 (Music Box)**

### 日常使用流程

1. 点击 Vnite **左侧边栏的音符图标** 打开「音乐盒 · Music Box」面板
2. 首次使用点击右上角 **「扫描全部游戏」**（或在右侧选中单个游戏点击刷新扫描）；扫描索引按游戏保存在插件目录下 `cache/<gameId>.json`，下次打开秒加载
3. 左侧支持按游戏名搜索和「仅显示已扫出音轨的游戏」筛选；右侧支持按分类（`BGM` / `全部` / `语音` / `音效`）或曲名搜索
4. 点击曲目即可按需解包并通过本地 `http://127.0.0.1` Range 服务流式播放（支持顺序、列表循环、单曲循环、洗牌随机、系统媒体键 `MediaSession` 切歌，音频缓存默认上限 `512 MB`）

---

## 插件设置项说明

在 **Vnite → 设置 → 插件 → 音乐盒 (Music Box)** 中可配置（`最低时长过滤` 也可直接在音乐盒左侧工具栏实时调节）：

| 配置项 ID | 默认值 | 说明 |
| :--- | :--- | :--- |
| `showMiniPlayer` | `true` | 在主界面底部显示常驻迷你播放控制条 |
| `includeVoiceAndSe` | `false` | 是否收录语音（`koe`/`voice`/`pcm_`）与音效（`se`/`sfx`）；默认关闭以避免语音包刷屏 |
| `enableMinDurationFilter` | `false` | 开启后仅将达到最低时长门槛的音频判定为 BGM；低于该时长的短音效/短旋律归类为音效（SE） |
| `minDurationMinutes` | `1` | 最低音乐时长（分钟，支持小数如 `0.5` = 30 秒，范围 `0.1`–`60`） |

---

## 支持的引擎封包与音频格式

相比原版 PotatoVN 音乐盒，本移植版保留了核心封包读取器并新增多引擎解析与自动转码：

### 封包与加密容器
| 格式 / 扩展名 | 对应引擎 / 作品 | 说明 |
| :--- | :--- | :--- |
| **`.xp3`** | KiriKiri / KrkrZ | 原始与 zlib 压缩段、掩码及索引解析 |
| **`.pfs` (`pf8` / `pf6` / `pf2`)** | **Artemis Engine（新增）** | 支持索引读取与 SHA-1 密钥流 XOR 解密提取 |
| **`.ovk`** | **SiglusEngine / RealLive（新增）** | 多条 Ogg Vorbis 音轨容器解析提取 |
| **`.resource` / `.resS`** | **Unity（新增）** | 扫描提取内嵌 `RIFF....WAVE` 及 `FSB5` (PCM8 / PCM16) 音频流 |
| **`.rpgmvo` / `.ogg_` / `.m4a_`** | **RPGMaker MV / MZ（新增）** | 自动定位 `System.json` 读取 `encryptionKey` 还原文件头 |
| **`.ypf`** | YuRis | 名称长度混淆与 XOR 键解析 |
| **`.rpa` (2.0 / 3.0 / 3.2 / 4.0)** | Ren'Py | zlib + pickle 索引提取 |
| **`.arc` / PackFile / ARC20** | BGI / Ethornell / BURIKO | 归档音频提取（含 `bw  ` 音轨容器） |
| **`.int`** | CatSystem2 | 密文索引解包与音频提取 |
| **`.lac` / `.pak`** | Leaf / Aquaplus | LZSS 压缩包条目读取 |
| **`.afa`** | AliceSoft System 4 | zlib 索引与载荷去掩码 |
| **`.pac`** | Softpal / Amuse Craft | 归档索引音频直读 |
| **`.bin` / `.nsa` / `.noa`** | FVP v2 / Escu:de / NScripter / Entis GLS / NEKOPACK4A / QLIE | 常见日系 Galgame 封包支持 |
| **`.owp`** | 掩码 Ogg | 流式 XOR 解掩码 |

### 音频格式与自动转码
- **原生直播**：`.ogg`、`.opus`、`.flac`、`.mp3`、`.m4a`、标准 PCM `.wav`
- **自动解码 / 转码为 16-bit PCM WAV**：**VisualArt's `.nwa`（PCM/DPCM，新增）**、`.wma`、`.aif` / `.aiff`、`.aac`、非 PCM 编码 WAV（如 ADPCM WAV）

---

## 架构与修复亮点

1. **语音与音效智能降噪 + 最低时长过滤**：扫描阶段默认过滤 `/koe/`、`/voice/`、`pcm_`、`vo_`、`sysvo` 与短音效；支持开启「最低音乐时长（分钟）」过滤开关，在插件面板与 Worker 扫描两端共同排除短于设定分钟数的曲目（并同步至 `potato-vn-musicbox v1.1.0` 的 AIFF / M4A / RPGMaker / Unity 时长探测能力）。
2. **HTTP Range 流式输出**：由主进程按需拉起本地静态服务器，仅提供 `/cover`（从 `GameDB` 读取封面）与 `/stream`（支持 `206 Partial Content` 拖拽进度跳转）。
3. **严格资源回收与滚动零干扰**：音频缓存限制在系统临时目录 `512 MB`（超限按时间淘汰至 75%）；侧栏按钮挂载后立刻断开 `MutationObserver`，不拖慢主界面海报墙滑动；停用插件时完整清理 IPC、事件与 HTTP 服务。

---

## 从源码编译 Worker（可选）

如果修改了 `worker/*.cs`，需要 **.NET 8 SDK** 重新构建：

```bash
cd worker
dotnet build MusicBoxWorker.csproj -c Release
```
