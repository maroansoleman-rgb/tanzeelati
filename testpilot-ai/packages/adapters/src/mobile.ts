import type { Adapter } from "./index.ts";
import { mkCase, unsupported } from "./index.ts";

const NO_EMU = "Building and running mobile apps needs the platform SDK and an emulator or device, which are not available. Only static analysis is supported.";
export const flutterAdapter: Adapter = {
  id: "flutter", name: "Flutter",
  detect: (_c, a) => { const d = a.detections.find((x) => x.name === "Flutter app"); return d ? { kind: "adapter", name: "flutter", confidence: "high", evidence: d.evidence } : null; },
  capabilities: ["pubspec.yaml validation", "asset reference check", "`flutter analyze` only if the flutter tool is installed"],
  requiredTools: [{ name: "flutter", purpose: "flutter analyze (optional)" }],
  environmentNotes: "No emulator. Widget/integration tests and builds are NOT_RUN.",
  engines: ["mobile.flutter-pubspec", "mobile.flutter-analyze"],
  plan: () => [
    mkCase("mobile.flutter-pubspec", "mobile", "Flutter pubspec validation", "Checks name, SDK constraints, dependency declarations and that declared assets exist.", "pubspec.yaml is valid and assets exist.", "mobile.flutter-pubspec", { params: {} }),
    mkCase("mobile.flutter-analyze", "mobile", "flutter analyze", "Runs the Dart/Flutter analyzer.", "No analyzer issues.", "mobile.flutter-analyze", { requiredTools: ["flutter"], requires: { isolation: true }, risk: "MEDIUM" }),
    unsupported(mkCase("mobile.flutter-build", "mobile", "Build and widget/integration tests", "Would build the app and run its tests on a device.", "Build and tests pass.", "none"), NO_EMU),
  ],
};
export const androidAdapter: Adapter = {
  id: "android", name: "Android (Gradle)",
  detect: (_c, a) => { const d = a.detections.find((x) => x.name === "Android (Gradle)"); return d ? { kind: "adapter", name: "android", confidence: "high", evidence: d.evidence } : null; },
  capabilities: ["AndroidManifest.xml security review", "Gradle configuration review (SDK levels, signing, debuggable)"],
  requiredTools: [],
  environmentNotes: "No Android SDK or emulator: unit/instrumented tests and builds are NOT_RUN.",
  engines: ["mobile.android-manifest", "mobile.android-gradle"],
  plan: () => [
    mkCase("mobile.android-manifest", "mobile", "AndroidManifest security review", "Flags debuggable builds, allowBackup, cleartext traffic, exported components without permission and dangerous permissions.", "No risky manifest settings.", "mobile.android-manifest", { risk: "MEDIUM" }),
    mkCase("mobile.android-gradle", "mobile", "Gradle configuration review", "Checks minSdk/targetSdk, hard-coded signing passwords and outdated plugin markers.", "Configuration is reasonable.", "mobile.android-gradle", { risk: "MEDIUM" }),
    unsupported(mkCase("mobile.android-build", "mobile", "Gradle build and instrumented tests", "Would build the APK and run tests on an emulator.", "Build and tests pass.", "none"), NO_EMU),
  ],
};
export const reactNativeAdapter: Adapter = {
  id: "react-native", name: "React Native",
  detect: (_c, a) => { const d = a.detections.find((x) => x.name === "React Native"); return d ? { kind: "adapter", name: "react-native", confidence: "high", evidence: d.evidence } : null; },
  capabilities: ["detection and baseline static checks only"], requiredTools: [], environmentNotes: "Native build and device tests are not supported here.", engines: [],
  plan: () => [unsupported(mkCase("mobile.rn-build", "mobile", "React Native build and device tests", "Would build and run the app.", "Build and tests pass.", "none"), NO_EMU)],
};
export const mobileAdapters: Adapter[] = [flutterAdapter, androidAdapter, reactNativeAdapter];
