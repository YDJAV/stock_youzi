# 复盘助手 iOS 版（游资动向 · 网页版 1.19.2）

A 股短线 / 游资复盘工具，iOS 用 TrollStore 安装，另有 Android APK 版本。

代码仓库：[GitHub](https://github.com/YDJAV/stock_youzi) · [Gitee](https://gitee.com/dongyyds/stock_youzi)（两边同步更新）

最初是把安卓「游资动向 V6.11.72」的龙虎榜查看功能移植到 iPhone；现已扩展为集**龙虎榜、题材轮动、情绪温度计、三池与监管异动、全市场题材雷达、人气榜、连板天梯、K 线、股票池（明日计划）**于一体的复盘助手。App 显示名为「复盘助手」，包名 `com.kph.lhb.ios`，最低 iOS 14，仅竖屏。安装包内置网页资源 `1.16.5`，当前通过热更新运行的最新网页资源为 **`1.19.2`**。

## 架构与思路

原 APK 本身就是一个网页壳（`classes.dex` 只有 13KB，全部界面在 `assets/index.html`）。iOS 版延续这个思路：Swift 只做原生薄壳（UIWindow + WKWebView + 本地静态服务 + 热更新），业务逻辑全部在 `web/` 里，改功能不必重新编译安装 ipa。

| | 安卓原版 | 本 iOS 版 |
|---|---|---|
| 页面来源 | `https://app.kph.internal/` 拦截请求 | 内置本地 HTTP 服务 `http://127.0.0.1:8724/`（端口池 8724/8725/8726/8727/8730/8731） |
| 页面文件 | APK 内 `assets/index.html` | 沙盒 `Documents/web/`（首次从 Bundle 复制，之后可热更新覆盖） |
| 数据请求 | 必须经 PC 端 `kpl-proxy.js` 转发 | 前端直连；东财系接口走 JSONP，同花顺官方接口走 `X-api-key` |
| 代理检测 | 未连接时红条警告 | 跳过（`checkProxy` 恒通过），不需要 PC |
| 桌面三栏 | 1200px 固定宽 | 底部四模块导航 + 单栏列表→明细下钻 + 返回按钮 |
| 功能更新 | 重装 APK | 比对 `web-version.json`，自动下载新版 `web/` 覆盖，无需重装 ipa |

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
│  ├─ Info.plist                显示名「复盘助手」、WebVersion 1.16.5（随 ipa 内置）、最低 iOS 14、仅竖屏
│  └─ icons/                    120px、180px 应用图标
├─ web/                         核心业务（可独立部署为网页；16 个文件全部纳入热更新清单）
│  ├─ index.html                原版龙虎榜页面（内联 ths.js、引入下列脚本）
│  ├─ jquery.min.js             原版依赖
│  ├─ mobile.css                手机版样式重写
│  ├─ mobile.js                 单栏状态机、返回栈、下拉刷新 / 右滑返回 / 长按手势
│  ├─ topic.js                  题材四页签调度 + 通用工具（JSONP / 缓存 / 弹窗等）
│  ├─ pulse.js  /  pulse.css    情绪温度计、官方涨停/炸板/跌停三池、监管异动与异动解读
│  ├─ radar.js  /  radar.css    题材↔涨停/龙虎反查、相对强弱与量能、全市场题材雷达
│  ├─ rotation.js               题材轮动矩阵（12/20/30 日）与节奏卡
│  ├─ hot.js                    人气榜（同花顺官方主源 + 东财兜底）
│  ├─ ladder.js                 连板天梯（今日梯队 / 30 日矩阵）
│  ├─ pool.js                   股票池（明日计划）
│  ├─ kline.js                  全屏 K 线浮层
│  └─ app.js                    底部四模块导航、我的、导入导出、数据源自检、错误提示
├─ web-version.json             网页资源版本号（1.19.2）与热更新文件清单
├─ screenshots/                 各功能界面截图（仅文档用途，不参与构建）
├─ build.sh                     macOS 编译 + ad-hoc 签名 + 打 ipa
├─ android/                      Android 版（WebView 壳 + 内置 web/ 资源，见 android/README.md）
└─ .github/workflows/build.yml  推送 main / 手动触发时自动构建 ipa
```

## 功能一览

底部四个模块（启动默认页可在「我的」里改）：

| 模块 | 功能 |
|---|---|
| **龙虎榜** | 原版总榜 / 股票 / 机构 / 营业部 / 游资五页签，席位明细下钻；默认取最近有数据的交易日；下拉刷新、右滑返回；宽表格支持左右滑动并有提示条 |
| **题材** | 四个页签，默认顺序 **轮动 → 情绪 → 人气 → 连板天梯**，另保留「龙虎榜资金按概念聚合 / 涨停池按概念聚合 / 封板强度评分」的题材雷达逻辑（详见下表） |
| **股票池（明日计划）** | 候选 / 明日计划 / 持仓三层；手动判断位置、趋势、量能、指标；明日三价（买点 / 卖点 / 止损）各带一句依据；自动参考位置、趋势、量能、指标、人气、业绩但**不参与打分**；立案 / 退市风险 / ST 等硬雷一票否决（业绩亏损仅提示）；计划跨完整交易日未更新则置灰标过期；卡片与详情显示监管警示与异动解读；支持每日快照与交易日历 |
| **我的** | 启动默认页、全量数据 JSON 导出 / 导入、清空行情缓存（含情绪/雷达缓存）、同花顺 API Key 配置与测试、数据源逐项自检（含官方题材雷达）、版本核对、关于 |

### 题材页四页签

| 页签 | 内容与关键实现 |
|---|---|
| **轮动** | 两个子页签：**我的追踪**（自选题材，行=题材、列=近 12/20/30 交易日红涨绿跌热力矩阵，天数可切换；节奏卡对比连调天数与自身近 60 日主升间隔均值，给出「轮动窗口 / 回流首日 / 普涨跟涨」等状态与回流确认清单）、**全市场雷达**（390 概念 + 320 行业指数快照，支持今日领涨 / 连涨天数 / 放量 / 涨停家数四种排行、概念/行业筛选、名称搜索、展开涨停梯队、一键「＋追踪」）。涨停家数、龙虎净额、最高板由同花顺 `ths-index-list-by-stock` 批量反查涨停池与龙虎榜标的得到，不再依赖东财概念名字符串匹配；新增**相对强弱**（题材涨幅 − 全市场概念涨幅中位数）与**量能倍数**（当日成交额 ÷ 近 20 日均量），参与回流确认（阳线 / 放量 / 涨停回升 / 净额转正 / 跑赢中位数）与历史主升日判定；盘中缓存 30 分钟过期 |
| **情绪** | **情绪温度计**：五档（冰点 / 修复 / 主升 / 分歧 / 退潮）与仓位建议，结合封板率、晋级率、三池家数、炸板与跌停压力计算；**官方三池**：涨停池 / 炸板池 / 跌停池，可切换、筛选、排序，展示封板时间、开板次数、封单额、涨停原因、换手等；**监管异动**：严重异动 / 重点监控名单（补齐股票名称、可展开全部）与当日个股异动原因；通过交易日历自动定位最近交易日，9:15 后取当日，凌晨 / 盘前 / 周末取上一交易日；点个股看 K 线或「＋池」 |
| **人气** | 日榜 / 小时榜 / 飙升榜（同花顺官方主源 + 东财兜底），点击进 K 线或「＋池」 |
| **连板天梯** | 今日连板梯队 / 近 30 交易日矩阵 + 涨停统计；天梯筹码与股票池卡片带监管警示徽章，可跳转情绪页 |

**横切能力**：`kline.js` 全屏 K 线浮层支持 1/5/15/30/60 分钟、日 / 周 / 月 / 年 K，MA5/10/20/30/60/120/250，拖动平移、长按十字线、双指缩放、点均线图例开关；`mobile.js` 提供防误触缩放、下拉刷新、右滑返回、长按股票看 K 线或复制单元格；`app.js` 用顶部错误红条让前端异常可见化。

## 数据源

| 来源 | 用途 |
|---|---|
| `applhb.longhuvip.com` | 龙虎榜五页签原始数据 |
| 东方财富 `push2` / `push2his` / `push2ex` / `datacenter-web` / `emappdata` / `searchapi` | 概念板块与个股所属板块、涨停池、实时行情、K 线、人气榜兜底、财报与公告、标的搜索、轮动无 Key 时回退 |
| 同花顺官方 `fuyao.aicubes.cn`（需自备 Key） | 见下表 |

同花顺官方接口按用途分组：

- **情绪与三池**：`calendar/trading-days`、`limit-up-statistics`、`limit-up-pool`、`limit-break-pool`、`limit-down-pool`、`abnormal-monitor-list`、`anomaly-analysis-list`、`meta/tickers/list`
- **题材与指数**：`a-share-index/catalog/ths-index-list`、`a-share-index/prices/snapshot`、`a-share-index/prices/historical(-batch)`、`a-share-index/constituents/ths-index-list-by-stock`、`a-share-index/constituents/ths-stock-list`
- **其他**：热榜 / 飙升榜、连板天梯、个股与指数日线、公告、标的检索

东财系接口多数不给 CORS 头，统一走 JSONP；同花顺官方接口通过 `X-api-key` 请求，Key 只保存在本机 `localStorage`（`yz_ths_key`），**不写进安装包、不进导出备份**。未配置 Key 时轮动 / 人气回退东财接口，情绪温度计、三池、监管异动、题材雷达及数据源自检里的官方项不可用。

## 热更新（改页面不用重装 ipa）

`WebUpdater` 启动时把 Bundle 内的 `web/` 复制到沙盒 `Documents/web/`，随后后台请求：

```
https://raw.githubusercontent.com/YDJAV/stock_youzi/main/web-version.json
```

若 `version` 高于本地 `.version`，就按 `files` 列表逐个下载覆盖并重载页面。因此**只改 `web/` 下的文件时**，发布流程是：修改代码 → 递增 `web-version.json` 的 `version`、确保 `files` 包含所有变更文件 → 提交推送到 `main` → 手机完全退出 App 再打开即自动更新。若改了 `Sources/`、`Resources/` 或 `build.sh`，则必须重新构建并安装 ipa。

当前 `web-version.json` 版本为 `1.19.2`，包含 `pulse.js` / `pulse-trend.js` / `pulse-history.json` / `hyparquet.min.js` / `pulse.css` / `radar.js` / `radar.css` / `ths.js` 等全部 19 个网页文件。

## 版本变更（网页资源）

| 版本 | 主要内容 |
|---|---|
| 1.16.5 | 龙虎榜、题材轮动、人气榜、连板天梯、K 线、股票池（README 此前停留版本） |
| 1.17.0 | 情绪温度计、同花顺涨停/炸板/跌停三池、监管异动与异动解读 |
| 1.17.1 | 交易日历口径修复、异动名单补名称、轮动置顶与情绪次位、列表重叠修复 |
| 1.17.2 | 兼容交易日历 `yyyyMMdd` 格式、官方口径说明与空态提示 |
| 1.18.0 | 题材↔涨停/龙虎反查、相对强弱与量能、全市场题材雷达、轮动矩阵天数切换 |
| 1.18.1 | 修复情绪页下拉刷新跳回旧题材雷达页、全市场雷达无法返回「我的追踪」及新追踪题材未即时加载 |
| 1.18.2 | 修复启动默认页为题材时顶部先露出龙虎榜页签与日期栏 |
| 1.18.3 | 涨停梯队显示全部标的与完整涨停原因（轮动节奏卡、全市场雷达、情绪三池） |
| 1.18.4 | 轮动节奏卡涨停梯队置于板块K线之后，默认折叠前6只、可展开全部并限高滚动 |
| 1.19.0 | 情绪页新增近 15/30 日涨跌停家数与全市场上涨家数走势图，含冰点/高潮标注与每日明细；历史基线随网页发布 + 同花顺近10日全市场日K增量更新 |
| 1.19.1 | 修复走势图异步重绘清空情绪页容器导致晋级率/监管/三池偶发不显示；弱网或接口失败时历史走势图仍可见 |
| 1.19.2 | 修复近两日涨跌停柱缺失（eachLimit 未收集结果、补拉日期仅取已有基线），静态历史基线补至 12-31，盘后自动补齐新交易日 |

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

## 安卓版（Android APK）

安卓版与 iOS 版共用同一套 `web/` 页面代码，壳换成 Android WebView，网页资源内置在 APK 的 `assets/web/` 作为兜底，**热更新走 Gitee**（仓库 `dongyyds/stock_youzi`，国内直连，无需 VPN / GitHub）：

- 要求：Android 7.0（API 24）及以上，安装包 `复盘助手-android.apk`
- 获取：仓库 **Actions → Build Android APK** 下载 `复盘助手-android` 产物；或本地执行 `ANDROID_SDK_ROOT=/path/to/sdk bash android/build_android.sh`，产物在 `android/build/`
- 更新机制：启动时后台拉取 Gitee 上的 `web-version.json`，线上版本更高就用原生 HTTP 下载全部页面文件到应用私有目录，**下次启动生效**并弹提示；下载失败或断网继续用内置资源，不影响打开
- 与 iOS 版的差异：iOS 热更新源是 GitHub，安卓是 Gitee；两边都由同一份 `web/` 发布，每次更新同时推送 GitHub 与 Gitee 即可
- 「我的 → 最新版本」由壳应答为启动时从 Gitee 查到的最新版本号（断网回退当前版本）；改网页功能不用重打包 APK，改安卓壳才需要
- 签名：固定自签密钥（不入库，仓库 Secrets 有加密备份），新版本可覆盖安装并保留股票池与 Key；详见 `android/README.md`

## 已知差异与限制

- 「通达信联动」（`tdxOpen`、`startTdxWatch`）依赖 UA 含 `TdxW` 的电脑版环境，手机端是死代码，未实现。
- iOS 热更新依赖可访问 `raw.githubusercontent.com`；安卓热更新依赖 Gitee，均无需 VPN。若只下载了部分文件，页面会提示「资源不完整」，完全退出 App 重开即可补全。热更新内容无额外签名校验。
- 股票 / 机构列表列比较多，首屏显示名称、涨幅、净额、连板（机构数），向右滑动看剩余列，顶部有提示条。
- **口径差异**：同花顺官方强度统计（涨停 / 触及涨停 / 打开）与涨停池、跌停池的股票池统计范围不同，与其他行情软件的家数也可能略有出入，情绪页与三池底部已注明。
- **异动解读**只在盘中 / 盘后生成，凌晨与开盘前通常为空，不是 Key 或网络问题；监管异动监控名单仅当日有效。
- **龙虎净额**依赖本地龙虎榜快照，新装或清缓存后当天可能为空，需先打开一次龙虎榜。
- 同花顺官方数据需要用户自行申请并配置 API Key；Key 丢失、配额受限或网络异常时可在「我的 → 数据源自检」逐项定位。
- 本工具仅供复盘研究，不构成投资建议。

## 备用方案（完全不用编译）

`web/` 目录本身就是一个能独立运行的网页。把它放到任意静态托管（GitHub Pages、Vercel、自己的服务器），用 Safari 打开后「添加到主屏幕」，同样能得到图标 + 全屏的运行效果，功能与本 App 相同。区别只是入口在浏览器里，不是原生壳；此时 `app.js` 里的热更新版本显示仍指向本仓库，仅作参考。
