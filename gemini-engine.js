/**
 * Unified Gemini Hardware Repair AI & File Search RAG Engine (v3.0.0)
 * Dùng chung cho cả Electron Main Process (Node.js) và Mobile PWA (Browser).
 * Tuân thủ chuẩn Gemini Interactions API (v1beta, Api-Revision: 2026-05-20)
 * + Managed File Search Stores (gemini-embedding-2) + Google Search Grounding.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.GeminiHardwareEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
  const UPLOAD_BASE = 'https://generativelanguage.googleapis.com/upload/v1beta';
  const API_REVISION = '2026-05-20';
  const DEFAULT_MODEL = 'gemini-helium';

  const PROVIDER_ENDPOINTS = {
    groq: 'https://api.groq.com/openai/v1/chat/completions',
    openrouter: 'https://openrouter.ai/api/v1/chat/completions',
    deepseek: 'https://api.deepseek.com/chat/completions'
  };

  const PROVIDER_DEFAULTS = {
    gemini: 'gemini-helium',
    groq: 'llama-3.3-70b-versatile',
    openrouter: 'openrouter/free',
    deepseek: 'deepseek-chat'
  };

  const PROVIDER_LABELS = {
    gemini: 'Google Gemini',
    groq: 'Groq',
    openrouter: 'OpenRouter',
    deepseek: 'DeepSeek'
  };

  function parseProvidersConfig(raw) {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(String(raw)); } catch (_e) { return {}; }
  }

  function supportsVisionModel(provider, model) {
    const m = String(model || '').toLowerCase();
    if (provider === 'gemini') return true;
    if (provider === 'groq') return /llama-4|vision|scout|maverick/.test(m);
    if (provider === 'openrouter') return /openrouter\/free|gemma-3|gpt-4o|claude|gemini|vision|llama-4|qwen.*vl|-vl/.test(m);
    return false;
  }

  async function callOpenAICompatible({ provider, apiKey, model, systemInstruction, messages, attachments, timeoutMs = 110000 }) {
    const endpoint = PROVIDER_ENDPOINTS[provider];
    if (!endpoint) throw new Error('Không hỗ trợ nhà cung cấp AI: ' + provider);
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) throw new Error(`Chưa nhập API Key cho ${PROVIDER_LABELS[provider] || provider} trong Cài Đặt!`);

    const useModel = String(model || PROVIDER_DEFAULTS[provider] || '').trim();
    const canVision = supportsVisionModel(provider, useModel);
    const finalMessages = [];
    if (systemInstruction) {
      finalMessages.push({ role: 'system', content: systemInstruction });
    }

    const hist = Array.isArray(messages) ? messages : [];
    for (let i = 0; i < hist.length; i++) {
      const m = hist[i];
      if (!m || !m.content) continue;
      const isLastUser = (i === hist.length - 1) && m.role === 'user';
      if (isLastUser && canVision && Array.isArray(attachments) && attachments.some(a => a && a.type === 'image' && a.data)) {
        const parts = [{ type: 'text', text: String(m.content) }];
        for (const att of attachments) {
          if (att && att.type === 'image' && att.data) {
            const url = String(att.data).startsWith('data:')
              ? att.data
              : `data:${att.mimeType || 'image/jpeg'};base64,${stripDataUrlPrefix(att.data)}`;
            parts.push({ type: 'image_url', image_url: { url } });
          }
        }
        finalMessages.push({ role: 'user', content: parts });
      } else {
        finalMessages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) });
      }
    }

    const headers = {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + cleanKey
    };
    if (provider === 'openrouter') {
      headers['HTTP-Referer'] = 'https://hinst319.github.io/quanlymaytinh-mobile/';
      headers['X-Title'] = 'Tro Ly AI Sua Chua Phan Cung';
    }

    const body = {
      model: useModel,
      messages: finalMessages,
      temperature: 0.35
    };

    const json = await apiFetchJson(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    }, timeoutMs);

    const choice = (json && Array.isArray(json.choices) && json.choices[0]) || null;
    const msgObj = (choice && choice.message) || {};
    let content = '';
    if (typeof msgObj.content === 'string') content = msgObj.content;
    else if (Array.isArray(msgObj.content)) {
      content = msgObj.content.map(c => (c && c.text) || '').join('\n');
    }
    const reasoning = msgObj.reasoning_content || msgObj.reasoning || '';
    if (reasoning && !content) content = reasoning;

    const u = (json && json.usage) || {};
    return {
      text: String(content || '').trim(),
      model: (json && json.model) || useModel,
      usage: {
        inputTokens: Number(u.prompt_tokens) || 0,
        outputTokens: Number(u.completion_tokens) || 0,
        totalTokens: Number(u.total_tokens) || ((Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0))
      }
    };
  }

  async function discoverGroqChatModels(apiKey) {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) return [];
    const json = await apiFetchJson('https://api.groq.com/openai/v1/models', {
      method: 'GET',
      headers: { 'Authorization': 'Bearer ' + cleanKey }
    }, 20000);
    const rows = (json && Array.isArray(json.data)) ? json.data : [];
    const chatModels = rows
      .filter(m => m && m.id && m.active !== false && !/whisper|tts|playai|guard|safeguard|embed|prompt-guard|orpheus/i.test(m.id))
      .map(m => m.id);
    const rank = (id) => {
      const s = id.toLowerCase();
      if (s.includes('gpt-oss-120b')) return 1;
      if (s.includes('llama-4-maverick')) return 2;
      if (s.includes('llama-4-scout')) return 3;
      if (s.includes('qwen3-32b') || s.includes('qwen')) return 4;
      if (s.includes('kimi')) return 5;
      if (s.includes('llama-3.3-70b')) return 6;
      if (s.includes('gpt-oss-20b')) return 7;
      if (s.includes('llama-3.1-8b')) return 8;
      return 20;
    };
    return chatModels.sort((a, b) => rank(a) - rank(b));
  }

  // 1. Test kết nối cho bất kỳ AI Provider nào (Gemini / Groq / OpenRouter / DeepSeek)
  async function testProvider(provider, apiKey, model) {
    const prov = String(provider || 'gemini').toLowerCase().trim();
    if (prov === 'gemini') {
      const useModel = (model && String(model).trim()) || DEFAULT_MODEL;
      const res = await callInteraction(apiKey, {
        model: useModel,
        input: 'Trả lời ngắn gọn 1 câu bằng tiếng Việt: Đã kết nối Google Gemini thành công!',
        store: false
      }, 30000);
      return { ok: true, provider: 'gemini', model: useModel, reply: res.text || 'Kết nối thành công!' };
    }
    const reqModel = (model && String(model).trim()) || PROVIDER_DEFAULTS[prov];
    try {
      const res = await callOpenAICompatible({
        provider: prov,
        apiKey,
        model: reqModel,
        systemInstruction: 'Trả lời ngắn gọn 1 câu bằng tiếng Việt.',
        messages: [{ role: 'user', content: `Xác nhận đã kết nối ${PROVIDER_LABELS[prov] || prov} thành công!` }],
        timeoutMs: 30000
      });
      return { ok: true, provider: prov, model: res.model, reply: res.text || 'Kết nối thành công!' };
    } catch (err) {
      // Nếu model Groq không được cấp quyền / đã ngừng -> tự truy vấn danh sách model sống trên chính API Key Groq đó!
      if (prov === 'groq' && /does not exist|do not have access|decommissioned|model_not_found|404/i.test(String(err && err.message))) {
        const liveGroq = await discoverGroqChatModels(apiKey);
        const alt = liveGroq.find(id => id !== reqModel);
        if (alt) {
          const resG = await callOpenAICompatible({
            provider: 'groq',
            apiKey,
            model: alt,
            systemInstruction: 'Trả lời ngắn gọn 1 câu bằng tiếng Việt.',
            messages: [{ role: 'user', content: `Xác nhận đã kết nối Groq (${alt}) thành công!` }],
            timeoutMs: 30000
          });
          return {
            ok: true,
            provider: 'groq',
            model: alt,
            suggestedModel: alt,
            reply: `(Đã tự chọn model đang bật trên tài khoản Groq của bạn: ${alt}!) ${resG.text || 'Kết nối thành công!'}`
          };
        }
      }
      // Nếu model OpenRouter cũ không còn miễn phí -> tự thử ngay router chính thức openrouter/free
      if (prov === 'openrouter' && reqModel !== 'openrouter/free' && /unavailable for free|no endpoints|not a valid model|404|402/i.test(String(err && err.message))) {
        const res2 = await callOpenAICompatible({
          provider: 'openrouter',
          apiKey,
          model: 'openrouter/free',
          systemInstruction: 'Trả lời ngắn gọn 1 câu bằng tiếng Việt.',
          messages: [{ role: 'user', content: 'Xác nhận đã kết nối OpenRouter (openrouter/free) thành công!' }],
          timeoutMs: 30000
        });
        return {
          ok: true,
          provider: 'openrouter',
          model: 'openrouter/free',
          suggestedModel: 'openrouter/free',
          reply: `(Model cũ không còn miễn phí — đã tự chuyển sang openrouter/free!) ${res2.text || 'Kết nối thành công!'}`
        };
      }
      throw err;
    }
  }

  async function testApiKey(apiKey, model) {
    return testProvider('gemini', apiKey, model);
  }

  function decodeBase64ToBytes(b64) {
    const clean = String(b64 || '').replace(/^data:[^;]+;base64,/, '').trim();
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    const bin = atob(clean);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  function encodeUtf8ToBytes(str) {
    return new TextEncoder().encode(String(str || ''));
  }

  function stripDataUrlPrefix(b64) {
    return String(b64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  }

  async function apiFetchJson(url, options, timeoutMs = 90000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
      const text = await resp.text();
      let json = null;
      try { json = text ? JSON.parse(text) : {}; } catch (_e) { json = { raw: text }; }
      if (!resp.ok) {
        const msg = (json && json.error && (json.error.message || json.error.status)) || `HTTP ${resp.status}: ${text.slice(0, 200)}`;
        throw new Error(msg);
      }
      return json;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Quá thời gian phản hồi từ Gemini AI. Vui lòng thử lại!');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  function parseInteractionResponse(interaction) {
    const texts = [];
    const fileCitations = [];
    const webCitations = [];
    const seenFile = new Set();
    const seenUrl = new Set();

    const steps = Array.isArray(interaction && interaction.steps) ? interaction.steps : [];
    for (const step of steps) {
      if (step.type !== 'model_output') continue;
      const contents = Array.isArray(step.content) ? step.content : [];
      for (const block of contents) {
        if (block.type === 'text' && block.text) {
          texts.push(block.text);
        }
        const anns = Array.isArray(block.annotations) ? block.annotations : [];
        for (const ann of anns) {
          if (ann.type === 'file_citation') {
            const key = `${ann.file_name || ''}|${ann.source || ''}`;
            if (!seenFile.has(key)) {
              seenFile.add(key);
              fileCitations.push({
                fileName: ann.file_name || ann.title || 'Tài liệu nội bộ',
                source: ann.source || ''
              });
            }
          } else if (ann.type === 'url_citation' && ann.url) {
            if (!seenUrl.has(ann.url)) {
              seenUrl.add(ann.url);
              webCitations.push({
                title: ann.title || ann.url,
                url: ann.url
              });
            }
          }
        }
      }
    }

    // Fallback nếu API trả output_text hoặc outputs
    if (!texts.length && interaction && interaction.output_text) {
      texts.push(interaction.output_text);
    }

    return {
      id: (interaction && interaction.id) || '',
      text: texts.join('\n').trim(),
      fileCitations,
      webCitations,
      usage: (interaction && interaction.usage) || null
    };
  }

  async function callInteraction(apiKey, body, timeoutMs = 100000) {
    if (!apiKey || !String(apiKey).trim()) {
      throw new Error('Chưa nhập Gemini API Key trong Cài Đặt Hệ Thống!');
    }
    const json = await apiFetchJson(`${API_BASE}/interactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': String(apiKey).trim(),
        'Api-Revision': API_REVISION
      },
      body: JSON.stringify(body)
    }, timeoutMs);
    return parseInteractionResponse(json);
  }

  // (testApiKey đã được gộp vào testProvider ở đầu file)

  function buildMultipartRelated(metadataObj, fileBytes, mimeType) {
    const boundary = 'qlmt_rag_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
    const metaJson = JSON.stringify(metadataObj || {});
    const part1 = encodeUtf8ToBytes(
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metaJson}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType || 'application/octet-stream'}\r\n\r\n`
    );
    const part3 = encodeUtf8ToBytes(`\r\n--${boundary}--\r\n`);
    const total = new Uint8Array(part1.byteLength + fileBytes.byteLength + part3.byteLength);
    total.set(part1, 0);
    total.set(fileBytes, part1.byteLength);
    total.set(part3, part1.byteLength + fileBytes.byteLength);
    return {
      contentType: `multipart/related; boundary=${boundary}`,
      body: total
    };
  }

  function normalizeRagMime(mimeType, fileName) {
    const m = String(mimeType || '').toLowerCase().trim();
    const ext = String(fileName || '').toLowerCase().split('.').pop();
    if (m === 'application/pdf' || ext === 'pdf') return 'application/pdf';
    if (m === 'text/csv' || ext === 'csv') return 'text/csv';
    if (m === 'text/plain' || m === 'text/markdown' || ext === 'txt' || ext === 'md') return 'text/plain';
    if (m === 'application/json' || ext === 'json') return 'application/json';
    if (m === 'text/html' || ext === 'html' || ext === 'htm') return 'text/html';
    if (m === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || ext === 'docx') {
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }
    return 'text/plain';
  }

  function sanitizeDisplayName(name) {
    const cleaned = String(name || 'tailieu').replace(/[\r\n\t"]/g, ' ').trim();
    return cleaned.slice(0, 90) || ('tailieu_' + Date.now());
  }

  // 2. Tạo hoặc xác nhận File Search Store (RAG Việt - Trung)
  async function ensureFileSearchStore(apiKey, existingStoreName, customDisplayName) {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) throw new Error('Chưa có Gemini API Key!');
    const existing = String(existingStoreName || '').trim();
    if (existing && existing.startsWith('fileSearchStores/')) {
      try {
        const info = await apiFetchJson(`${API_BASE}/${existing}`, {
          method: 'GET',
          headers: { 'x-goog-api-key': cleanKey }
        }, 20000);
        if (info && info.name) return { ok: true, storeName: info.name, created: false };
      } catch (_e) {
        // Nếu store cũ không còn tồn tại -> tạo store mới
      }
    }

    const displayName = sanitizeDisplayName(customDisplayName || 'ThuVien_SuaChua_PhanCung_AI');
    let created = null;
    try {
      created = await apiFetchJson(`${API_BASE}/fileSearchStores`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey
        },
        body: JSON.stringify({
          displayName,
          embeddingModel: 'models/gemini-embedding-2'
        })
      }, 30000);
    } catch (_firstErr) {
      // Fallback: dùng embedding model mặc định của File Search nếu tài khoản không chấp nhận tham số embeddingModel
      created = await apiFetchJson(`${API_BASE}/fileSearchStores`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey
        },
        body: JSON.stringify({ displayName })
      }, 30000);
    }
    if (!created || !created.name) throw new Error('Không tạo được Gemini File Search Store!');
    return { ok: true, storeName: created.name, created: true };
  }

  async function pollOperationDone(apiKey, op, maxWaitMs = 95000) {
    let cur = op;
    const startPoll = Date.now();
    while (cur && !cur.done && Date.now() - startPoll < maxWaitMs) {
      await new Promise(r => setTimeout(r, 2500));
      if (!cur.name) break;
      cur = await apiFetchJson(`${API_BASE}/${cur.name}`, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey }
      }, 25000);
    }
    if (cur && cur.error) {
      throw new Error(cur.error.message || JSON.stringify(cur.error));
    }
    return cur;
  }

  async function uploadDirectToStoreMultipart(cleanKey, activeStore, displayName, bytes, safeMime) {
    const mp = buildMultipartRelated({ displayName }, bytes, safeMime);
    const op = await apiFetchJson(`${UPLOAD_BASE}/${activeStore}:uploadToFileSearchStore?uploadType=multipart`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': cleanKey,
        'Content-Type': mp.contentType
      },
      body: mp.body
    }, 90000);
    return await pollOperationDone(cleanKey, op, 95000);
  }

  async function uploadTwoStepFilesThenImport(cleanKey, activeStore, displayName, bytes, safeMime) {
    // Bước A: Upload file bằng multipart/related lên Files API (không cần header Content-Length / x-goog-upload-url)
    const mp = buildMultipartRelated({ file: { displayName } }, bytes, safeMime);
    const upJson = await apiFetchJson(`${UPLOAD_BASE}/files?uploadType=multipart`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': cleanKey,
        'Content-Type': mp.contentType
      },
      body: mp.body
    }, 90000);

    const fileObj = (upJson && upJson.file) || upJson;
    if (!fileObj || !fileObj.name) {
      throw new Error('Gemini Files API không trả về mã file.');
    }

    // Bước B: Chờ file chuyển sang trạng thái ACTIVE trước khi import (tránh lỗi 500 Internal error!)
    let state = String(fileObj.state || 'ACTIVE').toUpperCase();
    const waitStart = Date.now();
    while (state === 'PROCESSING' && Date.now() - waitStart < 45000) {
      await new Promise(r => setTimeout(r, 2000));
      const check = await apiFetchJson(`${API_BASE}/${fileObj.name}`, {
        method: 'GET',
        headers: { 'x-goog-api-key': cleanKey }
      }, 20000);
      state = String((check && check.state) || 'ACTIVE').toUpperCase();
      if (state === 'FAILED') throw new Error('Gemini không xử lý được định dạng file này (FAILED).');
    }

    // Bước C: Import sạch vào File Search Store
    const op = await apiFetchJson(`${API_BASE}/${activeStore}:importFile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey
      },
      body: JSON.stringify({ fileName: fileObj.name })
    }, 45000);

    return await pollOperationDone(cleanKey, op, 95000);
  }

  // 3. Upload & Import tài liệu (PDF, TXT, CSV, DOCX, Markdown) vào File Search Store
  async function uploadDocumentToStore(apiKey, storeName, payload) {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) throw new Error('Chưa có Gemini API Key!');
    if (cleanKey.startsWith('AQ.')) {
      throw new Error('API Key dạng "AQ..." hiện bị lỗi 500 với tính năng Kho tài liệu File Search của Google. Hãy tạo API Key chuẩn bắt đầu bằng "AIza..." tại aistudio.google.com/apikey!');
    }

    const storeRes = await ensureFileSearchStore(cleanKey, storeName);
    const activeStore = storeRes.storeName;

    const rawFileName = String((payload && payload.fileName) || ('tailieu_' + Date.now() + '.txt'));
    const displayName = sanitizeDisplayName(rawFileName);
    const safeMime = normalizeRagMime(payload && payload.mimeType, rawFileName);

    let bytes;
    if (payload && typeof payload.textContent === 'string') {
      if (!payload.textContent.trim()) throw new Error('Nội dung tài liệu trống (không trích xuất được chữ)!');
      bytes = encodeUtf8ToBytes(payload.textContent);
    } else if (payload && payload.base64Data) {
      bytes = decodeBase64ToBytes(payload.base64Data);
    } else {
      throw new Error('Nội dung tài liệu trống!');
    }
    if (!bytes || !bytes.byteLength) throw new Error('File rỗng (0 byte)!');

    let finalOp = null;
    let lastErr = null;

    // Thử cách 1 (Chuẩn & nhanh nhất, hoạt động mượt cả trên Mobile Browser & Desktop): uploadToFileSearchStore multipart
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        finalOp = await uploadDirectToStoreMultipart(cleanKey, activeStore, displayName, bytes, safeMime);
        lastErr = null;
        break;
      } catch (e1) {
        lastErr = e1;
        if (attempt === 1) await new Promise(r => setTimeout(r, 1500));
      }
    }

    // Nếu cách 1 lỗi -> tự động dự phòng cách 2: Files API -> chờ ACTIVE -> importFile
    if (!finalOp) {
      try {
        finalOp = await uploadTwoStepFilesThenImport(cleanKey, activeStore, displayName, bytes, safeMime);
        lastErr = null;
      } catch (e2) {
        const msg = (e2 && e2.message) || (lastErr && lastErr.message) || 'Internal error encountered.';
        if (/internal error/i.test(msg)) {
          throw new Error('Google File Search báo lỗi hệ thống (500 Internal error). Gợi ý: (1) Nếu là file PDF scan/ảnh nặng hoặc bị khóa mật khẩu, hãy thử chụp ảnh trang cần tra hoặc đổi sang TXT/DOCX; (2) Đảm bảo API Key bắt đầu bằng AIza...; (3) Thử lại sau vài giây.');
        }
        throw new Error('Lỗi nạp tài liệu vào Kho AI: ' + msg);
      }
    }

    const docName = (finalOp && finalOp.response && (finalOp.response.documentName || finalOp.response.name)) || (finalOp && finalOp.name) || '';
    return { ok: true, storeName: activeStore, documentName: docName, fileName: displayName };
  }

  // 4. Xóa tài liệu khỏi File Search Store
  async function deleteDocumentFromStore(apiKey, documentName) {
    const cleanKey = String(apiKey || '').trim();
    const doc = String(documentName || '').trim();
    if (!cleanKey || !doc || !doc.includes('/documents/')) return { ok: true };
    try {
      await apiFetchJson(`${API_BASE}/${doc}?force=true`, {
        method: 'DELETE',
        headers: { 'x-goog-api-key': cleanKey }
      }, 20000);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  // 5. OCR & trích xuất nội dung kỹ thuật từ Ảnh chụp sơ đồ/bảng tổng trở (Việt & Trung) để nạp RAG
  async function extractImageKnowledge(apiKey, { base64Data, mimeType, fileName, loaiMay, ngonNgu }) {
    const prompt = [
      `Bạn là kỹ sư sửa chữa phần cứng ${loaiMay || 'PC/Laptop/VGA'}.`,
      `Hãy đọc toàn bộ chữ (kể cả tiếng Trung / tiếng Anh / tiếng Việt), ký hiệu linh kiện, mã main, mã IC, sơ đồ câu dây, giá trị tổng trở (Ohm / Diode mode) và ghi chú kỹ thuật trong ảnh "${fileName || 'anh'}".`,
      `Xuất kết quả dạng Markdown sạch để lưu vào cơ sở dữ liệu tra cứu (RAG):`,
      `- Giữ nguyên mã linh kiện/tên net gốc (VD: PP3V3, EN, PEX_VDD, U101, PL301...)`,
      `- Nếu ảnh có chữ tiếng Trung (như 阻值, 短路, 供电, 显存, 桥, 网卡, 触发, 上电时序...), dịch chuẩn thuật ngữ thợ sửa phần cứng Việt Nam kèm nguyên văn tiếng Trung trong ngoặc để tìm kiếm chính xác.`
    ].join('\n');

    const res = await callInteraction(apiKey, {
      model: DEFAULT_MODEL,
      input: [
        { type: 'image', mime_type: mimeType || 'image/jpeg', data: stripDataUrlPrefix(base64Data) },
        { type: 'text', text: prompt }
      ],
      store: false
    }, 90000);

    return { ok: true, markdown: res.text || '' };
  }

  // 6. Chẩn đoán 4 tầng tri thức (Sổ tay Pan bệnh -> Thư viện Việt-Trung RAG -> AI đa phương thức -> Google Search)
  function buildHardwareSystemInstruction(category) {
    const base = [
      'Bạn là Chuyên gia Chẩn đoán & Sửa chữa Phần cứng cấp độ mạch (Board-level) chuyên nghiệp cho PC, Laptop và VGA tại Việt Nam.',
      'Trả lời bằng tiếng Việt thực chiến, rõ ràng, dùng đúng thuật ngữ thợ phần cứng Việt Nam (chạm/chập, rò tụ, tổng trở, thang Diode, mở nguồn, đường lệnh EN/PG, FET trên/dưới, PWM, BIOS, EC/SIO...).',
      'KHI TRẢ LỜI, BẮT BUỘC ưu tiên theo 4 tầng tri thức:',
      '  Tầng 1: Sổ tay Pan bệnh & Bảng Tổng trở cá nhân của tiệm (nếu được cung cấp trong ngữ cảnh → đối chiếu trực tiếp, nêu rõ mã PAN).',
      '  Tầng 2: Thư viện Tài liệu Kỹ thuật Việt – Trung (nếu có trích xuất từ File Search → ưu tiên trích dẫn tên tài liệu & dịch chuẩn thuật ngữ Trung→Việt).',
      '  Tầng 3: Kiến thức chuyên môn mạch phần cứng + phân tích ảnh chụp / PDF schematic / log MATS-MODS / dòng ăn.',
      '  Tầng 4: Kết quả tìm kiếm Internet (khi được bật → ghi rõ nguồn tham khảo).',
      'Luôn cảnh báo an toàn trước khi cấp nguồn / câu tắt / khò hàn (tránh làm chết GPU/CPU/PCH).',
      'Cấu trúc câu trả lời gọn gàng bằng Markdown với các mục rõ ràng: (1) Đánh giá sơ bộ & Tầng tri thức khớp, (2) Thứ tự đo kiểm (Power Sequence) & Điểm đo cụ thể, (3) Khoanh vùng linh kiện nghi chạm/chập/lỗi, (4) Bước kiểm tra tiếp theo.'
    ];

    if (category === 'VGA') {
      base.push('Trọng tâm mảng VGA: các đường nguồn 12V PCIe/8pin, 5V, 1.8V, PEX_VDD, Vcore (NVVDD/VDDCR_GFX), VRAM (FBVDDQ/MVDD), trình tự mở nguồn EN/PGOOD, đọc và phân tích log MATS/MODS (chỉ rõ kênh/vị trí chip VRAM lỗi A0/A1/B0/B1/C0/C1/D0/D1, phân biệt lỗi chip RAM vs đứt chân GPU vs nguồn FBVDDQ).');
    } else if (category === 'Laptop') {
      base.push('Trọng tâm mảng Laptop: đường 19V (VIN/B+), mạch sạc (BQ24780/ISL88739...), khối 3V/5V ALW (LDO & Buck), tín hiệu kích nguồn EC/SIO (LID_SW#, NBSWON#, RSMRST#, DNBSWON#, SLP_S3/S4), nạp BIOS/EC, nguồn RAM, khối thứ cấp, Vcore CPU & GFX.');
    } else if (category === 'Mainboard PC') {
      base.push('Trọng tâm mảng Mainboard PC: nguồn ATX (12V, 5V, 3.3V, 5VSB, PS_ON, PWROK), mạch kích nguồn & SIO (IT8686/NCT6798...), nguồn PCH/RAM/VRM CPU (DrMOS, PWM, pha nguồn), giải mã mã lỗi POST / Debug LED (CPU/DRAM/VGA/BOOT).');
    } else if (category === 'SMD') {
      base.push('Trọng tâm tra cứu linh kiện SMD Marking & IC: giải mã chính xác mã ký hiệu trên lưng IC theo kiểu vỏ, nêu chức năng, điện áp/dòng, chân pinout quan trọng (VIN, EN, FB, LX/SW, GND, PG), và liệt kê các mã IC thay thế tương đương phổ biến dễ tìm ngoài thị trường.');
    }
    return base.join('\n');
  }

  async function diagnose4Tier(params) {
    const p = params || {};
    const providersCfg = parseProvidersConfig(p.providersConfig);
    const geminiKey = String(p.geminiApiKey || p.apiKey || providersCfg.geminiApiKey || '').trim();
    const primaryProvider = String(p.provider || providersCfg.activeProvider || 'gemini').toLowerCase().trim();
    const autoFailover = p.autoFailover !== false && providersCfg.autoFailover !== false;

    const category = String(p.category || 'Laptop');
    const fileStoreName = String(p.fileStoreName || '').trim();
    const enableWebSearch = Boolean(p.enableWebSearch);
    const prevId = String(p.previousInteractionId || '').trim();
    const panBenhContext = String(p.panBenhContext || '').trim();
    const khoICContext = String(p.khoICContext || '').trim();
    const attachments = Array.isArray(p.attachments) ? p.attachments : [];
    const chatHistory = Array.isArray(p.chatHistory) ? p.chatHistory : [];

    // Xây dựng danh sách key & model cho 4 hãng AI
    const keyMap = {
      gemini: geminiKey,
      groq: String(p.groqApiKey || providersCfg.groqApiKey || '').trim(),
      openrouter: String(p.openrouterApiKey || providersCfg.openrouterApiKey || '').trim(),
      deepseek: String(p.deepseekApiKey || providersCfg.deepseekApiKey || '').trim()
    };
    const modelMap = {
      gemini: String((primaryProvider === 'gemini' && p.model) || providersCfg.geminiModel || p.geminiModel || DEFAULT_MODEL).trim(),
      groq: String((primaryProvider === 'groq' && p.model) || providersCfg.groqModel || PROVIDER_DEFAULTS.groq).trim(),
      openrouter: String((primaryProvider === 'openrouter' && p.model) || providersCfg.openrouterModel || PROVIDER_DEFAULTS.openrouter).trim(),
      deepseek: String((primaryProvider === 'deepseek' && p.model) || providersCfg.deepseekModel || PROVIDER_DEFAULTS.deepseek).trim()
    };

    let ragSummary = '';
    let fileCitations = [];

    // CHẶNG A: Truy vấn Tầng 2 (Thư viện Tài liệu Việt - Trung qua Gemini File Search Store)
    // Dùng chung cho TẤT CẢ các hãng AI (Gemini, Groq, OpenRouter, DeepSeek)!
    if (geminiKey && fileStoreName && fileStoreName.startsWith('fileSearchStores/') && p.useRag !== false) {
      try {
        const ragQuery = [
          `Hãy tìm kiếm trong kho tài liệu kỹ thuật (bao gồm cả tài liệu tiếng Trung và tiếng Việt) mọi thông tin liên quan đến ca sửa sau:`,
          `Mảng: ${category}`,
          p.promptText || '',
          `Yêu cầu: Trích xuất chính xác sơ đồ nguồn, giá trị tổng trở, mã IC/SMD, pan bệnh liên quan; dịch thuật ngữ tiếng Trung sang tiếng Việt chuẩn thợ phần cứng và nêu rõ tên tài liệu. Nếu trong kho tài liệu KHÔNG có thông tin liên quan, trả lời duy nhất: "KHONG_CO_TAI_LIEU_KHOP".`
        ].join('\n');

        const ragRes = await callInteraction(geminiKey, {
          model: DEFAULT_MODEL,
          input: ragQuery,
          tools: [{
            type: 'file_search',
            file_search_store_names: [fileStoreName]
          }],
          store: false
        }, 65000);

        if (ragRes.text && !ragRes.text.includes('KHONG_CO_TAI_LIEU_KHOP')) {
          ragSummary = ragRes.text;
          fileCitations = ragRes.fileCitations || [];
        }
      } catch (_ragErr) {
        ragSummary = '';
      }
    }

    // CHẶNG B: Tổng hợp 4 tầng tri thức
    const contextSections = [];
    if (panBenhContext) {
      contextSections.push('=== [TẦNG 1: SỔ TAY PAN BỆNH & BẢNG TỔNG TRỞ CÁ NHÂN CỦA TIỆM] ===\n' + panBenhContext);
    }
    if (ragSummary) {
      const citeTxt = fileCitations.length
        ? ('\nNguồn file trích dẫn: ' + fileCitations.map(c => c.fileName).join(', '))
        : '';
      contextSections.push('=== [TẦNG 2: THƯ VIỆN TÀI LIỆU KỸ THUẬT VIỆT – TRUNG ĐÃ TRA CỨU] ===\n' + ragSummary + citeTxt);
    }
    if (khoICContext) {
      contextSections.push('=== [TỒN KHO IC / LINH KIỆN HIỆN CÓ TẠI TIỆM] ===\n' + khoICContext);
    }

    const fullUserPrompt = (contextSections.length ? (contextSections.join('\n\n') + '\n\n=== [YÊU CẦU CHẨN ĐOÁN HIỆN TẠI] ===\n') : '') + (p.promptText || '');
    const sysInstruction = buildHardwareSystemInstruction(category);

    // Xác định thứ tự các Provider sẽ thử (ưu tiên provider được chọn -> tự động dự phòng sang các hãng còn lại có Key)
    const providerOrder = [primaryProvider];
    if (autoFailover) {
      ['gemini', 'groq', 'openrouter', 'deepseek'].forEach(pr => {
        if (!providerOrder.includes(pr) && keyMap[pr]) providerOrder.push(pr);
      });
    }

    // Nếu người dùng đính kèm PDF mà chọn non-Gemini -> cảnh báo nhẹ hoặc tự ưu tiên Gemini nếu có key
    const hasPdf = attachments.some(a => a && (a.type === 'document' || String(a.mimeType || '').includes('pdf')));
    if (hasPdf && primaryProvider !== 'gemini' && keyMap.gemini) {
      providerOrder.unshift('gemini');
    }

    let finalText = '';
    let finalInteractionId = '';
    let usedProvider = primaryProvider;
    let usedModel = modelMap[primaryProvider] || '';
    let webCitations = [];
    let usageNorm = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
    let lastErr = null;

    for (const prov of providerOrder) {
      const provKey = keyMap[prov];
      if (!provKey) {
        if (prov === primaryProvider && providerOrder.length === 1) {
          throw new Error(`Chưa nhập API Key cho ${PROVIDER_LABELS[prov] || prov} trong Cài Đặt Hệ Thống!`);
        }
        continue;
      }

      if (prov === 'gemini') {
        const inputParts = [];
        for (const att of attachments) {
          if (!att || !att.data) continue;
          if (att.type === 'document' || String(att.mimeType || '').includes('pdf')) {
            inputParts.push({ type: 'document', mime_type: att.mimeType || 'application/pdf', data: stripDataUrlPrefix(att.data) });
          } else {
            inputParts.push({ type: 'image', mime_type: att.mimeType || 'image/jpeg', data: stripDataUrlPrefix(att.data) });
          }
        }
        inputParts.push({ type: 'text', text: fullUserPrompt });

        const reqBody = {
          model: modelMap.gemini,
          system_instruction: sysInstruction,
          input: inputParts,
          store: true
        };
        if (prevId && prov === primaryProvider) reqBody.previous_interaction_id = prevId;
        if (enableWebSearch) reqBody.tools = [{ type: 'google_search' }];

        const gemOrder = [modelMap.gemini, DEFAULT_MODEL, 'gemini-3.5-flash-lite'].filter((v, i, a) => v && a.indexOf(v) === i);
        let gemOk = false;
        for (const gm of gemOrder) {
          try {
            const bodyTry = Object.assign({}, reqBody, { model: gm });
            if (gm !== modelMap.gemini && bodyTry.previous_interaction_id) delete bodyTry.previous_interaction_id;
            const res = await callInteraction(provKey, bodyTry, 120000);
            finalText = res.text;
            finalInteractionId = res.id || '';
            usedProvider = 'gemini';
            usedModel = gm;
            webCitations = res.webCitations || [];
            const u = res.usage || {};
            usageNorm = {
              inputTokens: Number(u.total_input_tokens || u.input_tokens || u.prompt_tokens) || 0,
              outputTokens: Number(u.total_output_tokens || u.output_tokens || u.completion_tokens) || 0,
              totalTokens: Number(u.total_tokens) || 0
            };
            if (!usageNorm.totalTokens) usageNorm.totalTokens = usageNorm.inputTokens + usageNorm.outputTokens;
            gemOk = true;
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            const msg = String((err && err.message) || err || '');
            if (!/rate limit|limit:\s*0|quota|free tier|resource_exhausted|429|503/i.test(msg)) {
              if (!autoFailover) throw err;
              break;
            }
          }
        }
        if (gemOk) break;
      } else {
        // Groq / OpenRouter / DeepSeek (OpenAI-compatible)
        try {
          const histMsgs = chatHistory.slice(-10).map(h => ({ role: h.role, content: h.content }));
          let promptForOAI = fullUserPrompt;
          if (attachments.length && !supportsVisionModel(prov, modelMap[prov])) {
            promptForOAI += '\n\n(Lưu ý: Kỹ thuật viên có đính kèm ảnh/PDF nhưng model hiện tại chỉ đọc văn bản — hãy hướng dẫn đo theo mô tả và nhắc chuyển sang Gemini hoặc Groq Llama-4-Scout để đọc trực tiếp ảnh mạch.)';
          }
          histMsgs.push({ role: 'user', content: promptForOAI });

          let res;
          try {
            res = await callOpenAICompatible({
              provider: prov,
              apiKey: provKey,
              model: modelMap[prov],
              systemInstruction: sysInstruction,
              messages: histMsgs,
              attachments,
              timeoutMs: 110000
            });
          } catch (orErr) {
            const errStr = String(orErr && orErr.message);
            if (prov === 'openrouter' && modelMap[prov] !== 'openrouter/free' && /unavailable for free|no endpoints|not a valid model|404|402|429/i.test(errStr)) {
              res = await callOpenAICompatible({
                provider: 'openrouter',
                apiKey: provKey,
                model: 'openrouter/free',
                systemInstruction: sysInstruction,
                messages: histMsgs,
                attachments,
                timeoutMs: 110000
              });
            } else if (prov === 'groq' && /does not exist|do not have access|decommissioned|model_not_found|404/i.test(errStr)) {
              const liveGroq = await discoverGroqChatModels(provKey);
              const alt = liveGroq.find(id => id !== modelMap[prov]);
              if (!alt) throw orErr;
              res = await callOpenAICompatible({
                provider: 'groq',
                apiKey: provKey,
                model: alt,
                systemInstruction: sysInstruction,
                messages: histMsgs,
                attachments,
                timeoutMs: 110000
              });
            } else {
              throw orErr;
            }
          }
          finalText = res.text;
          finalInteractionId = '';
          usedProvider = prov;
          usedModel = res.model || modelMap[prov];
          usageNorm = res.usage || usageNorm;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (!autoFailover) throw err;
        }
      }
    }

    if (!finalText && lastErr) {
      throw lastErr;
    }

    const fallbackFrom = (usedProvider !== primaryProvider || usedModel !== modelMap[primaryProvider])
      ? `${PROVIDER_LABELS[primaryProvider] || primaryProvider} (${modelMap[primaryProvider]})`
      : '';

    return {
      ok: true,
      text: finalText,
      interactionId: finalInteractionId,
      provider: usedProvider,
      providerLabel: PROVIDER_LABELS[usedProvider] || usedProvider,
      model: usedModel,
      fallbackFrom,
      usage: usageNorm,
      fileCitations,
      webCitations,
      usedTiers: {
        tier1: Boolean(panBenhContext),
        tier2: Boolean(ragSummary),
        tier3: true,
        tier4: usedProvider === 'gemini' && enableWebSearch
      }
    };
  }

  return {
    DEFAULT_MODEL,
    PROVIDER_DEFAULTS,
    PROVIDER_LABELS,
    testProvider,
    testApiKey,
    ensureFileSearchStore,
    uploadDocumentToStore,
    deleteDocumentFromStore,
    extractImageKnowledge,
    diagnose4Tier
  };
});
