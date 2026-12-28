# 复盘助手 iOS 版（游资动向 · 网页版 1.16.5）

A 股短线 / 游资复盘工具，TrollStore 可装。

最初是把安卓「游资动向 V6.11.72」的龙虎榜查看功能移植到 iPhone；现已扩展为集**龙虎榜、题材轮动、人气榜、连板天梯、K 线、股票池（明日计划）**于一体的复盘助手。App 显示名为「复盘助手」，包名 `com.kph.lhb.ios`，最低 iOS 14，仅竖屏，网页资源版本 `1.16.5`。

## 架构与思路

原 APK 本身就是一个网页壳（`classes.dex` 只有 13KB，全部界面在 `assets/index.html`）。iOS 版延续这个思路：Swift 只做原生薄壳（UIWindow + WKWebView + 本地静态服务 + 热更新），业务逻辑全部在 `web/` 里，改功能不必重新编译安装 ipa。

| | 安卓原版 | 本 iOS 版 |
|---|---|---|
| 页面来源 | `https://app.kph.internal/` 拦截请求 | 内置本地 HTTP 服务 `http://127.0.0.1:8724/`（端口池 8724/8725/8726/8727/8730/8731） |
| 页面文件 | APK 内 `assets/index.html` | 沙盒 `Documents/web/`（首次从 Bundle 复制，之后可热更新覆盖） |
| 数据请求 | 必须经 PC 端 `kpl-proxy.js` 转发 | 前端直连；东财系接口走 JSONP，同花顺官方接口走 `X-api-key` |
| 代理检测 | 未连接时红条警告 | 跳过（`checkProxy` 恒通过），不需要 PC |
| 桌面三栏 | 1200px 固定宽 | 底部四模块导航 + 单栏列表→明细下钻 + 返回按钮 |
| 功能更新 |  reinstall APK | 比对 `web-version.json`，自动下载新版 `web/` 覆盖，无需重装 ipa |

用本地 HTTP 服务而不是 `file://`，是因为 `file://` 页面在 WKWebView 里对 `localStorage` 和跨域请求限制较多；走 `127.0.0.1` 后它就是一个普通网页，且固定端口保证 `localStorage` 归属同一个 origin。`LocalHTTPServer` 仅支持 GET/HEAD，带路径穿越防护，另有 `/status` 健康检查接口。

## 目录

```
stock_youzi/
├─ Sources/
│  ├─ main.swift                程序入口（无 Storyboard）
│  ├─ AppDelegate.swift         纯代码 UIWindow
│  ├─ RootViewController.swift  WKWebView + 启动本地服务 + 检查更新
│  ├─ LocalHTTPServer.swift     Network.framework 极简静态文件服务器
│  └─ WebUpdater.swift          网页资源热更新（沙盒 Documents/web）
├─ Resources/
│  ├─ Info.plist                显示名「复盘助手」、WebVersion 1.16.5、最低 iOS 14、仅竖屏
│  └─ icons/                    120px、180px 应用图标
├─ web/                         核心业务（可独立部署为网页；10 个文件纳入热更新清单）
│  ├─ index.html                原版龙虎榜页面（已内联 ths.js、引入下列脚本）
│  ├─ jquery.min.js             原版依赖
│  ├─ mobile.css                手机版样式重写
│  ├─ mobile.js                 单栏状态机、返回栈、下拉刷新 / 右滑返回 / 长按手势
│  ├─ topic.js                  题材雷达 + 通用工具（JSONP / 缓存 / 弹窗等）
│  ├─ rotation.js               题材轮动矩阵与节奏卡
│  ├─ hot.js                    人气榜（同花顺官方主源 + 东财兜底）
│  ├─ ladder.js                 连板天梯（今日梯队 / 30 日矩阵）
│  ├─ pool.js                   股票池（明日计划）
│  ├─ kline.js                  全屏 K 线浮层
│  └─ app.js                    底部四模块导航、我的、导入导出、数据源自检、错误提示
├─ web-version.json             网页资源版本号与热更新文件清单
├─ screenshots/                 各功能界面截图（仅文档用途，不参与构建）
├─ build.sh                     macOS 编译 + ad-hoc 签名 + 打 ipa
└─ .github/workflows/build.yml  推送 main / 手动触发时自动构建 ipa
```

## 功能一览

底部四个模块（启动默认页可在「我的」里改）：

