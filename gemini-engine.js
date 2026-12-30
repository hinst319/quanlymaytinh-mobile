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

  // 1. Test kết nối Gemini API Key
  async function testApiKey(apiKey, model) {
    const useModel = (model && String(model).trim()) || DEFAULT_MODEL;
    const res = await callInteraction(apiKey, {
      model: useModel,
      input: 'Trả lời ngắn gọn 1 câu bằng tiếng Việt: Đã kết nối Trợ lý AI sửa chữa phần cứng thành công!',
      store: false
    }, 30000);
    return { ok: true, model: useModel, reply: res.text || 'Kết nối thành công!' };
  }

  // 2. Tạo hoặc xác nhận File Search Store (RAG Việt - Trung)
  async function ensureFileSearchStore(apiKey, existingStoreName) {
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

    const created = await apiFetchJson(`${API_BASE}/fileSearchStores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey
      },
      body: JSON.stringify({
        displayName: 'ThuVien_SuaChua_PhanCung_AI',
        embeddingModel: 'models/gemini-embedding-2'
      })
    }, 30000);
    if (!created || !created.name) throw new Error('Không tạo được Gemini File Search Store!');
    return { ok: true, storeName: created.name, created: true };
  }

  // 3. Upload & Import tài liệu (PDF, TXT, CSV, DOCX, Markdown) vào File Search Store
  async function uploadDocumentToStore(apiKey, storeName, payload) {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) throw new Error('Chưa có Gemini API Key!');
    const storeRes = await ensureFileSearchStore(cleanKey, storeName);
    const activeStore = storeRes.storeName;

    const fileName = String((payload && payload.fileName) || ('tailieu_' + Date.now() + '.txt'));
    const mimeType = String((payload && payload.mimeType) || 'text/plain');
    let bytes;
    if (payload && typeof payload.textContent === 'string') {
      bytes = encodeUtf8ToBytes(payload.textContent);
    } else if (payload && payload.base64Data) {
      bytes = decodeBase64ToBytes(payload.base64Data);
    } else {
      throw new Error('Nội dung tài liệu trống!');
    }

    // Bước A: Khởi tạo phiên Resumable Upload lên Gemini Files API
    const startResp = await fetch(`${UPLOAD_BASE}/files`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': cleanKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ file: { display_name: fileName } })
    });
    if (!startResp.ok) {
      const errTxt = await startResp.text();
      throw new Error(`Lỗi khởi tạo upload (${startResp.status}): ${errTxt.slice(0, 180)}`);
    }
    const uploadUrl = startResp.headers.get('x-goog-upload-url') || startResp.headers.get('X-Goog-Upload-URL');
    if (!uploadUrl) throw new Error('Gemini không trả về địa chỉ upload (x-goog-upload-url).');

    // Bước B: Đẩy toàn bộ byte file
    const upResp = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Content-Length': String(bytes.byteLength),
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize'
      },
      body: bytes
    });
    const upText = await upResp.text();
    let upJson = null;
    try { upJson = JSON.parse(upText); } catch (_e) {}
    if (!upResp.ok || !upJson || !upJson.file || !upJson.file.name) {
      throw new Error('Lỗi tải file lên Gemini Files API: ' + upText.slice(0, 180));
    }

    // Bước C: Import vào File Search Store kèm metadata
    const customMetadata = [];
    if (payload && payload.loaiMay) customMetadata.push({ key: 'loai_may', string_value: String(payload.loaiMay) });
    if (payload && payload.ngonNgu) customMetadata.push({ key: 'ngon_ngu', string_value: String(payload.ngonNgu) });

    let op = await apiFetchJson(`${API_BASE}/${activeStore}:importFile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey
      },
      body: JSON.stringify({
        fileName: upJson.file.name,
        customMetadata: customMetadata.length ? customMetadata : undefined
      })
    }, 45000);

    // Chờ Google tách đoạn & index xong (tối đa ~90 giây)
    const startPoll = Date.now();
    while (op && !op.done && Date.now() - startPoll < 90000) {
      await new Promise(r => setTimeout(r, 2500));
      if (!op.name) break;
      op = await apiFetchJson(`${API_BASE}/${op.name}`, {
        method: 'GET',
        headers: { 'x-goog-api-key': cleanKey }
      }, 20000);
    }

    if (op && op.error) {
      throw new Error('Lỗi index tài liệu vào File Search: ' + (op.error.message || JSON.stringify(op.error)));
    }

    const docName = (op && op.response && (op.response.documentName || op.response.name)) || (op && op.name) || '';
    return { ok: true, storeName: activeStore, documentName: docName, fileName };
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
    const apiKey = String(p.apiKey || '').trim();
    const model = String(p.model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
    const category = String(p.category || 'Laptop');
    const fileStoreName = String(p.fileStoreName || '').trim();
    const enableWebSearch = Boolean(p.enableWebSearch);
    const prevId = String(p.previousInteractionId || '').trim();
    const panBenhContext = String(p.panBenhContext || '').trim();
    const khoICContext = String(p.khoICContext || '').trim();
    const attachments = Array.isArray(p.attachments) ? p.attachments : [];

    let ragSummary = '';
    let fileCitations = [];

    // CHẶNG A: Truy vấn Tầng 2 (Thư viện Tài liệu Việt - Trung qua Gemini File Search Store)
    // Tách riêng chặng này để luôn tương thích kể cả khi người dùng bật Google Search ở Chặng B!
    if (fileStoreName && fileStoreName.startsWith('fileSearchStores/') && p.useRag !== false) {
      try {
        const ragQuery = [
          `Hãy tìm kiếm trong kho tài liệu kỹ thuật (bao gồm cả tài liệu tiếng Trung và tiếng Việt) mọi thông tin liên quan đến ca sửa sau:`,
          `Mảng: ${category}`,
          p.promptText || '',
          `Yêu cầu: Trích xuất chính xác sơ đồ nguồn, giá trị tổng trở, mã IC/SMD, pan bệnh liên quan; dịch thuật ngữ tiếng Trung sang tiếng Việt chuẩn thợ phần cứng và nêu rõ tên tài liệu. Nếu trong kho tài liệu KHÔNG có thông tin liên quan, trả lời duy nhất: "KHONG_CO_TAI_LIEU_KHOP".`
        ].join('\n');

        const ragRes = await callInteraction(apiKey, {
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
      } catch (ragErr) {
        // Không làm sập luồng chẩn đoán nếu File Search tạm lỗi
        ragSummary = '';
      }
    }

    // CHẶNG B: Tổng hợp 4 tầng tri thức + Đa phương thức (Ảnh/PDF/Log) + Tùy chọn Google Search Grounding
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

    const inputParts = [];
    for (const att of attachments) {
      if (!att || !att.data) continue;
      if (att.type === 'document' || String(att.mimeType || '').includes('pdf')) {
        inputParts.push({
          type: 'document',
          mime_type: att.mimeType || 'application/pdf',
          data: stripDataUrlPrefix(att.data)
        });
      } else {
        inputParts.push({
          type: 'image',
          mime_type: att.mimeType || 'image/jpeg',
          data: stripDataUrlPrefix(att.data)
        });
      }
    }
    inputParts.push({ type: 'text', text: fullUserPrompt });

    const reqBody = {
      model,
      system_instruction: buildHardwareSystemInstruction(category),
      input: inputParts,
      store: true
    };
    if (prevId) reqBody.previous_interaction_id = prevId;
    if (enableWebSearch) reqBody.tools = [{ type: 'google_search' }];

    const finalRes = await callInteraction(apiKey, reqBody, 120000);

    return {
      ok: true,
      text: finalRes.text,
      interactionId: finalRes.id,
      model,
      fileCitations,
      webCitations: finalRes.webCitations || [],
      usedTiers: {
        tier1: Boolean(panBenhContext),
        tier2: Boolean(ragSummary),
        tier3: true,
        tier4: enableWebSearch && ((finalRes.webCitations && finalRes.webCitations.length > 0) || enableWebSearch)
      }
    };
  }

  return {
    DEFAULT_MODEL,
    testApiKey,
    ensureFileSearchStore,
    uploadDocumentToStore,
    deleteDocumentFromStore,
    extractImageKnowledge,
    diagnose4Tier
  };
});
