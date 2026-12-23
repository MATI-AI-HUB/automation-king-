#!/usr/bin/env bash
# Local Android signing bootstrap for apps/banglar-voice-studio/android (5 flavors: reader, reporter, studio, admin, tv).
# Uses keytool and creates git-ignored keystore/key.properties files matching build.gradle env vars.
set -euo pipefail

ANDROID_DIR="${1:-apps/banglar-voice-studio/android}"
KEYSTORE_DIR="${ANDROID_DIR}/app/keystore"
FLAVORS=(reader reporter studio admin tv)
KS_PATH="${KEYSTORE_DIR}/banglar-voice-release.jks"
KP_PATH="${ANDROID_DIR}/key.properties"

mkdir -p "$KEYSTORE_DIR"

touch .gitignore
for entry in "*.jks" "*.keystore" "key.properties" "android_keystore/*.jks" "android_keystore/key.properties"; do
  grep -qxF "$entry" .gitignore || echo "$entry" >> .gitignore
done

echo "=== Banglar Voice Android Signing Setup ==="
echo "Target project : $ANDROID_DIR"
echo "Flavors        : ${FLAVORS[*]}"
echo "Keystore path  : $KS_PATH"
echo

if [ ! -f "$KS_PATH" ]; then
  read -r -p "Generate NEW shared release keystore at ${KS_PATH}? [y/N]: " gen
  if [[ ! "$gen" =~ ^[Yy]$ ]]; then
    echo "Skipped. Place your keystore at ${KS_PATH} and rerun."
    exit 0
  fi
  read -s -r -p "Store password: " sp; echo
  read -s -r -p "Key password (blank=store): " kp; echo
  [ -z "$kp" ] && kp="$sp"
  read -r -p "Alias [banglarvoice]: " al
  [ -z "$al" ] && al="banglarvoice"
  read -r -p "DN [CN=BanglarVoice, OU=Mobile, O=BanglarVoice, L=Dhaka, ST=Dhaka, C=BD]: " dn
  [ -z "$dn" ] && dn="CN=BanglarVoice, OU=Mobile, O=BanglarVoice, L=Dhaka, ST=Dhaka, C=BD"
  keytool -genkeypair -v -keystore "$KS_PATH" -alias "$al" -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$sp" -keypass "$kp" -dname "$dn"
else
  read -s -r -p "Store password: " sp; echo
  read -s -r -p "Key password (blank=store): " kp; echo
  [ -z "$kp" ] && kp="$sp"
  read -r -p "Alias [banglarvoice]: " al
  [ -z "$al" ] && al="banglarvoice"
fi

ABS_KS="$(cd "$KEYSTORE_DIR" && pwd)/banglar-voice-release.jks"
cat > "$KP_PATH" <<EOF
# Local signing (git-ignored). DO NOT COMMIT.
storeFile=${ABS_KS}
keyAlias=${al}
keyPassword=${kp}
storePassword=${sp}
EOF
chmod 600 "$KP_PATH" "$KS_PATH"

echo
echo "Wrote: $KP_PATH"
echo "To build all 5 flavors with apps/banglar-voice-studio/android/app/build.gradle:"
echo "  export ANDROID_KEYSTORE_PATH='${ABS_KS}'"
echo "  export ANDROID_KEYSTORE_PASS='<store-password>'"
echo "  export ANDROID_KEY_ALIAS='${al}'"
echo "  export ANDROID_KEY_PASS='<key-password>'"
echo "  export APP_BASE_URL='https://banglar-voice-api.onrender.com'"
echo "  gradle -p ${ANDROID_DIR} assembleReaderRelease assembleReporterRelease assembleStudioRelease assembleAdminRelease assembleTvRelease --no-daemon"
echo "=== Done. Back up ${KS_PATH} OFF-DEVICE! ==="
