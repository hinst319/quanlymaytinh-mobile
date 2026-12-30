/**
 * Desktop Bridge v2.0 cho các trang con (chạy trong iframe cùng origin app://local/)
 * - Giả lập hoàn toàn window.google.script.run và window.google.script.url
 * - Cung cấp window.uploadAnhCloud(...) hỗ trợ ImgBB / Cloudinary / Google Drive theo cài đặt của khách
 * - Tự động áp dụng giao diện thương hiệu (White-label màu chủ đạo & Chế độ tối Dark Mode)
 */
(function () {
  function getDesktopApi() {
    if (window.desktopApi) return window.desktopApi;
    try {
      if (window.parent && window.parent !== window && window.parent.desktopApi) {
        return window.parent.desktopApi;
      }
      if (window.top && window.top !== window && window.top.desktopApi) {
        return window.top.desktopApi;
      }
    } catch (_e) {}
    return null;
  }

  function createRunner(successHandler, failureHandler, userObject) {
    return new Proxy({}, {
      get(_target, prop) {
        if (prop === 'withSuccessHandler') {
          return (fn) => createRunner(fn, failureHandler, userObject);
        }
        if (prop === 'withFailureHandler') {
          return (fn) => createRunner(successHandler, fn, userObject);
        }
        if (prop === 'withUserObject') {
          return (obj) => createRunner(successHandler, failureHandler, obj);
        }
        if (typeof prop !== 'string') return undefined;

        return function (...args) {
          const api = getDesktopApi();
          if (!api) {
            const err = new Error('Không tìm thấy cầu nối Desktop API.');
            if (typeof failureHandler === 'function') failureHandler(err, userObject);
            return;
          }
          api.callGas(prop, args)
            .then((res) => {
              if (res && res.ok) {
                if (typeof successHandler === 'function') successHandler(res.data, userObject);
              } else {
                const err = new Error((res && res.error) || 'Lỗi không xác định từ Google Apps Script');
                if (typeof failureHandler === 'function') failureHandler(err, userObject);
                else console.error('[GAS Error]', prop, err);
              }
            })
            .catch((err) => {
              if (typeof failureHandler === 'function') failureHandler(err, userObject);
              else console.error('[GAS Exception]', prop, err);
            });
        };
      }
    });
  }

  window.google = window.google || {};
  window.google.script = window.google.script || {};
  Object.defineProperty(window.google.script, 'run', {
    get() {
      return createRunner(null, null, undefined);
    },
    configurable: true
  });

  window.google.script.url = {
    getLocation(callback) {
      if (typeof callback !== 'function') return;
      const params = {};
      const parameters = {};
      const sp = new URLSearchParams(window.location.search || '');
      for (const [k, v] of sp.entries()) {
        params[k] = v;
        if (!parameters[k]) parameters[k] = [];
        parameters[k].push(v);
      }
      callback({
        hash: (window.location.hash || '').replace(/^#/, ''),
        parameter: params,
        parameters: parameters
      });
    }
  };

  // ==================== VIETQR ĐỘNG (MB BANK & MỌI NGÂN HÀNG VN) ====================
  window.nhanDienMaNganHang = function (tenNH) {
    const s = String(tenNH || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!s) return '';
    if (s.includes('mbbank') || s === 'mb' || s.includes('quandoi')) return 'MB';
    if (s.includes('vietcombank') || s === 'vcb') return 'VCB';
    if (s.includes('techcombank') || s === 'tcb') return 'TCB';
    if (s.includes('vietinbank') || s === 'icb' || s.includes('ctg')) return 'ICB';
    if (s.includes('bidv')) return 'BIDV';
    if (s.includes('acb') || s.includes('achau')) return 'ACB';
    if (s.includes('vpbank') || s === 'vpb') return 'VPB';
    if (s.includes('tpbank') || s === 'tpb' || s.includes('tienphong')) return 'TPB';
    if (s.includes('sacombank') || s === 'stb') return 'STB';
    if (s.includes('agribank') || s === 'vba') return 'VBA';
    if (s.includes('ocb') || s.includes('phuongdong')) return 'OCB';
    if (s.includes('vib') || s.includes('quocte')) return 'VIB';
    if (s.includes('hdbank') || s === 'hdb') return 'HDB';
    if (s.includes('shb')) return 'SHB';
    if (s.includes('msb') || s.includes('hanghai')) return 'MSB';
    if (s.includes('eximbank') || s === 'eib') return 'EIB';
    if (s.includes('seabank') || s === 'seab') return 'SEAB';
    if (s.includes('lpbank') || s.includes('lienviet') || s === 'lpb') return 'LPB';
    if (s.includes('namabank') || s === 'nab') return 'NAB';
    if (s.includes('kienlong') || s === 'klb') return 'KLB';
    if (s.includes('cake')) return 'CAKE';
    if (s.includes('timo')) return 'TIMO';
    return '';
  };

  window.chuanHoaNoiDungQR = function (text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase()
      .slice(0, 50);
  };

  window.taoLinkVietQR = function (soTien, noiDung, overrideSettings) {
    let parentSettings = {};
    try {
      if (window.parent && typeof window.parent.getDesktopStoreSettings === 'function') {
        parentSettings = window.parent.getDesktopStoreSettings() || {};
      }
    } catch (_e) {}
    const s = Object.assign({}, parentSettings, overrideSettings || {});
    const stk = String(s.stk || '').replace(/[^0-9a-zA-Z]/g, '').trim();
    const maNH = String(s.maNganHang || '').trim().toUpperCase() || window.nhanDienMaNganHang(s.nganHang);
    if (!stk || !maNH) {
      return String(s.qrCode || '').trim();
    }
    const amt = Math.max(0, Math.round(Number(soTien) || 0));
    const info = window.chuanHoaNoiDungQR(noiDung);
    const chuTK = String(s.chuTK || '').trim();
    const qs = [];
    if (amt > 0) qs.push('amount=' + amt);
    if (info) qs.push('addInfo=' + encodeURIComponent(info));
    if (chuTK) qs.push('accountName=' + encodeURIComponent(chuTK));
    return `https://img.vietqr.io/image/${encodeURIComponent(maNH)}-${encodeURIComponent(stk)}-compact2.png` + (qs.length ? ('?' + qs.join('&')) : '');
  };

  // ==================== CẦU NỐI GEMINI AI & FILE SEARCH RAG ====================
  window.aiApi = {
    getSettings: () => {
      try {
        if (window.parent && typeof window.parent.getDesktopStoreSettings === 'function') {
          return window.parent.getDesktopStoreSettings() || {};
        }
      } catch (_e) {}
      return {};
    },
    test: (apiKeyOrObj, model, provider) => {
      const api = getDesktopApi();
      return api && api.aiTest ? api.aiTest(apiKeyOrObj, model, provider) : Promise.resolve({ ok: false, error: 'Thiếu cầu nối AI API' });
    },
    ensureStore: (apiKey, storeName, displayName) => {
      const api = getDesktopApi();
      return api && api.aiEnsureStore ? api.aiEnsureStore(apiKey, storeName, displayName) : Promise.resolve({ ok: false, error: 'Thiếu cầu nối AI API' });
    },
    uploadDoc: (payload) => {
      const api = getDesktopApi();
      return api && api.aiUploadDoc ? api.aiUploadDoc(payload) : Promise.resolve({ ok: false, error: 'Thiếu cầu nối AI API' });
    },
    deleteDoc: (apiKey, documentName) => {
      const api = getDesktopApi();
      return api && api.aiDeleteDoc ? api.aiDeleteDoc(apiKey, documentName) : Promise.resolve({ ok: false, error: 'Thiếu cầu nối AI API' });
    },
    ocrImage: (payload) => {
      const api = getDesktopApi();
      return api && api.aiOcrImage ? api.aiOcrImage(payload) : Promise.resolve({ ok: false, error: 'Thiếu cầu nối AI API' });
    },
    diagnose: (payload) => {
      const api = getDesktopApi();
      return api && api.aiDiagnose ? api.aiDiagnose(payload) : Promise.resolve({ ok: false, error: 'Thiếu cầu nối AI API' });
    }
  };

  // ==================== UPLOAD ẢNH ĐA CLOUD (IMGBB / CLOUDINARY / GOOGLE DRIVE) ====================
  window.uploadAnhCloud = async function (base64OrDataUrl, fileName, mimeType, overrideCloudConfig) {
    const api = getDesktopApi();
    if (!api || typeof api.uploadImageCloud !== 'function') {
      return { ok: false, error: 'Không tìm thấy cầu nối upload Cloud trên Desktop.' };
    }
    let parentSettings = null;
    try {
      if (window.parent && typeof window.parent.getDesktopStoreSettings === 'function') {
        parentSettings = window.parent.getDesktopStoreSettings();
      }
    } catch (_e) {}

    const cloudConfig = Object.assign({}, parentSettings || {}, overrideCloudConfig || {});
    return api.uploadImageCloud({
      base64Data: base64OrDataUrl,
      fileName: fileName || ('anh_' + Date.now() + '.jpg'),
      mimeType: mimeType || 'image/jpeg',
      cloudConfig
    });
  };

  // ==================== WHITE-LABEL THEME & DARK MODE ENGINE ====================
  function hexToRgb(hex) {
    const clean = String(hex || '#4f46e5').replace('#', '').trim();
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const num = parseInt(full, 16);
    if (isNaN(num)) return { r: 79, g: 70, b: 229 };
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }

  function shiftHex(hex, amount) {
    const { r, g, b } = hexToRgb(hex);
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    const nr = clamp(r + amount);
    const ng = clamp(g + amount);
    const nb = clamp(b + amount);
    return '#' + [nr, ng, nb].map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  window.applyDesktopTheme = function (settings) {
    const s = settings || {};
    const primary = /^#[0-9a-fA-F]{3,6}$/.test(String(s.mauChuDao || '').trim())
      ? String(s.mauChuDao).trim()
      : '#4f46e5';
    const secondary = shiftHex(primary, -26);
    const rgb = hexToRgb(primary);
    const isDark = s.cheDoToi === true || String(s.cheDoToi).toLowerCase() === 'true';

    document.documentElement.classList.toggle('dark-mode', isDark);

    let styleEl = document.getElementById('desktop-whitelabel-theme');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'desktop-whitelabel-theme';
      (document.head || document.documentElement).appendChild(styleEl);
    }

    styleEl.textContent = `
      :root {
        --primary-color: ${primary};
        --primary-dark: ${secondary};
        --primary-rgb: ${rgb.r}, ${rgb.g}, ${rgb.b};
        --primary-gradient: linear-gradient(135deg, ${primary} 0%, ${secondary} 100%);
        --bs-primary: ${primary};
        --bs-primary-rgb: ${rgb.r}, ${rgb.g}, ${rgb.b};
      }
      .kh-btn-primary, .sc-btn-primary, .sp-btn-primary, .db-btn-primary,
      .bl-btn-primary, .bh-btn-primary, .ic-btn-primary,
      .btn-primary, .btn-add, .btn-luu,
      .db-pill-btn.active, .sc-pill-tab.active, .bh-pill-tab.active {
        background: var(--primary-gradient) !important;
        border-color: transparent !important;
        color: #ffffff !important;
      }
      .btn-outline-primary {
        color: ${primary} !important;
        border-color: ${primary} !important;
      }
      .btn-outline-primary:hover {
        background-color: ${primary} !important;
        color: #ffffff !important;
      }
      .text-primary { color: ${primary} !important; }
      .border-primary { border-color: ${primary} !important; }
      .bg-primary { background-color: ${primary} !important; }

      /* DARK MODE CHO TOÀN BỘ 15 TRANG CON */
      html.dark-mode, html.dark-mode body,
      html.dark-mode .kh-page, html.dark-mode .sc-page, html.dark-mode .sp-page,
      html.dark-mode .db-page, html.dark-mode .bl-page, html.dark-mode .bh-page,
      html.dark-mode .ic-page, html.dark-mode .nv-wrapper, html.dark-mode .ncc-wrapper,
      html.dark-mode .cd-wrapper, html.dark-mode .sg-wrapper, html.dark-mode .wrapper {
        background-color: #0f172a !important;
        color: #e2e8f0 !important;
      }
      html.dark-mode .card, html.dark-mode .main-card, html.dark-mode .cd-card,
      html.dark-mode .bl-card, html.dark-mode .ncc-card, html.dark-mode .stat-card,
      html.dark-mode .card-stat, html.dark-mode .kh-stat-card, html.dark-mode .sc-stat-card,
      html.dark-mode .sp-stat-card, html.dark-mode .db-stat-card, html.dark-mode .bh-stat-card,
      html.dark-mode .ic-stat-card, html.dark-mode .kh-toolbar, html.dark-mode .sc-toolbar,
      html.dark-mode .sp-toolbar, html.dark-mode .ic-toolbar, html.dark-mode .db-filter-bar,
      html.dark-mode .db-panel, html.dark-mode .db-alert-tile, html.dark-mode .bh-box,
      html.dark-mode .table-wrapper, html.dark-mode .table-container,
      html.dark-mode .kh-table-card, html.dark-mode .sc-table-card, html.dark-mode .sp-table-card,
      html.dark-mode .bh-table-card, html.dark-mode .ic-table-card, html.dark-mode .sp-tree-wrap,
      html.dark-mode .modal-content, html.dark-mode .search-container, html.dark-mode .result-card,
      html.dark-mode .bg-white {
        background-color: #1e293b !important;
        border-color: #334155 !important;
        color: #e2e8f0 !important;
      }
      html.dark-mode .cd-card-header, html.dark-mode .card-header, html.dark-mode .modal-header,
      html.dark-mode .modal-footer, html.dark-mode .bl-bill-panel, html.dark-mode .bg-light,
      html.dark-mode .img-preview-box {
        background-color: #162032 !important;
        border-color: #334155 !important;
        color: #e2e8f0 !important;
      }
      html.dark-mode .table, html.dark-mode .table tbody, html.dark-mode .table tr,
      html.dark-mode .table td, html.dark-mode .kh-modal-table, html.dark-mode .sp-modal-table {
        background-color: #1e293b !important;
        color: #e2e8f0 !important;
        border-color: #334155 !important;
      }
      html.dark-mode .table thead th, html.dark-mode .kh-modal-table th, html.dark-mode .sp-modal-table th {
        background-color: #0f172a !important;
        color: #94a3b8 !important;
        border-color: #334155 !important;
      }
      html.dark-mode .table-hover > tbody > tr:hover > * {
        background-color: #273549 !important;
        color: #ffffff !important;
      }
      html.dark-mode .form-control, html.dark-mode .form-select, html.dark-mode .input-group-text,
      html.dark-mode .filter-select, html.dark-mode .form-control-custom, html.dark-mode textarea {
        background-color: #0f172a !important;
        color: #f8fafc !important;
        border-color: #334155 !important;
      }
      html.dark-mode .form-control::placeholder { color: #64748b !important; }
      html.dark-mode .text-dark, html.dark-mode .kh-header-title, html.dark-mode .sc-header-title,
      html.dark-mode .sp-header-title, html.dark-mode .db-header-title, html.dark-mode .bl-header-title,
      html.dark-mode .bh-header-title, html.dark-mode .ic-header-title, html.dark-mode h1,
      html.dark-mode h2, html.dark-mode h3, html.dark-mode h4, html.dark-mode h5, html.dark-mode h6,
      html.dark-mode .stat-value, html.dark-mode .form-label {
        color: #f1f5f9 !important;
      }
      html.dark-mode .text-muted, html.dark-mode .text-secondary, html.dark-mode .stat-title,
      html.dark-mode .kh-stat-label, html.dark-mode .sc-stat-label, html.dark-mode .sp-stat-label,
      html.dark-mode .db-stat-label, html.dark-mode .bh-stat-label, html.dark-mode .ic-stat-label {
        color: #94a3b8 !important;
      }
      html.dark-mode .btn-light {
        background-color: #334155 !important;
        color: #f1f5f9 !important;
        border-color: #475569 !important;
      }
      html.dark-mode .db-pill-btn:not(.active), html.dark-mode .sc-pill-tab:not(.active),
      html.dark-mode .bh-pill-tab:not(.active), html.dark-mode .kh-chip-filter:not(.active),
      html.dark-mode .sp-chip-filter:not(.active), html.dark-mode .ic-chip-filter:not(.active) {
        background-color: #1e293b !important;
        color: #cbd5e1 !important;
        border-color: #475569 !important;
      }
      html.dark-mode .btn-close { filter: invert(1) grayscale(100%) brightness(200%); }
      html.dark-mode #bl_khungGoiY, html.dark-mode #bl_khungGoiYKhach, html.dark-mode .suggest-box {
        background-color: #1e293b !important;
        color: #f1f5f9 !important;
        border-color: #475569 !important;
      }
      html.dark-mode .bl-goi-y-item:hover, html.dark-mode .suggest-item:hover {
        background-color: #334155 !important;
      }
    `;
  };

  // Thông báo ngược lên shell cha khi lưu Cài đặt (đổi tên, logo, màu, dark mode, menu, API Cloud)
  window.notifySettingsUpdated = function (settings) {
    try {
      window.applyDesktopTheme(settings);
      if (window.parent && typeof window.parent.applyStoreSettingsFromChild === 'function') {
        window.parent.applyStoreSettingsFromChild(settings);
      }
    } catch (_e) {}
  };

  // Đồng bộ userLogin sang sessionStorage của trang con
  try {
    if (!sessionStorage.getItem('userLogin') && window.parent && window.parent !== window) {
      const parentUser = window.parent.sessionStorage && window.parent.sessionStorage.getItem('userLogin');
      if (parentUser) sessionStorage.setItem('userLogin', parentUser);
    }
  } catch (_e) {}

  // Đồng bộ các hàm/biến & theme từ shell cha sang trang con
  try {
    if (window.parent && window.parent !== window) {
      if (typeof window.parent.chuyenTrang === 'function') {
        window.chuyenTrang = function (pageName, el) {
          window.parent.chuyenTrang(pageName, el);
        };
      }
      if (typeof window.parent.quetThongBaoThieuAnhSC === 'function') {
        window.quetThongBaoThieuAnhSC = function () {
          window.parent.quetThongBaoThieuAnhSC();
        };
      }
      if (typeof window.parent.getDesktopGasUrl === 'function') {
        Object.defineProperty(window, 'scriptUrl', {
          get() {
            return window.parent.getDesktopGasUrl() || '';
          },
          configurable: true
        });
        window.getLinkTraCuuDesktop = function () {
          const base = window.parent.getDesktopGasUrl() || '';
          return base ? (base + '?page=TraCuu') : '';
        };
      }
      if (typeof window.parent.getDesktopStoreSettings === 'function') {
        const curSettings = window.parent.getDesktopStoreSettings();
        if (curSettings) {
          window.applyDesktopTheme(curSettings);
          document.addEventListener('DOMContentLoaded', () => {
            const latest = window.parent.getDesktopStoreSettings();
            if (latest) window.applyDesktopTheme(latest);
          });
        }
      }
    }
  } catch (_e) {}

  // Chặn các link <a target="_blank"> mở cửa sổ Electron lạ -> chuyển sang trình duyệt Windows
  document.addEventListener('click', function (e) {
    const a = e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('tel:') || href.startsWith('mailto:')) {
      const api = getDesktopApi();
      if (api) {
        e.preventDefault();
        api.openExternal(href);
      }
    }
  });
})();
