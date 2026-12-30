import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.kuula.app',
  appName: 'Kuula',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    contentInset: 'automatic',
    scrollEnabled: false,
  },
  plugins: {
    // Android 15+ draws apps edge to edge; this sets the icons on the navy strip.
    SystemBars: { style: 'DARK' },
    SplashScreen: {
      launchShowDuration: 1500,
      backgroundColor: '#103B70',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      androidSplashResourceName: 'splash',
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#103B70',
      overlaysWebView: false,
    },
  },
};

export default config;
