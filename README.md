# van-gauge

A phone dash gauge for a van: GPS elevation, plus pitch, roll and yaw from the phone's motion sensors.

Open https://nwhelan360.github.io/van-gauge/ on a phone and add it to the home screen. It needs motion and location access, and an `https://` address.

## How it measures

- **Pitch, roll and yaw** come from the app's own sensor fusion (`core.js`). The gyroscope carries every quick movement, so the gauges don't lag. The accelerometer pulls the result back to true gravity, but only while the van isn't speeding up, braking or cornering, since those look like tilt.
- **Calibration** measures the gyroscope's drift and removes it. It runs by itself whenever the van is stopped, and the Calibrate button does it on demand in two seconds. It never assumes the ground is level.
- **The mount** (how the phone sits in the van) is set up once. Say the van is level, or let the app learn it from driving: forward from how the phone feels speed changes, level from matching measured pitch against the climb actually gained.
- **Yaw** is steadied by GPS direction of travel while moving.
- **Elevation** uses the barometer for quick changes and GPS for the absolute level (Android app), or GPS alone.

`node test/drive.js` checks all of this against a simulated drive. `node test/page.js` runs the page in a headless browser.

The web version has no build step. `core.js` holds the sensor fusion, `app.js` the interface, `sw.js` the offline cache.

## Android app

`android/` wraps the same page in a small native app. It feeds the page raw gyroscope, accelerometer and barometer readings 100 times a second, corrects GPS height to sea level, and has no internet permission.

`./android/build.sh` writes `van-gauge.apk`. It needs Linux, JDK 17+, curl and zip. Raise `VERSION_CODE` for each release.

The APK is signed with `android/signing.jks`, which is not in this repository. Keep a copy: Android installs an update only if it was signed with the same key.