| 模块 | 功能 |
|---|---|
| **龙虎榜** | 原版总榜 / 股票 / 机构 / 营业部 / 游资五页签，席位明细下钻；默认取最近有数据的交易日；下拉刷新、右滑返回；宽表格支持左右滑动并有提示条 |
| **题材** | 三段切换：**轮动**（自选追踪题材、近 12 交易日红涨绿跌热力矩阵、连调天数 vs 自身 60 日主升间隔的节奏卡）、**人气**（日榜 / 小时榜 / 飙升榜，点击进 K 线或「+池」）、**连板天梯**（近 30 交易日连板梯队矩阵 + 涨停统计）；另保留「龙虎榜资金按概念聚合 / 涨停池按概念聚合 / 封板强度评分」的题材雷达逻辑 |
| **股票池（明日计划）** | 候选 / 明日计划 / 持仓三层；手动判断位置、趋势、量能、指标；明日三价（买点 / 卖点 / 止损）各带一句依据；自动参考位置、趋势、量能、指标、人气、业绩但**不参与打分**；立案 / 退市风险 / ST 等硬雷一票否决（业绩亏损仅提示）；计划跨完整交易日未更新则置灰标过期；支持每日快照与交易日历 |
| **我的** | 启动默认页、全量数据 JSON 导出 / 导入、清空行情缓存、同花顺 API Key 配置与测试、数据源逐项自检、版本核对、关于 |

**横切能力**：`kline.js` 全屏 K 线浮层支持 1/5/15/30/60 分钟、日 / 周 / 月 / 年 K，MA5/10/20/30/60/120/250，拖动平移、长按十字线、双指缩放、点均线图例开关；`mobile.js` 提供防误触缩放、下拉刷新、右滑返回、长按股票看 K 线或复制单元格；`app.js` 用顶部错误红条让前端异常可见化。

## 数据源

| 来源 | 用途 |
|---|---|
| `applhb.longhuvip.com` | 龙虎榜五页签原始数据 |
| 东方财富 `push2` / `push2his` / `push2ex` / `datacenter-web` / `emappdata` / `searchapi` | 概念板块与个股所属板块、涨停池、实时行情、K 线、人气榜兜底、财报与公告、标的搜索 |
| 同花顺官方 `fuyao.aicubes.cn`（需自备 Key） | 热榜、涨停统计、连板天梯、个股与指数日线、概念/行业指数清单、标的检索 |

东财系接口多数不给 CORS 头，统一走 JSONP；同花顺官方接口通过 `X-api-key` 请求，Key 只保存在本机 `localStorage`（`yz_ths_key`），**不写进安装包、不进导出备份**。未配置 Key 时轮动/人气回退东财接口，连板天梯及数据源自检里的官方项不可用。

## 热更新（改页面不用重装 ipa）

`WebUpdater` 启动时把 Bundle 内的 `web/` 复制到沙盒 `Documents/web/`，随后后台请求：

```
https://raw.githubusercontent.com/YDJAV/stock_youzi/main/web-version.json
```

若 `version` 高于本地 `.version`，就按 `files` 列表逐个下载覆盖并重载页面。因此**只改 `web/` 下的文件时**，发布流程是：修改代码 → 递增 `web-version.json` 的 `version`、确保 `files` 包含所有变更文件 → 提交推送到 `main` → 手机重启 App 即自动更新。若改了 `Sources/`、`Resources/` 或 `build.sh`，则必须重新构建并安装 ipa。

## 怎么出 ipa（不需要 Mac）

Windows 上编不了 arm64 iOS 二进制（没有 clang/Xcode），用仓库自带的 GitHub Actions 即可：

1. 打开 **Actions** → 左侧 **Build IPA** → **Run workflow**（推送到 `main` / `master` 也会自动触发）。
2. 等 3~5 分钟，在本次运行的 **Artifacts** 里下载 `YouZiDongXiang-ipa`，解压得到 `YouZiDongXiang.ipa`。

工作流做的事：`xcrun swiftc` 交叉编译 arm64 → 拼 `.app` 目录 → `codesign -s -`（ad-hoc）→ zip 成 ipa。不需要 Apple 开发者账号，不需要证书。

手边有 Mac 也可以直接：

```bash
bash build.sh
```

产物在 `build/YouZiDongXiang.ipa`。

## 怎么装

TrollStore：把 ipa 传到手机（AirDrop / 文件 App / 直链），点开选「用 TrollStore 安装」即可。TrollStore 安装时会自行 ldid 签名，所以 ad-hoc 签的包也能装。

## 已知差异与限制

- 「通达信联动」（`tdxOpen`、`startTdxWatch`）依赖 UA 含 `TdxW` 的电脑版环境，手机端是死代码，未实现。
- 热更新依赖可访问 `raw.githubusercontent.com`；若只下载了部分文件，页面会提示「资源不完整」，完全退出 App 重开即可补全。热更新内容无额外签名校验。
- 股票 / 机构列表列比较多，首屏显示名称、涨幅、净额、连板（机构数），向右滑动看剩余列，顶部有提示条。
- 同花顺官方数据需要用户自行申请并配置 API Key；Key 丢失或网络异常时可在「我的 → 数据源自检」逐项定位。
- 本工具仅供复盘研究，不构成投资建议。

## 备用方案（完全不用编译）

`web/` 目录本身就是一个能独立运行的网页。把它放到任意静态托管（GitHub Pages、Vercel、自己的服务器），用 Safari 打开后「添加到主屏幕」，同样能得到图标 + 全屏的运行效果，功能与本 App 相同。区别只是入口在浏览器里，不是原生壳；此时 `app.js` 里的热更新版本显示仍指向本仓库，仅作参考。
