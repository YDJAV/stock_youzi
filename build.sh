#!/usr/bin/env bash
# 游资动向 iOS 版 —— 构建脚本
# 在 macOS（含 GitHub Actions 的 macos runner）上执行，产出免签 ipa，可直接用 TrollStore 安装。
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="游资动向"
EXEC_NAME="LHB"
MIN_IOS="14.0"
OUT_DIR="build"
PAYLOAD="$OUT_DIR/Payload"
APP="$PAYLOAD/${APP_NAME}.app"
IPA_NAME="YouZiDongXiang.ipa"
IPA="$OUT_DIR/$IPA_NAME"

echo "==> 清理输出目录"
rm -rf "$OUT_DIR"
mkdir -p "$APP/web"

echo "==> 工具链"
xcodebuild -version || true
SDK_PATH="$(xcrun --sdk iphoneos --show-sdk-path)"
echo "SDK: $SDK_PATH"

echo "==> 编译 arm64 可执行文件"
xcrun --sdk iphoneos swiftc \
  -sdk "$SDK_PATH" \
  -target "arm64-apple-ios${MIN_IOS}" \
  -O \
  Sources/main.swift \
  Sources/AppDelegate.swift \
  Sources/RootViewController.swift \
  Sources/LocalHTTPServer.swift \
  Sources/WebUpdater.swift \
  -o "$APP/$EXEC_NAME" \
  -framework UIKit \
  -framework WebKit \
  -framework Foundation

echo "==> 组装 .app"
cp Resources/Info.plist "$APP/Info.plist"
cp web/index.html web/mobile.css web/mobile.js web/topic.js web/kline.js web/pool.js web/rotation.js web/hot.js web/app.js web/jquery.min.js "$APP/web/"
if [ -f web-version.json ]; then
  cp web-version.json "$APP/web-version.json"
fi
if ls Resources/icons/*.png >/dev/null 2>&1; then
  cp Resources/icons/*.png "$APP/"
fi
printf 'APPL????' > "$APP/PkgInfo"

echo "==> ad-hoc 签名（TrollStore 会再套一层 ldid 假签名）"
codesign --force --sign - --timestamp=none "$APP"
codesign -dv "$APP" 2>&1 | head -n 20 || true

echo "==> 打包 ipa"
( cd "$OUT_DIR" && rm -f "$IPA_NAME" && zip -qry "$IPA_NAME" Payload )

ls -lh "$IPA"
echo "构建完成: $IPA"
