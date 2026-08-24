/**
 * Test env. Set before any src module is imported, because src/config/env.ts
 * validates process.env at import time and would otherwise reject the run.
 */
process.env.NODE_ENV = 'test';
process.env.API_KEY = 'test-api-key-0123456789abcdef';
process.env.LOG_LEVEL = 'fatal';
process.env.LOG_PRETTY = 'false';
process.env.SEND_MIN_INTERVAL_MS = '0';
process.env.MEDIA_PATH = './tests/.tmp-media';
process.env.SESSION_PATH = './tests/.tmp-session';
process.env.DASHBOARD_PASSWORD = 'dashboard-master-password';
process.env.DASHBOARD_COOKIE_SECRET = 'test-cookie-secret-0123456789';
