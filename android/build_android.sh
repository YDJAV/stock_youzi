#!/usr/bin/env bash
# 复盘助手 Android 打包脚本（纯命令行，不依赖 Gradle）
#
# 依赖：
#   - JDK 17+（javac / keytool）
#   - Android SDK：platforms;android-34 与 build-tools;34.0.0
#   - zip
# 用法：
#   ANDROID_SDK_ROOT=/path/to/sdk bash build_android.sh
#
# 网页资源在 app/src/main/assets/web/，更新功能时替换这些文件后重新执行即可。
# 版本号自动从 assets/web/app.js 里的 WEB_VERSION 读取（versionCode = 主*10000 + 次*100 + 修订）。
set -euo pipefail
cd "$(dirname "$0")"

SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-$HOME/Android/Sdk}}"
BT="$SDK/build-tools/34.0.0"
AJ="$SDK/platforms/android-34/android.jar"
SRC="app/src/main"
OUT="build"
KS="keystore/youzi.jks"
KSPASS="youzi2026"

# 打包前自动同步仓库根目录最新网页资源，避免内置资源落后于 web/
WEB_SRC="$(cd .. && pwd)/web"
if [ -d "$WEB_SRC" ]; then
  mkdir -p "$SRC/assets/web"
  cp -f "$WEB_SRC"/*.html "$WEB_SRC"/*.css "$WEB_SRC"/*.js "$SRC/assets/web/"
fi

if [ ! -f "$AJ" ] || [ ! -x "$BT/aapt2" ]; then
  echo "找不到 Android SDK（需要 platforms/android-34 与 build-tools/34.0.0），当前 SDK=$SDK" >&2
  exit 1
fi

VER=$(grep -o "WEB_VERSION = '[0-9][0-9.]*'" "$SRC/assets/web/app.js" | head -1 | sed "s/.*'\([0-9.]*\)'/\1/")
if [ -z "$VER" ]; then
  echo "无法从 app.js 读取 WEB_VERSION" >&2
  exit 1
fi
IFS='.' read -r VMA VMI VPA <<< "$VER"
VC=$(( 10#${VMA:-1} * 10000 + 10#${VMI:-0} * 100 + 10#${VPA:-0} ))
echo "==> 网页资源版本 $VER (versionCode $VC)"

rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "==> aapt2 compile"
"$BT/aapt2" compile --dir "$SRC/res" -o "$OUT/res.zip"

echo "==> aapt2 link"
"$BT/aapt2" link \
  -o "$OUT/base.apk" \
  -I "$AJ" \
  --manifest "$SRC/AndroidManifest.xml" \
  -R "$OUT/res.zip" \
  --java "$OUT/gen" \
  -A "$SRC/assets" \
  --auto-add-overlay \
  --replace-version \
  --version-code "$VC" \
  --version-name "$VER"

echo "==> javac"
javac -encoding UTF-8 -source 8 -target 8 -nowarn -Xlint:none \
  -classpath "$AJ" -d "$OUT/classes" \
  "$OUT/gen/com/kph/lhb/android/R.java" \
  "$SRC/java/com/kph/lhb/android/MainActivity.java"

echo "==> d8"
"$BT/d8" --release --lib "$AJ" --min-api 24 --output "$OUT/dex" \
  "$OUT/classes/com/kph/lhb/android/"*.class

echo "==> package & zipalign"
cp "$OUT/base.apk" "$OUT/unaligned.apk"
(cd "$OUT/dex" && zip -q -u ../unaligned.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unaligned.apk" "$OUT/aligned.apk"

if [ ! -f "$KS" ]; then
  echo "==> 生成签名密钥 $KS"
  mkdir -p "$(dirname "$KS")"
  keytool -genkeypair -keystore "$KS" -storetype PKCS12 -alias youzi \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KSPASS" -keypass "$KSPASS" \
    -dname "CN=Youzi, OU=Personal, O=Youzi, L=Shanghai, ST=Shanghai, C=CN" >/dev/null
fi

echo "==> apksigner"
"$BT/apksigner" sign \
  --ks "$KS" --ks-pass "pass:$KSPASS" --key-pass "pass:$KSPASS" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out "$OUT/YouZiDongXiang-android.apk" "$OUT/aligned.apk"

"$BT/apksigner" verify --verbose "$OUT/YouZiDongXiang-android.apk" | head -5
ls -lh "$OUT/YouZiDongXiang-android.apk"
echo "==> 完成：$OUT/YouZiDongXiang-android.apk"
