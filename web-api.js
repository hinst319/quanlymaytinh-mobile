/**
 * Web & Mobile PWA Adapter — tự kích hoạt khi chạy trên trình duyệt điện thoại (iOS / Android)
 * hoặc Web ngoài Electron. Cung cấp đầy đủ window.desktopApi y hệt bản Windows .exe:
 * - Gọi Google Apps Script (Ma_NangCap.gs & AdminLicense.gs) không vướng CORS preflight
 * - Sinh Device ID ổn định cho từng điện thoại (hỗ trợ khóa bản quyền Gmail + OTP)
 * - Upload ảnh từ Camera điện thoại lên ImgBB / Cloudinary / Google Drive theo cài đặt
 * - Lưu cấu hình & nhớ đăng nhập bằng localStorage
 */
(function () {
  // Nếu đang chạy trong Electron Desktop App thì giữ nguyên desktopApi gốc từ preload.js
  if (window.desktopApi) return;

  const STORAGE_KEY = 'qlmt_mobile_config_v2';
  const DEVICE_ID_KEY = 'qlmt_mobile_device_id';

  // Đồng bộ mặc định giống main.js
  const DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbzTFUQvfXRgKYcO88B5vBomdUMCXBgQfzWbfTZQwLJE36RzZbGWuyaqU9RCPExbOrX7DA/exec';
  const DEFAULT_API_KEY = '';
  const DEFAULT_LICENSE_SERVER_URL = '';
  const DEFAULT_IMGBB_KEY = '86759fdd84adf27e769a6db94ffaef33';

  const notifClickListeners = [];

  function detectDeviceName() {
    const ua = navigator.userAgent || '';
    if (/iPhone/i.test(ua)) return 'iPhone (iOS)';
    if (/iPad/i.test(ua)) return 'iPad (iPadOS)';
    if (/Android/i.test(ua)) return 'Android Mobile';
    if (/Windows/i.test(ua)) return 'Windows Web';
    if (/Macintosh/i.test(ua)) return 'Mac Web';
    return 'Mobile Web';
  }

  function getMachineInfoSync() {
    let id = '';
    try { id = localStorage.getItem(DEVICE_ID_KEY) || ''; } catch (_e) {}
    if (!id) {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789';
      const seg = (n) => {
        let s = '';
        for (let i = 0; i < n; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
        return s;
      };
      id = `MOB-${seg(4)}-${seg(4)}-${seg(4)}`;
      try { localStorage.setItem(DEVICE_ID_KEY, id); } catch (_e) {}
    }
    return { machineId: id, machineName: detectDeviceName() };
  }

  function loadConfigSync() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          gasUrl: typeof parsed.gasUrl === 'string' && parsed.gasUrl.trim() ? parsed.gasUrl.trim() : DEFAULT_GAS_URL,
          apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : DEFAULT_API_KEY,
          licenseServerUrl: typeof parsed.licenseServerUrl === 'string' ? parsed.licenseServerUrl.trim() : DEFAULT_LICENSE_SERVER_URL,
          license: parsed.license && typeof parsed.license === 'object' ? parsed.license : null,
          storeSettings: parsed.storeSettings && typeof parsed.storeSettings === 'object' ? parsed.storeSettings : null,
          rememberLogin: parsed.rememberLogin !== false,
          savedUser: parsed.savedUser || null,
          savedUsername: parsed.savedUsername || ''
        };
      }
    } catch (_e) {}
    return {
      gasUrl: DEFAULT_GAS_URL,
      apiKey: DEFAULT_API_KEY,
      licenseServerUrl: DEFAULT_LICENSE_SERVER_URL,
      license: null,
      storeSettings: null,
      rememberLogin: true,
      savedUser: null,
      savedUsername: ''
    };
  }

  function saveConfigSync(patch) {
    const next = Object.assign({}, loadConfigSync(), patch || {});
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (_e) {}
    return next;
  }

  // Dùng Content-Type: text/plain (simple CORS request) để trình duyệt điện thoại gọi GAS mượt mà không bị CORS preflight
  async function postToAppsScript(url, payload, label, timeoutMs = 45000) {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl) throw new Error(`Chưa cấu hình URL Web App cho ${label}!`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(cleanUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: Không thể kết nối ${label}.`);
      }
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (_e) {
        if (text.includes('<!DOCTYPE html>') || text.includes('<html')) {
          throw new Error(`${label} trả về trang HTML thay vì JSON. Hãy kiểm tra quyền triển khai "Bất kỳ ai (Anyone)".`);
        }
        throw new Error(`Phản hồi không hợp lệ từ ${label}: ` + text.slice(0, 140));
      }
      if (parsed && parsed.__gas_error) {
        throw new Error(parsed.error || `Lỗi xử lý trên ${label}`);
      }
      if (parsed && parsed.__gas_ok) return parsed.result;
      return parsed;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`Quá thời gian kết nối tới ${label}. Vui lòng kiểm tra Wi-Fi / 4G!`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function callGasInternal(fnName, args, overrideCfg) {
    const cfg = Object.assign({}, loadConfigSync(), overrideCfg || {});
    return postToAppsScript(
      cfg.gasUrl,
      { fn: fnName, args: Array.isArray(args) ? args : [], apiKey: cfg.apiKey || '' },
      'Google Sheet Dữ liệu',
      45000
    );
  }

  async function callLicenseInternal(fnName, args, overrideUrl) {
    const cfg = loadConfigSync();
    const url = (typeof overrideUrl === 'string' && overrideUrl.trim()) ? overrideUrl.trim() : cfg.licenseServerUrl;
    return postToAppsScript(
      url,
      { fn: fnName, args: Array.isArray(args) ? args : [] },
      'Server Bản Quyền',
      30000
    );
  }

  async function uploadImageCloudWeb({ base64Data, fileName, mimeType, cloudConfig }) {
    if (!base64Data || typeof base64Data !== 'string') {
      throw new Error('Dữ liệu ảnh trống!');
    }
    const savedCfg = loadConfigSync();
    const merged = Object.assign({}, savedCfg.storeSettings || {}, cloudConfig || {});
    const provider = String(merged.cloudProvider || 'imgbb').trim().toLowerCase();

    let pureBase64 = base64Data.trim();
    let detectedMime = mimeType || 'image/jpeg';
    const m = pureBase64.match(/^data:([^;]+);base64,(.+)$/);
    if (m) {
      detectedMime = m[1] || detectedMime;
      pureBase64 = m[2];
    }
    const fullDataUrl = `data:${detectedMime};base64,${pureBase64}`;

    if (provider === 'cloudinary') {
      const cloudName = String(merged.cloudinaryCloud || '').trim();
      const uploadPreset = String(merged.cloudinaryPreset || '').trim();
      if (!cloudName || !uploadPreset) {
        throw new Error('Chưa nhập Cloud Name hoặc Upload Preset Cloudinary trong Cài đặt!');
      }
      const form = new FormData();
      form.append('file', fullDataUrl);
      form.append('upload_preset', uploadPreset);
      const resp = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
        method: 'POST',
        body: form
      });
      const json = await resp.json();
      if (!resp.ok || !json || !(json.secure_url || json.url)) {
        throw new Error('Lỗi upload Cloudinary: ' + ((json && json.error && json.error.message) || resp.status));
      }
      return { url: json.secure_url || json.url, provider: 'cloudinary' };
    }

    if (provider === 'gdrive') {
      const folderId = String(merged.gdriveFolderId || '').trim();
      const safeName = fileName || ('anh_mobile_' + Date.now() + '.jpg');
      const res = await callGasInternal('uploadAnhLenDrive', [pureBase64, safeName, detectedMime, folderId]);
      if (res && res.success && res.url) {
        return { url: res.url, provider: 'gdrive' };
      }
      throw new Error((res && res.error) || 'Lỗi upload ảnh lên Google Drive!');
    }

    // Mặc định: ImgBB
    const imgbbKey = String(merged.imgbbKey || '').trim() || DEFAULT_IMGBB_KEY;
    const form = new FormData();
    form.append('image', pureBase64);
    const resp = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(imgbbKey)}`, {
      method: 'POST',
      body: form
    });
    const json = await resp.json();
    if (!resp.ok || !json || !json.success || !json.data || !(json.data.url || json.data.display_url)) {
      throw new Error('Lỗi upload ImgBB: ' + ((json && json.error && json.error.message) || resp.status));
    }
    return { url: json.data.url || json.data.display_url, provider: 'imgbb' };
  }

  window.isMobileWebApp = true;

  window.desktopApi = {
    callGas: async (fn, args = []) => {
      try {
        const data = await callGasInternal(fn, args);
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },
    testGas: async (gasUrl, apiKey) => {
      try {
        const data = await callGasInternal('ping', [], { gasUrl, apiKey });
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },
    getMachineInfo: async () => getMachineInfoSync(),
    testLicenseServer: async (licenseServerUrl) => {
      try {
        const data = await callLicenseInternal('ping', [], licenseServerUrl);
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },
    requestOtp: async (gmail, licenseServerUrl) => {
      try {
        const data = await callLicenseInternal('requestOtp', [gmail], licenseServerUrl);
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },
    verifyOtp: async (gmail, otp, licenseServerUrl) => {
      try {
        const info = getMachineInfoSync();
        const data = await callLicenseInternal('verifyOtp', [gmail, otp, info.machineId, info.machineName], licenseServerUrl);
        if (data && data.success) {
          const lic = (data.license && typeof data.license === 'object') ? data.license : data;
          const patch = {
            license: {
              gmail: lic.gmail || gmail,
              storeName: lic.storeName || '',
              plan: lic.plan || 'Pro',
              expiresAt: lic.expiresAt || '',
              gasUrl: lic.gasUrl || '',
              apiKey: lic.apiKey || '',
              maxDevices: lic.maxDevices || 1,
              usedDevices: lic.usedDevices || 1,
              lastVerifiedAt: Date.now()
            }
          };
          if (licenseServerUrl && licenseServerUrl.trim()) patch.licenseServerUrl = licenseServerUrl.trim();
          if (lic.gasUrl && String(lic.gasUrl).trim()) {
            patch.gasUrl = String(lic.gasUrl).trim();
            patch.apiKey = lic.apiKey || '';
          }
          saveConfigSync(patch);
        }
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },
    checkLicense: async (gmail, licenseServerUrl) => {
      try {
        const cfg = loadConfigSync();
        const info = getMachineInfoSync();
        const target = gmail || (cfg.license && cfg.license.gmail) || '';
        if (!target) return { ok: true, data: { success: false, error: 'Chưa kích hoạt bản quyền.' } };
        const data = await callLicenseInternal('checkLicense', [target, info.machineId], licenseServerUrl);
        if (data && data.success) {
          const lic = (data.license && typeof data.license === 'object') ? data.license : data;
          const nextLic = Object.assign({}, cfg.license || {}, {
            gmail: lic.gmail || target,
            storeName: lic.storeName || (cfg.license && cfg.license.storeName) || '',
            plan: lic.plan || 'Pro',
            expiresAt: lic.expiresAt || '',
            gasUrl: lic.gasUrl || '',
            apiKey: lic.apiKey || '',
            lastVerifiedAt: Date.now()
          });
          const patch = { license: nextLic };
          if (lic.gasUrl && String(lic.gasUrl).trim()) {
            patch.gasUrl = String(lic.gasUrl).trim();
            patch.apiKey = lic.apiKey || '';
          }
          saveConfigSync(patch);
        }
        return { ok: true, data };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },
    deactivateLicense: async () => saveConfigSync({ license: null, savedUser: null }),
    uploadImageCloud: async (payload) => {
      try {
        const res = await uploadImageCloudWeb(payload || {});
        return { ok: true, url: res.url, provider: res.provider };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    },
    aiTest: async (apiKeyOrObj, model, provider) => {
      try {
        const cfg = loadConfigSync();
        const isObj = apiKeyOrObj && typeof apiKeyOrObj === 'object';
        const prov = String((isObj ? apiKeyOrObj.provider : provider) || 'gemini').toLowerCase();
        const rawKey = isObj ? apiKeyOrObj.apiKey : apiKeyOrObj;
        const mdl = isObj ? apiKeyOrObj.model : model;
        const key = prov === 'gemini'
          ? ((rawKey && rawKey.trim()) || (cfg.storeSettings && cfg.storeSettings.geminiApiKey) || '')
          : String(rawKey || '').trim();
        return await window.GeminiHardwareEngine.testProvider(prov, key, mdl);
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    },
    aiEnsureStore: async (apiKey, storeName, displayName) => {
      try {
        const cfg = loadConfigSync();
        const key = (apiKey && apiKey.trim()) || (cfg.storeSettings && cfg.storeSettings.geminiApiKey) || '';
        return await window.GeminiHardwareEngine.ensureFileSearchStore(key, storeName, displayName);
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    },
    aiUploadDoc: async (payload) => {
      try {
        const p = payload || {};
        const cfg = loadConfigSync();
        const key = (p.apiKey && p.apiKey.trim()) || (cfg.storeSettings && cfg.storeSettings.geminiApiKey) || '';
        return await window.GeminiHardwareEngine.uploadDocumentToStore(key, p.storeName, p);
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    },
    aiDeleteDoc: async (apiKey, documentName) => {
      try {
        const cfg = loadConfigSync();
        const key = (apiKey && apiKey.trim()) || (cfg.storeSettings && cfg.storeSettings.geminiApiKey) || '';
        return await window.GeminiHardwareEngine.deleteDocumentFromStore(key, documentName);
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    },
    aiOcrImage: async (payload) => {
      try {
        const p = payload || {};
        const cfg = loadConfigSync();
        const key = (p.apiKey && p.apiKey.trim()) || (cfg.storeSettings && cfg.storeSettings.geminiApiKey) || '';
        return await window.GeminiHardwareEngine.extractImageKnowledge(key, p);
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    },
    aiDiagnose: async (payload) => {
      try {
        const p = payload || {};
        const cfg = loadConfigSync();
        const ss = cfg.storeSettings || {};
        const key = (p.geminiApiKey && p.geminiApiKey.trim()) || (p.apiKey && p.apiKey.trim()) || ss.geminiApiKey || '';
        return await window.GeminiHardwareEngine.diagnose4Tier(Object.assign({}, p, {
          geminiApiKey: key,
          apiKey: key,
          geminiModel: p.geminiModel || ss.geminiModel || 'gemini-helium',
          providersConfig: p.providersConfig || ss.aiProvidersJson || '{}',
          fileStoreName: p.fileStoreName || ss.geminiFileStore || ''
        }));
      } catch (err) { return { ok: false, error: err.message || String(err) }; }
    },
    showNativeNotification: async (payload) => {
      try {
        if (!('Notification' in window)) return { ok: false };
        if (Notification.permission === 'default') {
          await Notification.requestPermission();
        }
        if (Notification.permission !== 'granted') return { ok: false };
        const p = payload || {};
        const n = new Notification(p.title || 'Quản Lý Máy Tính', {
          body: p.body || '',
          icon: 'icons/icon-192.png'
        });
        n.onclick = () => {
          window.focus();
          notifClickListeners.forEach((cb) => { try { cb(p); } catch (_e) {} });
        };
        return { ok: true };
      } catch (_e) {
        return { ok: false };
      }
    },
    onNotificationClick: (cb) => {
      if (typeof cb === 'function') notifClickListeners.push(cb);
    },
    getConfig: async () => loadConfigSync(),
    saveConfig: async (patch) => saveConfigSync(patch),
    setWindowTitle: async (title) => {
      if (title) document.title = String(title);
      return true;
    },
    openExternal: async (url) => {
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    },
    getVersion: async () => '3.3.4',
    checkForUpdates: async () => {
      const currentVersion = '3.3.4';
      try {
        const resp = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const data = await resp.json();
        const latestVersion = String(data.version || currentVersion).trim();
        const a = latestVersion.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        const b = currentVersion.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
        let cmp = 0;
        for (let i = 0; i < 3; i++) {
          if ((a[i] || 0) > (b[i] || 0)) { cmp = 1; break; }
          if ((a[i] || 0) < (b[i] || 0)) { cmp = -1; break; }
        }
        return {
          ok: true,
          isMobile: true,
          currentVersion,
          latestVersion,
          hasUpdate: cmp > 0,
          releaseDate: data.releaseDate || '',
          notes: data.notes || '',
          downloadUrl: data.downloadUrl || ''
        };
      } catch (err) {
        return { ok: false, isMobile: true, currentVersion, error: err.message || String(err) };
      }
    },
    downloadAndInstallUpdate: async () => {
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.update().catch(() => {})));
        }
      } catch (_e) {}
      location.reload();
      return { ok: true, reloaded: true };
    },
    onUpdateProgress: () => {},
    onCheckUpdateMenu: () => {},
    onReloadPage: () => {},
    onOpenSettings: () => {}
  };
})();
