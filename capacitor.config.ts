import type { CapacitorConfig } from '@capacitor/cli';
const config: CapacitorConfig = {
  appId: 'local.jian.reader', appName: '简读', webDir: 'dist/android',
  android: { allowMixedContent: false, webContentsDebuggingEnabled: false },
  plugins: { LocalNotifications: { smallIcon: 'ic_stat_book', iconColor: '#3f604a' }, SystemBars: { insetsHandling: 'native', initialViewportFitValueHint: 'cover' } }
};
export default config;
