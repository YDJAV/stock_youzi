# 游资动向 iOS 版（TrollStore 可装）

把安卓「游资动向 V6.11.72」的龙虎榜查看功能，做成一个 iPhone 上能直接用的 App。
界面逻辑与原版一致：总榜 / 股票 / 机构 / 游资 / 营业部 五个页签 + 席位明细下钻，改成单栏手机布局。

## 为什么是这种结构

原 APK 本身就是一个网页壳（`classes.dex` 只有 13KB，全部界面在 `assets/index.html`）。
所以 iOS 版采用同样思路，但把安卓那套「虚拟域名 + 本地代理」换成更简单可靠的方式：

| | 安卓原版 | 本 iOS 版 |
|---|---|---|
| 页面来源 | `https://app.kph.internal/` 拦截请求 | App 内置本地 HTTP 服务 `http://127.0.0.1:8724/`，从 Bundle 的 `web/` 目录发静态文件 |
| 数据请求 | 必须经 PC 端 `kpl-proxy.js` 转发 | 直连数据源（两个接口都返回 `Access-Control-Allow-Origin: *`，跨域直通） |
| 代理检测 | 未连接时红条警告 | 直接跳过（`checkProxy` 恒通过），不再要求 PC |
| 桌面三栏 | 1200px 固定宽 | 单栏 + 页签 + 底部「‹ 返回」按钮 |

用本地 HTTP 服务而不是 `file://`，是因为 `file://` 页面在 WKWebView 里对 `localStorage` 和跨域请求限制较多；走 `127.0.0.1` 后它就是一个普通网页。

## 目录

```
youzi-ios/
├─ Sources/
│  ├─ main.swift                程序入口（无 Storyboard）
│  ├─ AppDelegate.swift         纯代码 UIWindow
│  ├─ RootViewController.swift  WKWebView + 启动本地服务
│  └─ LocalHTTPServer.swift     Network.framework 写的极简静态服务器
├─ Resources/
│  ├─ Info.plist                包名 com.kph.lhb.ios，最低 iOS 14，仅竖屏
│  └─ icons/                    120px、180px 应用图标
├─ web/
│  ├─ index.html                原版页面（已打补丁：viewport + 引入下面两个文件）
│  ├─ jquery.min.js             原版依赖
│  ├─ mobile.css                手机版样式重写
│  └─ mobile.js                 页签/下钻状态机、跳过代理检测
├─ build.sh                     macOS 上编译 + 签名 + 打 ipa
└─ .github/workflows/build.yml  在 GitHub 云端自动出 ipa
```

## 怎么出 ipa（不需要 Mac）

Windows 上编不了 arm64 iOS 二进制（没有 clang/Xcode），用 GitHub 的 macOS runner 编一次即可：

1. 新建一个 GitHub 仓库（私有也行），把本目录内容整体上传（`web`、`Sources`、`Resources`、`build.sh`、`.github` 都要传）。
2. 打开仓库 **Actions** → 左侧 **Build iOS IPA** → **Run workflow** → 等 3~5 分钟。
3. 跑完在本次运行的 **Artifacts** 里下载 `YouZiDongXiang-ipa`，解压得到 `YouZiDongXiang.ipa`。

工作流做的事就是：`xcrun swiftc` 交叉编译 → 拼 `.app` 目录 → `codesign -s -`（ad-hoc）→ zip 成 ipa。
不需要 Apple 开发者账号，不需要证书。

如果你手边有 Mac，也可以直接：

```bash
cd youzi-ios && bash build.sh
```

产物在 `build/YouZiDongXiang.ipa`。

## 怎么装

TrollStore：把 ipa 传到手机（AirDrop / 文件 App / 直链），点开选「用 TrollStore 安装」即可。
TrollStore 安装时会自行 ldid 签名，所以 ad-hoc 签的包也能装。

## 已知差异

- 「通达信联动」（`tdxOpen`、`startTdxWatch`）依赖 UA 含 `TdxW` 的电脑版环境，手机端本来就是死代码，未实现。
- 股票 / 机构两个列表列比较多，首屏显示名称、涨幅、净额、连板（机构数），向右滑动看剩余列，顶部有提示条。
- 日期默认取最近一个有数据的交易日，与原版一致。

## 备用方案（完全不用编译）

`web/` 目录本身就是一个能独立运行的网页。把它放到任意静态托管（GitHub Pages、Vercel、自己的服务器），
用 Safari 打开后「添加到主屏幕」，同样能得到一个图标 + 全屏的运行效果，功能与本 App 相同。
区别只是入口在浏览器里，不是原生壳。
