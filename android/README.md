# 复盘助手 · 安卓版（Android WebView 壳）

与 iOS 版共用同一套 `web/` 页面代码，只是换成 Android 原生壳：

- 网页资源全部打包进 APK 的 `assets/web/`，**不依赖 GitHub 热更新**，没有 VPN 也能正常打开；
- 页面通过虚拟域名 `https://yz.local/` 提供（`shouldInterceptRequest` 从 assets 读取），保持 `localStorage`、跨域请求行为与普通网页一致；
- 同花顺 Key 仍只保存在本机 WebView 的 `localStorage`（`yz_ths_key`），不写进安装包，也关闭了系统备份（`allowBackup=false`）；
- 「我的 → 最新版本」的检查请求会由壳本地应答（返回 APK 内置版本号），断网 / 无 VPN 时不会卡住，也不会报错。

## 环境要求

- 手机：Android 7.0（API 24）及以上
- 构建：JDK 17+、Android SDK（`platforms;android-34` 与 `build-tools;34.0.0`）、`zip`

## 目录

```
android/
├─ build_android.sh                         一键构建脚本（aapt2 + javac + d8 + zipalign + apksigner）
├─ app/src/main/
│  ├─ AndroidManifest.xml                   包名 com.kph.lhb.android，竖屏，版本由脚本按 app.js 自动注入
│  ├─ java/com/kph/lhb/android/MainActivity.java  WebView + yz.local 资源拦截 + 返回键处理
│  ├─ res/                                  图标（5 个密度）与深色主题
│  └─ assets/web/                           网页资源（与仓库根目录 web/ 保持同步）
└─ keystore/                                签名密钥（不入库，见下）
```

## 构建

```bash
# 1. 同步网页资源（发布新版本时）
cp web/* android/app/src/main/assets/web/

# 2. 打包
ANDROID_SDK_ROOT=/path/to/sdk bash android/build_android.sh
# 产物：android/build/YouZiDongXiang-android.apk
```

脚本会自动从 `assets/web/app.js` 的 `WEB_VERSION` 读取版本号，并换算 `versionCode = 主*10000 + 次*100 + 修订`（如 1.18.2 → 11802），无需手改 Manifest。

## 签名说明

固定使用 `android/keystore/youzi.jks`（口令 `youzi2026`，自签测试用），保证后续版本可以覆盖安装、保留本机数据（股票池、Key 等）。该文件**不提交到仓库**；如果在新环境构建，把同一份 keystore 放回 `android/keystore/youzi.jks` 即可，否则脚本会自动生成新 key，但新 key 签出的 APK 无法覆盖安装旧版本。
