# 复盘助手 · 安卓版（Android WebView 壳）

与 iOS 版共用同一套 `web/` 页面代码，只是换成 Android 原生壳：

- 网页资源内置在 APK 的 `assets/web/` 作为兜底，**首次打开 / 无网络 / 下载失败也能正常使用**；
- **热更新走 Gitee**（`https://gitee.com/dongyyds/stock_youzi/raw/main`）：启动时后台拉取 `web-version.json`，线上版本更高就原生下载清单里的全部页面文件到应用私有目录 `web/`，下次启动优先使用；不依赖 GitHub、无需 VPN；
- 下载用 `HttpURLConnection` 手动跟随 Gitee raw 的 302 跳转，不受 WebView 跨域限制；全部文件下载成功并校验后才原子替换，失败自动清理临时目录保留旧版本；
- 页面通过虚拟域名 `https://yz.local/` 提供（`shouldInterceptRequest` 优先读热更新目录、缺文件回退 assets），保持 `localStorage`、跨域请求行为与普通网页一致；
- 同花顺 Key 仍只保存在本机 WebView 的 `localStorage`（`yz_ths_key`），不写进安装包，也关闭了系统备份（`allowBackup=false`）；
- 「我的 → 最新版本」与数据源自检里的版本查询由壳应答：返回启动时从 Gitee 查到的最新版本号，附带 `Access-Control-Allow-Origin: *`；断网时回退为当前运行版本，不会卡住或报错。

## 热更新流程

以后只改 `web/` 页面功能时：

1. 按原流程同时推送到 GitHub 与 Gitee，并把 `web-version.json` 的 `version` 调高；
2. 手机上**完全退出 App 再打开**：启动时后台比对 Gitee 版本，更高则下载全部文件并提示「已下载新版本 x.y.z，完全退出再打开生效」；
3. 再开一次即运行新页面（旧版本在下载完成前始终可用）。

只有改动安卓壳本身（`android/` 下 Java / 资源 / 脚本）才需要重新打包 APK；同一签名可直接覆盖安装，股票池、Key 与设置都会保留。

## 环境要求

- 手机：Android 7.0（API 24）及以上
- 构建：JDK 17+、Android SDK（`platforms;android-34` 与 `build-tools;34.0.0`）、`zip`

## 目录

```
android/
├─ build_android.sh                         一键构建脚本（aapt2 + javac + d8 + zipalign + apksigner）
├─ app/src/main/
│  ├─ AndroidManifest.xml                   包名 com.kph.lhb.android，竖屏，版本由脚本按 app.js 自动注入
│  ├─ java/com/kph/lhb/android/MainActivity.java  WebView + yz.local 资源服务 + Gitee 热更新 + 返回键处理
│  ├─ res/                                  图标（5 个密度）与深色主题
│  └─ assets/web/                           内置网页资源（打包前由脚本自动从仓库根目录 web/ 同步）
└─ keystore/                                签名密钥（不入库，见下）
```

## 构建

```bash
# 打包脚本会自动把仓库根目录 web/ 下的网页资源同步到 assets/web/
ANDROID_SDK_ROOT=/path/to/sdk bash android/build_android.sh
# 产物：android/build/YouZiDongXiang-android.apk
```

脚本会自动从 `assets/web/app.js` 的 `WEB_VERSION` 读取版本号，并换算 `versionCode = 主*10000 + 次*100 + 修订`（如 1.18.4 → 11804），无需手改 Manifest。

## 签名说明

固定使用 `android/keystore/youzi.jks`（口令 `youzi2026`，自签测试用），保证后续版本可以覆盖安装、保留本机数据（股票池、Key 等）。该文件**不提交到仓库**；如果在新环境构建，把同一份 keystore 放回 `android/keystore/youzi.jks` 即可，否则脚本会自动生成新 key，但新 key 签出的 APK 无法覆盖安装旧版本。
