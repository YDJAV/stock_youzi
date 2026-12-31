# 复盘助手 · AI 接手交接说明

> 本文件是**给 AI 看的项目长期记忆**，不随聊天会话消失，随 `main` 分支在 GitHub / Gitee 双端同步。
> 新会话接续口令：**「继续开发 stock_youzi，先读仓库里的 AGENTS.md 和 README.md」**
> 功能说明、目录结构、数据源清单见 [README.md](README.md)；本文件只记录**操作性事实、发布纪律、已定决策和踩过的坑**。

## 1. 项目身份

- 名称：**复盘助手**（App 显示名；安装包 `复盘助手-android.apk` / `YouZiDongXiang.ipa`）
- 业务：A 股短线 / 游资复盘助手；原生薄壳 + `web/` 网页业务，改功能主要改 `web/`，热更新生效
- 包名：iOS `com.kph.lhb.ios`（TrollStore 安装，最低 iOS 14）；Android `com.kph.lhb.android`（minSdk 24，target 34）
- 当前网页版本：**1.19.2**（以 `web-version.json` 的 `version` 为准）

## 2. 仓库与凭证（关键）

| 项 | 值 |
|---|---|
| GitHub | `YDJAV/stock_youzi`（iOS 热更新源：`raw.githubusercontent.com`） |
| Gitee | `dongyyds/stock_youzi`，公开（Android 热更新源：`gitee.com/.../raw/main`） |
| 本地工作克隆 | `/root/.codebuddy/repo/stock_youzi` |
| 凭证文件 | `/root/.codebuddy/secrets.env`（`GH_PAT`、`GITEE_TOKEN`、`THS_KEY`，`chmod 600`） |
| 安卓签名密钥 | `/root/.codebuddy/android/keystore/youzi.jks`（不入库；加密备份在 GitHub Secrets `ANDROID_KS_B64`）；构建时复制到被忽略的 `android/keystore/` |
| 本地安卓 SDK | `/root/.codebuddy/android/sdk` |

**铁律**
1. **任何提交必须同时推送 GitHub 和 Gitee 的 `main`**，保持双端一致：
   ```bash
   set -a && source /root/.codebuddy/secrets.env && set +a
   git push "https://x-access-token:${GH_PAT}@github.com/YDJAV/stock_youzi.git" main
   git push "https://dongyyds:${GITEE_TOKEN}@gitee.com/dongyyds/stock_youzi.git" main
   ```
2. **Token / Key / 密钥绝不写进仓库、README、日志或提交信息**。需要调同花顺接口时从 `secrets.env` 读 `THS_KEY` 注入请求头 `X-api-key`；用户本机只存在 `localStorage` 的 `yz_ths_key`（JSON 字符串格式）。
3. 仓库 `.gitattributes` 下历史文件存在 CRLF/LF 混杂：提交前只 `git add` 本次改动文件；若无关文件出现换行噪声，用 `git checkout -- <file>` 或恢复其原始换行，不要顺手全量暂存。
4. 修改 git 数据避免 CRLF 时可用 Git Data API；本地操作注意不要引入整文件换行 diff。

## 3. 发布流程

### 只改 `web/`（绝大多数需求）

1. 改代码后递增 `web/app.js` 的 `WEB_VERSION` 和根目录 `web-version.json` 的 `version`；确认 `web-version.json` 的 `files` 清单包含**全部新增/变更文件**（相对 `web/` 的路径）。
2. 更新 `README.md` 的版本号和「版本变更」表；若新增模块也在目录树里补上。
3. 语法校验 `node --check <改动js>`，必要时用 Playwright + 本地 `python3 -m http.server` 在 390×844 视口实测（注意 `yz_ths_key` 存 `JSON.stringify(key)`，模块切换用 `window.__YZ_APP__.setModule('topic')`）。
4. 提交并双推。线上校验：
   - `https://raw.githubusercontent.com/YDJAV/stock_youzi/main/web-version.json`
   - `https://gitee.com/dongyyds/stock_youzi/raw/main/web-version.json`
5. **不用重新打包 APK / IPA**；手机完全退出 App 再打开即热更新（安卓从 Gitee、iOS 从 GitHub，均为下次启动生效）。

### 改原生壳（Android `MainActivity.java` / iOS `Sources/` / 构建脚本）

- Android：先同步 `web/` 到 `assets/web/`，再构建：
  ```bash
  ANDROID_SDK_ROOT=/root/.codebuddy/android/sdk bash android/build_android.sh
  ```
  产物 `android/build/复盘助手-android.apk`；用 `aapt2 dump badging` 核对 `versionName`、`application-label`，用 `apksigner verify --print-certs` 核对签名与旧版一致（保证覆盖安装保留股票池和 Key）。CI 为 `Build Android APK`（runner 预装 SDK）。
