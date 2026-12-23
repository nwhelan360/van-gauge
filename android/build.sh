#!/usr/bin/env bash
# Builds van-gauge.apk with JDK 17+, curl and zip only; no Android Studio or SDK needed.
# Signs with android/signing.jks (never commit it). Updates install only if signed with the same key.
set -euo pipefail
cd "$(dirname "$0")"
VERSION_CODE=${VERSION_CODE:-2} VERSION_NAME=${VERSION_NAME:-1.1} PASS=${KEY_PASS:-vangauge}
G=https://maven.google.com C=https://repo1.maven.org/maven2 T=.tools B=build
AAPT=8.5.2-11315950 R8=8.5.35 SIG=8.5.2 FW=14-robolectric-10818077
mkdir -p $T; rm -rf $B; mkdir -p $B/classes $B/gen $B/assets/web
get() { [ -s "$T/$1" ] || { curl -fsSL --retry 3 -o "$T/$1.part" "$2" && mv "$T/$1.part" "$T/$1"; }; }
get aapt2.jar "$G/com/android/tools/build/aapt2/$AAPT/aapt2-$AAPT-linux.jar" &
get r8.jar "$G/com/android/tools/r8/$R8/r8-$R8.jar" &
get apksig.jar "$G/com/android/tools/build/apksig/$SIG/apksig-$SIG.jar" &
get android.jar "$C/org/robolectric/android-all/$FW/android-all-$FW.jar" &
wait
for f in aapt2 r8 apksig android; do [ -s "$T/$f.jar" ] || { echo "Download failed: $f"; exit 1; }; done
[ -x $T/aapt2 ] || { (cd $T && jar xf aapt2.jar aapt2); chmod +x $T/aapt2; }
[ -f signing.jks ] || keytool -genkeypair -keystore signing.jks -storepass "$PASS" -alias van -keyalg RSA -keysize 3072 -validity 12000 -dname "CN=Van gauge"

cp ../index.html ../style.css ../core.js ../app.js ../manifest.webmanifest ../icon-192.png $B/assets/web/
$T/aapt2 compile --dir res -o $B/res.zip
$T/aapt2 link -o $B/base.apk -I $T/android.jar --manifest AndroidManifest.xml --java $B/gen -A $B/assets \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" $B/res.zip
javac -nowarn -source 11 -target 11 -cp $T/android.jar -d $B/classes $(find src $B/gen -name '*.java')
java -cp $T/r8.jar com.android.tools.r8.D8 --release --min-api 26 --lib $T/android.jar --output $B $(find $B/classes -name '*.class')
(cd $B && zip -qj base.apk classes.dex)
javac -cp $T/apksig.jar -d $B/tools tools/Sign.java
java -cp $T/apksig.jar:$B/tools Sign $B/base.apk ../van-gauge.apk signing.jks "$PASS"
