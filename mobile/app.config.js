const fs = require("fs");
const path = require("path");

const purpose = "NSPrivacyCollectedDataTypePurposeAppFunctionality";
const collected = ["Name", "PhoneNumber", "EmailAddress", "PhysicalAddress", "OtherUserContactInfo", "OtherFinancialInfo", "CreditInfo", "PaymentInfo", "CoarseLocation", "SensitiveInfo", "PhotosorVideos", "CustomerSupport", "UserID", "DeviceID", "OtherDataTypes"];
// Firebase's file is needed for alerts on Android. Without it the app builds and simply has no phone alerts.
const firebase = process.env.GOOGLE_SERVICES_JSON || path.join(__dirname, "google-services.json");
const hasFirebase = fs.existsSync(firebase);
const usage = {
  camera: "Kuula uses the camera when you photograph your National ID, portrait, business or profile picture.",
  photos: "Kuula uses the photos you choose for your identity check, loan application or profile.",
  location: "Kuula uses your approximate location once, when you tap the button to pin your business on the map.",
  face: "Kuula uses Face ID to unlock the app without typing your PIN.",
};

module.exports = {
  expo: {
    name: "Kuula",
    slug: "kuula",
    version: "3.0.0",
    scheme: "kuula",
    platforms: ["ios", "android", "web"],
    orientation: "portrait",
    userInterfaceStyle: "light",
    icon: "./assets/icon.png",
    ios: {
      bundleIdentifier: "com.kuula.app",
      buildNumber: process.env.KUULA_BUILD_NUMBER || "30000",
      supportsTablet: true,
      config: { usesNonExemptEncryption: false },
      infoPlist: {
        CFBundleLocalizations: ["en", "lg", "sw"],
        NSCameraUsageDescription: usage.camera,
        NSPhotoLibraryUsageDescription: usage.photos,
        NSLocationWhenInUseUsageDescription: usage.location,
        NSLocationDefaultAccuracyReduced: true,
        NSFaceIDUsageDescription: usage.face,
      },
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyTrackingDomains: [],
        NSPrivacyCollectedDataTypes: collected.map((type) => ({
          NSPrivacyCollectedDataType: `NSPrivacyCollectedDataType${type}`, NSPrivacyCollectedDataTypeLinked: true, NSPrivacyCollectedDataTypeTracking: false, NSPrivacyCollectedDataTypePurposes: [purpose],
        })),
      },
    },
    android: {
      package: "com.kuula.app",
      versionCode: Number(process.env.KUULA_BUILD_NUMBER || 30000),
      allowBackup: false,
      adaptiveIcon: { foregroundImage: "./assets/adaptive.png", backgroundColor: "#FFFFFF" },
      ...(hasFirebase ? { googleServicesFile: firebase } : {}),
      permissions: ["android.permission.CAMERA", "android.permission.ACCESS_COARSE_LOCATION"],
      blockedPermissions: [
        "ACCESS_FINE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "FOREGROUND_SERVICE", "FOREGROUND_SERVICE_LOCATION", "RECORD_AUDIO", "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE",
        "READ_MEDIA_IMAGES", "READ_MEDIA_VIDEO", "READ_MEDIA_VISUAL_USER_SELECTED", "SYSTEM_ALERT_WINDOW",
      ].map((name) => `android.permission.${name}`),
    },
    web: { bundler: "metro", output: "single" },
    plugins: [
      "expo-status-bar",
      "expo-sharing",
      ["expo-secure-store", { configureAndroidBackup: false, faceIDPermission: usage.face }],
      ["expo-local-authentication", { faceIDPermission: usage.face }],
      ["expo-image-picker", { cameraPermission: usage.camera, photosPermission: usage.photos, microphonePermission: false }],
      ["expo-location", { locationWhenInUsePermission: usage.location, locationAlwaysAndWhenInUsePermission: false, locationAlwaysPermission: false, motionUsagePermission: false, locationFullAccuracyPermission: false }],
      ["expo-notifications", { icon: "./assets/notification.png", color: "#103B70", defaultChannel: "default", mode: "production" }],
      ["expo-splash-screen", { image: "./assets/splash.png", imageWidth: 150, backgroundColor: "#F4F7FA" }],
      ["expo-build-properties", { android: { compileSdkVersion: 36, targetSdkVersion: 36 } }],
      "@react-native-community/datetimepicker",
    ],
    extra: { pushReady: hasFirebase },
  },
};