- iOS：走 GitHub Actions `Build IPA`（macOS runner，`xcrun swiftc` 交叉编译 arm64 + ad-hoc 签名），产物 `YouZiDongXiang-ipa`。公共 macOS runner 偶尔排队超时被取消，不是代码错误；重跑或下载上一次成功产物即可。

## 4. 已定决策与口径（别重复纠结）

- **不做「通达信龙虎看盘席位预估成本价」**：公开龙虎榜仅披露席位买卖金额，无席位成交股数与逐笔归属；通达信官方 TdxAiData / MCP 也没有该字段，终端内的 `?预估成本` 是内部拟合且未开放。硬做只会是假精度。若以后要做，只能显示不挂席位的「个股当日均价 / 成交密集区」。
- **放量口径**（`web/rotation.js` 回流确认）：`volRatio = 今日板块成交额 ÷ 前20日均额`（不含今日），`>= 1.1` 才算 ✓放量；东财 K 线兜底无 `turnover` 时显示 `—`。「主升间隔」筛主升日用的是 `涨幅≥2% 且 成交额≥前20日均额×0.8`，两者不是同一门槛。
- **情绪页近 15/30 日走势图**（1.19.0+）：涨停/跌停家数取同花顺历史涨跌停池 `limit-up-pool` / `limit-down-pool` 的 `pagination.total`（`date_ms` 指定历史日期）；上涨/下跌家数由同花顺全市场日K Parquet（`daily-k-10d/download-url`，直链 CORS 允许，浏览器端 `hyparquet.min.js` 解析约 57ms）计算，并有随网页发布的 45 交易日静态基线 `pulse-history.json` 兜底，不依赖用户每天打开 App。冰点＝上涨<1000 或跌停显著压过涨停；高潮＝上涨>4000 或涨停≥80 且跌停≤10。
- **热更新清单是显式文件列表**，不是目录扫描；新增任何 `web/` 文件必须加入 `web-version.json` 的 `files`，否则双端都拿不到。
- **UI 风格**：暗色，红涨 `#ef5350` / 绿跌 `#26a69a` / 金 `#ffb74d` / 冰点青 `#4dd0e1`；单栏移动优先。

## 5. 踩过的坑（避免重犯）

| 坑 | 结论 |
|---|---|
| Gitee raw 返回 302 到 `raw.giteeusercontent.com` 且无 CORS | Android 必须用原生 `HttpURLConnection` 手动跟随 302 下载，不能靠 WebView fetch |
| Gitee 仓库默认私有 / 连接器无写权限 | 用 `GITEE_TOKEN` 调 Gitee API 改公开并推送 |
| GitHub Actions `setup-android` 失效 | 工作流使用 runner 预装 Android SDK，别再引入该 action |
| 情绪页下拉刷新跳回旧「当日最强题材」 | `web/topic.js` 的 `__renderTopicPage` 遗漏 `pulse` 分支；刷新需对 `pulse/rotation/hot/ladder` 调 `__renderX(extra, true)` |
| 全市场雷达点进去回不了「我的追踪」 | `radar.js` 曾 `innerHTML=''` 清空外层切换条；只重绘 `#rdRoot` |
| 启动默认题材页顶部露出龙虎榜页签/日期栏 | `mobile.js` 异步创建 `#mHead` 晚于 `app.js` 隐藏逻辑；`applyHeader` 持续校正 + 预先隐藏 |
| 涨停梯队/原因被截断 | 去掉数量限制和字数截断；涨停多时用默认折叠 6 只 + 展开限高滚动，避免把 K 线挤后 |
| **走势图异步重绘清空整个情绪页**（1.19.1 已修） | 走势图必须用独立容器 `.pt-holder`，绝不与 `.pls-wrap` 共用；异步重绘只动自己 |
| `T.eachLimit` 不收集 worker 返回值 | 需要累积结果时自行维护数组，勿对 `eachLimit().then(list => list.filter(...))` 取值；否则在线补拉涨跌停池静默失败 |
| 新交易日走势图涨跌停柱缺失 | 补拉日期不能只取 `state.days` 已有日期（静态基线会滞后）；须结合交易日历 + 最近自然日兜底，且盘后允许绕过刷新冷却 |
| 克隆后无关文件 CRLF 脏 diff | 选择性暂存，勿全量 `git add -A` |

## 6. 变更本文件

每当确立新的长期约定、数据源口径或踩坑结论时，顺手更新 `AGENTS.md` 并随代码双端推送。这样即使聊天会话被删除，下一轮也能无缝接上。
