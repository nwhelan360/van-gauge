# van-gauge

A phone dash gauge for a van: GPS elevation, plus pitch, roll and yaw from the phone's motion sensors.

Open https://nwhelan360.github.io/van-gauge/ on a phone and add it to the home screen. It needs motion and location access, and an `https://` address.

- **Mount setup** (once): teaches the app how the phone sits in the van, using level ground or two readings facing opposite ways on the same spot.
- **Calibrate** (each launch, while stopped): settles the sensors and centers yaw. Pitch and roll stay relative to true gravity.

The web version has no build step. `core.js` holds the maths, `app.js` the interface, `sw.js` the offline cache.

## Android app

`android/` wraps the same page in a small native app. It reads the phone's motion sensor directly, corrects GPS height to sea level, and has no internet permission.

`./android/build.sh` writes `van-gauge.apk`. It needs Linux, JDK 17+, curl and zip. Raise `VERSION_CODE` for each release.

The APK is signed with `android/signing.jks`, which is not in this repository. Keep a copy: Android installs an update only if it was signed with the same key.
