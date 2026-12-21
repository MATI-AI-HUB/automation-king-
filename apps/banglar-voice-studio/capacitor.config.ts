export interface AndroidFlavorConfig {
  flavor: 'reader' | 'reporter' | 'studio' | 'admin' | 'tv';
  applicationId: string;
  appName: string;
  startRoute: string;
  roleQuery: string;
  isTv: boolean;
  permissions: string[];
}

const runtimeEnv =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

const APP_BASE_URL = (
  runtimeEnv.APP_BASE_URL ||
  runtimeEnv.VITE_API_BASE_URL ||
  'https://banglar-voice-studio..vercel.app'
).replace(/\/+$/, '');

export const ANDROID_FLAVORS: Record<AndroidFlavorConfig['flavor'], AndroidFlavorConfig> = {
  reader: {
    flavor: 'reader',
    applicationId: 'com.banglarvoice.reader',
    appName: 'বাংলার ভয়েস',
    startRoute: '/',
    roleQuery: 'reader',
    isTv: false,
    permissions: ['INTERNET', 'ACCESS_NETWORK_STATE'],
  },
  reporter: {
    flavor: 'reporter',
    applicationId: 'com.banglarvoice.reporter',
    appName: 'BV রিপোর্টার',
    startRoute: '/editorial-desk?role=reporter',
    roleQuery: 'reporter',
    isTv: false,
    permissions: [
      'INTERNET',
      'ACCESS_NETWORK_STATE',
      'CAMERA',
      'RECORD_AUDIO',
      'READ_MEDIA_IMAGES',
      'READ_MEDIA_VIDEO',
    ],
  },
  studio: {
    flavor: 'studio',
    applicationId: 'com.banglarvoice.studio',
    appName: 'BV স্টুডিও',
    startRoute: '/editorial-desk?role=studio',
    roleQuery: 'studio',
    isTv: false,
    permissions: ['INTERNET', 'ACCESS_NETWORK_STATE'],
  },
  admin: {
    flavor: 'admin',
    applicationId: 'com.banglarvoice.admin',
    appName: 'BV অ্যাডমিন',
    startRoute: '/editorial-desk?role=admin',
    roleQuery: 'admin',
    isTv: false,
    permissions: ['INTERNET', 'ACCESS_NETWORK_STATE'],
  },
  tv: {
    flavor: 'tv',
    applicationId: 'com.banglarvoice.tv',
    appName: 'বাংলার ভয়েস TV',
    startRoute: '/editorial-desk?role=tv',
    roleQuery: 'tv',
    isTv: true,
    permissions: ['INTERNET', 'ACCESS_NETWORK_STATE'],
  },
};

const config = {
  appId: 'com.banglarvoice.reader',
  appName: 'বাংলার ভয়েস',
  webDir: 'dist',
  server: {
    url: APP_BASE_URL,
    cleartext: false,
    allowNavigation: ['banglarvoice24news.com', '*.banglarvoice24news.com', 'youtube-nocookie.com'],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  flavors: ANDROID_FLAVORS,
} as const;

export default config;
