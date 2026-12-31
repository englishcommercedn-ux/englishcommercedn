/* ENGLISHCOMMERCE - TEACHER AI AGENT CORE
 * Bước 3: hội thoại, Tool Registry và PC File Manager.
 * Thư mục PC được giáo viên chọn trực tiếp; handle lưu cục bộ trong IndexedDB theo UID.
 */
import { auth } from "../../../scripts/firebaseConfig.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

const AI_WORKER_URL = "https://englishcommercedn-ai-api.englishcommercedn.workers.dev";
const MAX_TOOL_STEPS = 4;
const MAX_HISTORY = 16;

const input = document.getElementById("teacherAIAgentInput");
const sendButton = document.querySelector("#teacherAIAgentPanel .ta-agent-send");
const panel = document.getElementById("teacherAIAgentPanel");
const body = panel?.querySelector(".ta-agent-body");
const contextLine = panel?.querySelector(".ta-agent-context span:last-child");
const composerNote = panel?.querySelector(".ta-agent-composer-note");

if (input && sendButton && body && panel) {
  const session = {
    uid: "",
    messages: [],
    busy: false,
    conversationId: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
  };

  const toolRegistry = new Map();
  const PC_DB_NAME = "englishcommercedn_teacher_agent";
  const PC_DB_STORE = "folder_handles";
  const PC_DB_VERSION = 1;
  const PC_MAX_FILE_BYTES = 8 * 1024 * 1024;
  const PC_MAX_TEXT_CHARS = 20000;
  const PC_SUPPORTED_TEXT = new Set(["txt", "md", "csv", "json", "html", "htm", "xml", "log"]);
  let pcRootHandle = null;
  let pcRootName = "";

  function registerTool(name, handler, description) {
    if (!/^[a-z][a-z0-9_]{2,60}$/.test(name) || typeof handler !== "function") {
      throw new Error(`Tool không hợp lệ: ${name}`);
    }
    if (toolRegistry.has(name)) throw new Error(`Tool đã đăng ký: ${name}`);
    toolRegistry.set(name, { handler, description: String(description || "") });
  }

  function openPCDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(PC_DB_NAME, PC_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PC_DB_STORE)) db.createObjectStore(PC_DB_STORE, { keyPath: "uid" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Không mở được bộ nhớ cục bộ."));
    });
  }

  async function savePCFolderHandle(uid, handle) {
    const db = await openPCDatabase();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(PC_DB_STORE, "readwrite");
        tx.objectStore(PC_DB_STORE).put({ uid, handle, name: handle.name, updatedAt: Date.now() });
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error("Không lưu được quyền thư mục."));
        tx.onabort = () => reject(tx.error || new Error("Lưu quyền thư mục bị hủy."));
      });
    } finally { db.close(); }
  }

  async function loadPCFolderHandle(uid) {
    const db = await openPCDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(PC_DB_STORE, "readonly").objectStore(PC_DB_STORE).get(uid);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error("Không đọc được quyền thư mục."));
      });
    } finally { db.close(); }
  }

  async function requestPCFolderPermission(handle, prompt = false) {
    if (!handle) return false;
    let permission = await handle.queryPermission({ mode: "read" });
    if (permission !== "granted" && prompt) permission = await handle.requestPermission({ mode: "read" });
    return permission === "granted";
  }

  async function restorePCFolder() {
    const user = await getUser();
    const saved = await loadPCFolderHandle(user.uid);
    if (!saved?.handle) return { connected: false, message: "Chưa kết nối thư mục PC. Thầy/Cô hãy nhấn nút Kết nối thư mục PC." };
    const allowed = await requestPCFolderPermission(saved.handle, false);
    if (!allowed) {
      pcRootHandle = null;
      pcRootName = saved.name || saved.handle.name || "";
      return { connected: false, permissionRequired: true, folderName: pcRootName, message: `Đã lưu thư mục “${pcRootName}”, nhưng trình duyệt cần cấp lại quyền. Hãy nhấn Kết nối thư mục PC.` };
    }
    pcRootHandle = saved.handle;
    pcRootName = saved.name || saved.handle.name || "";
    return { connected: true, folderName: pcRootName, message: `Đã kết nối thư mục “${pcRootName}”.` };
  }

  async function connectPCFolderFromClick() {
    if (!window.showDirectoryPicker) {
      throw new Error("Trình duyệt này chưa hỗ trợ chọn thư mục PC. Vui lòng dùng Chrome hoặc Edge phiên bản mới trên HTTPS.");
    }
    // Mở hộp chọn thư mục ngay trong thao tác click để không mất transient user activation.
    const handle = await window.showDirectoryPicker({ id: "englishcommercedn-teacher-root", mode: "read" });
    const user = await getUser();
    const allowed = await requestPCFolderPermission(handle, false);
    if (!allowed) throw new Error("Trình duyệt chưa cấp quyền đọc thư mục đã chọn.");
    await savePCFolderHandle(user.uid, handle);
    pcRootHandle = handle;
    pcRootName = handle.name;
    addMessage("assistant", `Đã kết nối thư mục PC: “${pcRootName}”. Em có thể tìm và đọc các file được yêu cầu trong thư mục này.`);
    session.messages.push({ role: "assistant", content: `Đã kết nối thư mục PC “${pcRootName}”.` });
    if (contextLine) contextLine.textContent = `Đã kết nối thư mục: ${pcRootName}`;
  }

  async function ensurePCFolder() {
    if (pcRootHandle && await requestPCFolderPermission(pcRootHandle, false)) return pcRootHandle;
    const status = await restorePCFolder();
    if (status.connected) return pcRootHandle;
    throw new Error(status.message);
  }

  async function walkPCFiles(dirHandle, prefix = "", depth = 0, output = [], budget = { count: 0 }) {
    if (depth > 12 || output.length >= 3000 || budget.count >= 5000) return output;
    for await (const [name, handle] of dirHandle.entries()) {
      if (output.length >= 3000 || budget.count >= 5000) break;
      budget.count++;
      if (name.startsWith(".") || name === "node_modules" || name === ".git") continue;
      const relativePath = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === "directory") {
        await walkPCFiles(handle, relativePath, depth + 1, output, budget);
      } else if (handle.kind === "file") {
        output.push({ name, relativePath, size: (await handle.getFile()).size, extension: name.includes(".") ? name.split(".").pop().toLowerCase() : "" });
      }
    }
    return output;
  }

  async function getPCFileHandle(relativePath) {
    const root = await ensurePCFolder();
    const parts = String(relativePath || "").split(/[\/]+/).filter(Boolean);
    if (!parts.length || parts.some(part => part === "." || part === "..")) throw new Error("Đường dẫn file không hợp lệ.");
    let current = root;
    for (const part of parts.slice(0, -1)) current = await current.getDirectoryHandle(part);
    return await current.getFileHandle(parts[parts.length - 1]);
  }

  async function searchPCFiles(args = {}) {
    const root = await ensurePCFolder();
    const query = normalizeText(args.query || "");
    if (query.length < 2) throw new Error("Từ khóa tìm file cần ít nhất 2 ký tự.");
    const files = await walkPCFiles(root);
    // Tách từ khóa để truy vấn tự nhiên như "unit 1 mp3" vẫn khớp
    // với tên file có dấu gạch, dấu chấm hoặc khoảng trắng xen giữa.
    const tokens = query.split(/[\s._-]+/).filter(Boolean);
    const matches = files.map(file => {
      const name = normalizeText(file.name);
      const path = normalizeText(file.relativePath);
      const extension = normalizeText(file.extension || "");
      const searchable = `${name} ${path} ${extension}`;
      const matchedTokens = tokens.filter(token => searchable.includes(token));
      return { ...file, _score: matchedTokens.length, _folder: file.relativePath.includes("/") ? file.relativePath.slice(0, file.relativePath.lastIndexOf("/")) : "(Thư mục gốc)" };
    }).filter(file => file._score === tokens.length)
      .sort((a, b) => a._folder.localeCompare(b._folder, "vi") || a.name.localeCompare(b.name, "vi"))
      .slice(0, 100)
      .map(({ _score, _folder, ...file }) => file);
    return { success: true, folderName: pcRootName, totalScanned: files.length, count: matches.length, files: matches, message: matches.length ? `Tìm thấy ${matches.length} file phù hợp trong “${pcRootName}”.` : `Không tìm thấy file phù hợp trong “${pcRootName}”.` };
  }

  async function loadScriptOnce(id, src) {
    if (document.getElementById(id)) {
      const existing = document.getElementById(id);
      if (existing.dataset.loaded === "true") return;
      await new Promise((resolve, reject) => { existing.addEventListener("load", resolve, { once: true }); existing.addEventListener("error", reject, { once: true }); });
      return;
    }
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.id = id; script.src = src; script.async = true;
      script.onload = () => { script.dataset.loaded = "true"; resolve(); };
      script.onerror = () => { script.remove(); reject(new Error("Không tải được thư viện đọc tài liệu. Kiểm tra kết nối Internet.")); };
      document.head.appendChild(script);
    });
  }

  async function readPCFile(args = {}) {
    const relativePath = String(args.relativePath || "").trim();
    if (!relativePath) throw new Error("Thiếu đường dẫn file cần đọc.");
    const handle = await getPCFileHandle(relativePath);
    const file = await handle.getFile();
    if (file.size > PC_MAX_FILE_BYTES) throw new Error("File vượt giới hạn đọc 8 MB. Hãy chọn file nhỏ hơn.");
    const extension = relativePath.includes(".") ? relativePath.split(".").pop().toLowerCase() : "";
    let content = "";
    if (PC_SUPPORTED_TEXT.has(extension)) {
      content = await file.text();
    } else if (extension === "docx") {
      await loadScriptOnce("teacher-agent-mammoth", "https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js");
      if (!window.mammoth) throw new Error("Thư viện đọc Word chưa sẵn sàng.");
      const arrayBuffer = await file.arrayBuffer();
      const result = await window.mammoth.extractRawText({ arrayBuffer });
      content = result.value || "";
    } else if (extension === "pdf") {
      await loadScriptOnce("teacher-agent-pdfjs", "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js");
      if (!window.pdfjsLib) throw new Error("Thư viện đọc PDF chưa sẵn sàng.");
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const pages = [];
      for (let pageNo = 1; pageNo <= Math.min(pdf.numPages, 30); pageNo++) {
        const page = await pdf.getPage(pageNo);
        const textContent = await page.getTextContent();
        pages.push(textContent.items.map(item => item.str).join(" "));
      }
      content = pages.join("\n\n");
    } else {
      throw new Error(`Chưa hỗ trợ đọc file .${extension || "không rõ định dạng"}. Hỗ trợ: TXT, MD, CSV, JSON, HTML, XML, LOG, DOCX, PDF.`);
    }
    const truncated = content.length > PC_MAX_TEXT_CHARS;
    return { success: true, relativePath, fileName: file.name, size: file.size, extension, content: content.slice(0, PC_MAX_TEXT_CHARS), truncated, totalCharacters: content.length, message: `Đã đọc file “${file.name}”${truncated ? ` (đã giới hạn ${PC_MAX_TEXT_CHARS} ký tự đầu)` : ""}.` };
  }

  function normalizeText(value) {
    return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();
  }

  function getTabButtons() {
    return [...document.querySelectorAll("[data-tab-src]")];
  }

  function getTabLabel(button) {
    // innerText có thể rỗng khi nút nằm trong <details> đang thu gọn.
    // textContent luôn đọc được nhãn thật từ HTML.
    return String(button?.getAttribute("aria-label") || button?.textContent || "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function listTeacherTabs() {
    const buttons = getTabButtons();
    return {
      currentTab: buttons.find(button => button.classList.contains("active"))
        ? getTabLabel(buttons.find(button => button.classList.contains("active")))
        : null,
      tabs: buttons.map(button => ({
        title: getTabLabel(button),
        path: button.dataset.tabSrc || "",
        active: button.classList.contains("active")
      }))
    };
  }

  function inspectTeacherWorkspace() {
    const root = document.getElementById("teacherTabContent");
    if (!root) return { available: false, reason: "Không tìm thấy vùng nội dung tab Giáo viên." };

    const headings = [...root.querySelectorAll("h1,h2,h3,h4,[data-title]")]
      .filter(el => el.getClientRects().length)
      .slice(0, 20)
      .map(el => el.innerText.trim()).filter(Boolean);

    const forms = [...root.querySelectorAll("form")].slice(0, 12).map((form, index) => ({
      index: index + 1,
      id: form.id || null,
      name: form.getAttribute("name") || null,
      title: form.querySelector("h1,h2,h3,h4,legend")?.innerText?.trim() || null,
      fields: [...form.querySelectorAll("input:not([type=hidden]),textarea,select,button")]
        .slice(0, 60).map(field => ({
          tag: field.tagName.toLowerCase(),
          type: field.type || null,
          name: field.name || null,
          id: field.id || null,
          label: field.labels?.[0]?.innerText?.trim() || null,
          placeholder: field.getAttribute("placeholder") || null,
          required: Boolean(field.required),
          options: field.tagName === "SELECT"
            ? [...field.options].slice(0, 30).map(option => option.text.trim()).filter(Boolean)
            : undefined
        }))
    }));

    const buttons = [...root.querySelectorAll("button")]
      .filter(el => el.getClientRects().length)
      .slice(0, 40).map(el => el.innerText.trim()).filter(Boolean);

    return {
      available: true,
      headings,
      forms,
      visibleActions: buttons,
      note: "Chỉ đọc cấu trúc giao diện và nhãn trường; không đọc giá trị đang nhập hoặc nội dung bản ghi."
    };
  }

  function getTeacherTabAliases(button) {
    const path = normalizeText(button.dataset.tabSrc || "");
    const file = path.split("/").pop().replace(/\.html?$/i, "");
    const aliases = {
      xemhosogv: [
        "ho so", "ho so giao vien", "ho so gv", "xem ho so",
        "thong tin giao vien", "thong tin ca nhan", "tai khoan", "profile"
      ],
      vanban: [
        "van ban", "van ban hoi thao", "tai lieu hoi thao",
        "hoi thao", "tai lieu hoi nghi", "tai lieu hoi thao"
      ],
      doihead: [
        "doi thong tin tieu de", "doi tieu de web", "tieu de web",
        "cau hinh tieu de"
      ],
      lichday: [
        "lich", "lich day", "xem lich day", "thoi khoa bieu",
        "lich giang day", "lich len lop", "lich cong tac"
      ],
      linkonline: [
        "link online", "link day online", "duong dan day truc tuyen",
        "link day", "phong hoc truc tuyen", "google meet", "zoom"
      ],
      thongbaosinhvien: [
        "thong bao", "thong bao sinh vien", "gui thong bao",
        "thong bao lop", "thong tin gui sinh vien"
      ],
      baigiang: [
        "bai giang", "cap nhat bai giang", "soan bai giang",
        "tao bai giang", "form bai giang", "giao an", "lesson", "lessons"
      ],
      baitap: [
        "bai tap", "cap nhat bai tap", "tao bai tap",
        "form bai tap", "bai luyen tap", "assignment", "assignments"
      ],
      kynang: [
        "4 ky nang", "bon ky nang", "luyen tap 4 ky nang",
        "bai luyen 4 ky nang", "luyen tap ky nang",
        "reading listening writing speaking", "four skills", "fourskill"
      ],
      kiemtra: [
        "de thi", "de trac nghiem", "de trac nghiem tong hop",
        "de thi trac nghiem", "kiem tra", "de kiem tra",
        "de thi tong hop", "trac nghiem"
      ],
      kiemtratuluan: [
        "de tu luan", "de thi tu luan", "kiem tra tu luan",
        "de thi tu luan", "bai thi tu luan"
      ],
      kiemtravandap: [
        "de van dap", "de thi van dap", "kiem tra van dap",
        "bai thi van dap"
      ],
      diemtx: [
        "diem tx", "cham diem tx", "nhap diem tx",
        "diem thuong xuyen", "cham diem thuong xuyen",
        "nhap diem thuong xuyen"
      ],
      chamkiemtra: [
        "cham bai", "cham bai kiem tra", "cham de thi",
        "cham diem kiem tra", "nhap diem bai kiem tra",
        "cham bai thi"
      ],
      cham4skill: [
        "cham 4 ky nang", "cham bai 4 ky nang",
        "cham bai bon ky nang", "cham reading writing speaking listening"
      ],
      xemdiem: [
        "xem diem", "xem diem kiem tra", "ket qua hoc tap",
        "bang diem", "ket qua kiem tra"
      ],
      xemvandap: [
        "xem van dap", "xem bai thi van dap", "ket qua van dap"
      ],
      kiemsoat: [
        "giam sat", "giam sat thi cu", "liem chinh hoc thuat",
        "giam sat va liem chinh hoc thuat", "theo doi thi"
      ],
      chat: [
        "chat", "chat room", "group class", "private",
        "nhan tin", "tro chuyen", "tin nhan", "phong chat"
      ],
      "ai-soan-giao-an": [
        "ai tao mp3", "tao mp3", "hoc lieu audio",
        "tao am thanh", "tao file nghe"
      ],
      "ai-tao-video": [
        "ai tao mp4", "tao mp4", "video", "tao video",
        "hoc lieu video"
      ],
      "ielts-teacher": [
        "ielts", "khu vuc ielts", "de thi ielts", "bai thi ielts"
      ]
    };
    return [file.replace(/[-_]+/g, " "), ...(aliases[file] || [])].map(normalizeText);
  }

  function cleanTabRequest(value) {
    return normalizeText(value)
      .replace(/[📘📖✍️🎧📝📃🛡️💬🤖👤📅🔗]/gu, " ")
      .replace(/\b(giup toi|giup minh|hay|vui long|cho toi|cho minh|mở|mo|open|show|go to|chuyen den|chuyen sang|vao|xem|truy cap|di den|tim|tim kiem|tab|muc|trang|form|giao dien|chuc nang|toi muon|can|giup|nhe|voi|moi|tao|them)\b/g, " ")
      .replace(/\s+/g, " ").trim();
  }

  function scoreTeacherTab(button, query) {
    const q = cleanTabRequest(query);
    if (!q) return 0;

    const title = normalizeText(getTabLabel(button));
    const path = normalizeText(button.dataset.tabSrc || "");
    const basename = normalizeText((button.dataset.tabSrc || "")
      .split("/").pop().replace(/\.html?$/i, "").replace(/[-_]+/g, " "));
    const aliases = getTeacherTabAliases(button);
    const candidates = [title, path, basename, ...aliases].filter(Boolean);

    if (candidates.some(value => value === q)) return 150;
    if (aliases.includes(q)) return 145;
    if (candidates.some(value => value.length > 2 && (value.includes(q) || q.includes(value)))) return 125;

    const queryTokens = q.split(/\s+/).filter(token => token.length > 1);
    if (!queryTokens.length) return 0;

    let best = 0;
    for (const candidate of candidates) {
      const words = normalizeText(candidate).split(/\s+/).filter(Boolean);
      const matched = queryTokens.filter(token =>
        words.some(word => word === token || word.includes(token) || token.includes(word))
      ).length;
      const coverage = matched / queryTokens.length;
      const score = coverage >= 1 ? 105 + matched : coverage >= 0.75 ? 85 + matched : coverage >= 0.5 ? 45 + matched : 0;
      best = Math.max(best, score);
    }
    return best;
  }

  function resolveTeacherTab(query) {
    const buttons = getTabButtons();
    const matches = buttons.map(button => ({
      button,
      score: scoreTeacherTab(button, query),
      title: getTabLabel(button),
      path: button.dataset.tabSrc || ""
    })).filter(item => item.score >= 85).sort((a, b) => b.score - a.score);

    if (!matches.length) {
      const normalized = cleanTabRequest(query);
      if (normalized.includes("hoc lieu") || normalized.includes("tai lieu")) {
        return {
          success: false,
          ambiguous: true,
          message: "Thầy/Cô muốn mở chức năng học liệu nào?",
          choices: [
            "Cập nhật bài giảng",
            "Cập nhật bài tập",
            "AI tạo MP3",
            "AI tạo MP4",
            "Văn bản hội thảo"
          ]
        };
      }
      return {
        success: false,
        message: `Chưa xác định được tab phù hợp với "${query}". Thầy/Cô có thể mô tả công việc muốn làm, em sẽ gợi ý tab phù hợp.`,
        choices: buttons.map(button => getTabLabel(button)).filter(Boolean)
      };
    }

    const topScore = matches[0].score;
    const topMatches = matches.filter(item => item.score === topScore);
    if (topMatches.length > 1 && topMatches[0].path !== topMatches[1].path) {
      return {
        success: false,
        ambiguous: true,
        message: "Có một vài chức năng gần với yêu cầu của Thầy/Cô. Thầy/Cô chọn một mục nhé:",
        choices: topMatches.slice(0, 6).map(item => item.title)
      };
    }
    return { success: true, ...matches[0] };
  }

  async function openTeacherTab(args = {}) {
    const query = String(args.query || args.tab || args.name || "").trim();
    if (!query) return { success: false, message: "Chưa có tên tab cần mở." };

    const chosen = resolveTeacherTab(query);
    if (!chosen.success) {
      return {
        ...chosen,
        availableTabs: getTabButtons().map(button => ({
          title: getTabLabel(button),
          path: button.dataset.tabSrc || ""
        }))
      };
    }

    const container = document.getElementById("teacherTabContent");
    if (!container) return { success: false, message: "Không tìm thấy vùng hiển thị tab Giáo viên." };

    chosen.button.click();
    const started = Date.now();
    while (Date.now() - started < 20000) {
      await new Promise(resolve => setTimeout(resolve, 120));
      const error = container.querySelector(".teacher-tab-error");
      if (error) return { success: false, message: error.innerText.trim(), openedTab: chosen.title, path: chosen.path };
      const loading = container.querySelector(".teacher-tab-loading");
      const active = chosen.button.classList.contains("active");
      if (active && !loading && container.children.length) {
        return { success: true, message: `Đã mở tab ${chosen.title}.`, openedTab: chosen.title, path: chosen.path };
      }
    }

    return {
      success: false,
      message: `Đã yêu cầu mở "${chosen.title}" nhưng hệ thống chưa xác nhận tab tải hoàn tất.`,
      openedTab: chosen.title,
      path: chosen.path
    };
  }

  function isNavigationRequest(text) {
    const normalized = normalizeText(text);
    return /^(mo|xem|vao|chuyen|di den|truy cap|open|show|go to|hay mo|giup toi mo|mo giup toi)\b/.test(normalized);
  }

  registerTool("list_teacher_tabs", async () => listTeacherTabs(), "Liệt kê tab Giáo viên.");
  registerTool("inspect_teacher_workspace", async () => inspectTeacherWorkspace(), "Đọc cấu trúc form đang mở, không đọc giá trị dữ liệu.");
  registerTool("open_teacher_tab", openTeacherTab, "Mở tab Giáo viên theo tên hoặc đường dẫn.");
  registerTool("get_pc_folder_status", async () => {
    try { return await restorePCFolder(); }
    catch (error) { return { connected: false, message: error.message }; }
  }, "Kiểm tra trạng thái thư mục gốc PC đã kết nối.");
  registerTool("search_pc_files", searchPCFiles, "Tìm file theo tên trong thư mục PC đã kết nối và các thư mục con.");
  registerTool("read_pc_file", readPCFile, "Đọc nội dung file TXT, MD, CSV, JSON, HTML, XML, LOG, DOCX hoặc PDF đã tìm thấy trong thư mục PC.");

  function getLessonAdapter() {
    const adapter = window.EnglishCommerceTeacherAdapters?.baigiang;
    if (!adapter) throw new Error("Form bài giảng chưa sẵn sàng. Hãy mở tab Cập nhật bài giảng trước.");
    return adapter;
  }
  registerTool("get_baigiang_form_state", async () => getLessonAdapter().getState(), "Đọc danh sách môn học/lớp từ RTDB và trạng thái form bài giảng đang mở.");
  registerTool("fill_baigiang_fields", async args => getLessonAdapter().fillFields(args), "Điền môn học, lớp, tên bài giảng và ngày vào form. Không lưu RTDB.");
  registerTool("add_baigiang_pc_media", async args => {
    const type = String(args.type || "").toLowerCase();
    const paths = Array.isArray(args.relativePaths) ? args.relativePaths : [];
    if (!paths.length || paths.length > 20) throw new Error("Chọn từ 1 đến 20 file mỗi lần.");
    const files = [];
    for (const path of paths) {
      const handle = await getPCFileHandle(path);
      files.push(await handle.getFile());
    }
    return await getLessonAdapter().addMediaFiles(type, files);
  }, "Upload một hoặc nhiều MP3/MP4 đã chọn từ thư mục PC lên Google Drive và thêm vào form bài giảng; không lưu bài giảng.");
  registerTool("add_baigiang_youtube_links", async args => getLessonAdapter().addYoutubeLinks(args.links), "Thêm một hoặc nhiều link YouTube vào form bài giảng; không lưu bài giảng.");
  registerTool("add_baigiang_pc_document", async args => {
    const path = String(args.relativePath || "").trim();
    if (!path) throw new Error("Thiếu đường dẫn tài liệu.");
    const handle = await getPCFileHandle(path);
    const file = await handle.getFile();
    return await getLessonAdapter().addDocument(file);
  }, "Chèn DOCX/PDF/hình ảnh từ thư mục PC vào nội dung bài giảng theo cơ chế upload Drive hiện có; không lưu bài giảng.");
  registerTool("add_baigiang_fliphtml5", async args => getLessonAdapter().addFlipHTML5(args.url, args.title), "Chèn link FlipHTML5 vào nội dung bài giảng; không lưu bài giảng.");
  function getExerciseAdapter() {
    const adapter = window.EnglishCommerceTeacherAdapters?.baitap;
    if (!adapter) throw new Error("Form bài tập chưa sẵn sàng. Hãy mở tab Bài tập trước.");
    return adapter;
  }
  registerTool("get_baitap_form_state", async () => getExerciseAdapter().getState(), "Đọc danh mục môn học/lớp và trạng thái form bài tập.");
  registerTool("fill_baitap_fields", async args => getExerciseAdapter().fillFields(args), "Điền thông tin bài tập; không lưu RTDB.");
  registerTool("add_baitap_pc_media", async args => {
    const type = String(args.type || "").toLowerCase();
    const paths = Array.isArray(args.relativePaths) ? args.relativePaths : [];
    if (!paths.length || paths.length > 20) throw new Error("Chọn từ 1 đến 20 file mỗi lần.");
    const files = [];
    for (const path of paths) files.push(await (await getPCFileHandle(path)).getFile());
    return await getExerciseAdapter().addMediaFiles(type, files);
  }, "Upload MP3/MP4 đã chọn từ thư mục PC vào form bài tập qua quy trình Drive hiện có; không lưu bài tập.");
  registerTool("add_baitap_youtube_links", async args => getExerciseAdapter().addYoutubeLinks(args.links), "Thêm link YouTube vào form bài tập; không lưu bài tập.");
  registerTool("add_baitap_pc_document", async args => {
    const path = String(args.relativePath || "").trim();
    if (!path) throw new Error("Thiếu đường dẫn tài liệu.");
    return await getExerciseAdapter().addDocument(await (await getPCFileHandle(path)).getFile());
  }, "Chèn DOCX/PDF/ảnh vào nội dung bài tập qua quy trình upload Drive hiện có; không lưu bài tập.");
  registerTool("add_baitap_fliphtml5", async args => getExerciseAdapter().addFlipHTML5(args.url, args.title), "Chèn link FlipHTML5 vào nội dung bài tập; không lưu bài tập.");
  function getSkillAdapter() { const adapter = window.EnglishCommerceTeacherAdapters?.kynang; if (!adapter) throw new Error("Form Kỹ năng chưa sẵn sàng. Hãy mở tab Kỹ năng trước."); return adapter; }
  registerTool("get_kynang_form_state", async () => getSkillAdapter().getState(), "Đọc danh mục và trạng thái form luyện tập 4 kỹ năng.");
  registerTool("fill_kynang_fields", async args => getSkillAdapter().fillFields(args), "Điền thông tin bài luyện kỹ năng; không lưu và không đổi trạng thái.");
  registerTool("add_kynang_pc_media", async args => { const type=String(args.type||"").toLowerCase(); const paths=Array.isArray(args.relativePaths)?args.relativePaths:[]; if(!paths.length||paths.length>20) throw new Error("Chọn từ 1 đến 20 file mỗi lần."); const files=[]; for(const path of paths) files.push(await (await getPCFileHandle(path)).getFile()); return getSkillAdapter().addMediaFiles(type,files); }, "Upload MP3/MP4 từ thư mục PC lên Drive và thêm vào form Kỹ năng; không lưu bài.");
  registerTool("add_kynang_youtube_links", async args => getSkillAdapter().addYoutubeLinks(args.links), "Thêm link YouTube vào form Kỹ năng; không lưu bài.");
  registerTool("add_kynang_pc_document", async args => { const path=String(args.relativePath||"").trim(); if(!path) throw new Error("Thiếu đường dẫn tài liệu."); return getSkillAdapter().addDocument(await (await getPCFileHandle(path)).getFile()); }, "Chèn DOCX/PDF/ảnh từ thư mục PC vào nội dung Kỹ năng qua quy trình Drive; không lưu bài.");

  // BẢNG CHỌN DỮ LIỆU BÀI GIẢNG: tick trực tiếp, không dùng tìm kiếm.
  const guidedStyle = document.createElement("style");
  guidedStyle.textContent = `
    .ta-guided-lesson{display:none;flex:1 1 auto;min-height:0;min-width:0;margin:0;padding:14px 16px 16px;border:1px solid #dbe5ef;border-radius:14px;background:#f7fafd;color:#203449;max-height:none;overflow:auto;box-sizing:border-box;scrollbar-gutter:stable}
    .ta-guided-lesson.is-visible{display:block}
    .ta-guided-lesson h3{font-size:15px;line-height:1.35;margin:0 0 10px;font-weight:800;color:#183f63}
    .ta-guided-back{display:inline-flex;align-items:center;gap:6px;margin:0 0 10px;padding:7px 11px;border:1px solid #cbd8e5;border-radius:8px;background:#fff;color:#174a73;font-size:12px;font-weight:700;cursor:pointer}
    .ta-guided-title{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:0 0 12px!important;padding-bottom:9px;border-bottom:1px solid #e3ebf2;color:#173e60!important;font-size:16px!important}
    .ta-agent-body.is-guided-mode{gap:8px;overflow:hidden;padding:8px 10px}
    .ta-agent-body.is-guided-mode>.ta-agent-conversation{display:none!important}
    .ta-agent-body.is-guided-mode>.ta-agent-welcome,
    .ta-agent-body.is-guided-mode>section:has(>.ta-agent-suggestions-label),
    .ta-agent-body.is-guided-mode>.ta-agent-notice{display:none!important}
    .ta-agent-body.is-guided-mode>.ta-agent-quick-menu{flex:0 0 auto;margin:0}
    .ta-agent-body.is-guided-mode .ta-agent-quick-buttons{display:none!important}
    .ta-agent-body.is-guided-mode .ta-agent-quick-content{display:none!important}
    .ta-agent-body.is-guided-mode>.ta-guided-lesson{flex:1 1 auto;min-height:0;max-height:none;margin:0;overflow-y:auto;overscroll-behavior:contain}
    .ta-guided-section{border:1px solid;border-radius:12px;padding:12px 13px;margin:0 0 11px;box-shadow:0 1px 2px rgba(20,50,80,.035)}
    .ta-guided-section>h3{display:flex;align-items:center;gap:7px;margin:0 0 10px;padding-bottom:7px;border-bottom:1px solid rgba(60,90,120,.13);font-size:14px}
    .ta-guided-blue{background:#f0f7ff;border-color:#c7def6}.ta-guided-orange{background:#fff8ef;border-color:#f1d7b6}.ta-guided-green{background:#f1faf3;border-color:#c7e5ce}
    .ta-guided-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px}
    .ta-guided-field{min-width:0}.ta-guided-field label{display:block;font-size:12px;font-weight:750;margin-bottom:5px;color:#334e68}
    .ta-guided-field input,.ta-guided-field textarea{display:block;width:100%;min-width:0;box-sizing:border-box;padding:9px 10px;border:1px solid #cbd8e4;border-radius:8px;background:#fff;color:#243b53;font:inherit;font-size:13px;outline:none}
    .ta-guided-field input:focus,.ta-guided-field textarea:focus{border-color:#58a6d5;box-shadow:0 0 0 3px rgba(21,151,212,.10)}
    .ta-guided-muted{font-size:11px;color:#687d91;margin:-3px 0 9px;line-height:1.45}
    .ta-guided-media-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
    .ta-guided-media-card{min-width:0;padding:9px;border:1px solid rgba(190,150,95,.28);border-radius:10px;background:rgba(255,255,255,.72)}
    .ta-guided-media-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px}
    .ta-guided-media-head strong{font-size:13px;color:#68471f}
    .ta-guided-actions{display:flex;gap:5px;flex-wrap:wrap;margin:0}
    .ta-guided-actions button{border:1px solid #d8e1e9;border-radius:7px;padding:5px 8px;background:#f5f8fb;color:#38536b;font-size:11px;font-weight:700;cursor:pointer}
    .ta-guided-actions button:hover{border-color:#8dbbd8;background:#edf7fd}
    .ta-guided-list{max-height:145px;min-height:38px;overflow:auto;background:#fff;border:1px solid #e0e7ee;border-radius:8px;padding:5px;margin-top:5px;scrollbar-width:thin}
    .ta-guided-list[data-list="subjects"],.ta-guided-list[data-list="classes"]{max-height:112px}
    .ta-guided-list[data-list="documents"]{max-height:175px}
    .ta-guided-folder{display:flex;align-items:center;gap:6px;min-width:0;padding:5px 6px;margin:2px 0;border-radius:6px;background:#f3f6f9;color:#4b6074;font-size:11px;font-weight:750;cursor:pointer;list-style:none}
    .ta-guided-folder::-webkit-details-marker{display:none}
    .ta-guided-folder::before{content:'▸';color:#6b8298;transition:transform .15s ease}
    details[open]>.ta-guided-folder::before{transform:rotate(90deg)}
    .ta-guided-folder-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
    .ta-guided-folder-count{flex:none;color:#8091a2;font-size:10px;font-weight:600}
    .ta-guided-folder-items{padding:2px 2px 4px}
    .ta-guided-item{display:flex;align-items:center;gap:7px;min-width:0;padding:5px 6px;margin:1px 0;border-radius:6px;font-size:11px;line-height:1.35;color:#344b60;cursor:pointer}
    .ta-guided-item:hover{background:#f2f7fb}
    .ta-guided-item:has(input:checked){background:#e7f2ff;color:#164b79}
    .ta-guided-item input{margin:0;flex:none;accent-color:#1769a6}
    .ta-guided-item span{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
    .ta-guided-doc-actions{margin:7px 0 8px}
    .ta-guided-fill{position:static;display:inline-flex;width:auto;max-width:100%;align-items:center;justify-content:center;padding:10px 18px!important;margin:10px 0 0;border:0;border-radius:9px;background:#123f70;color:#fff;font-size:13px;font-weight:800;box-shadow:0 3px 10px rgba(18,63,112,.18);cursor:pointer}
    .ta-guided-fill:hover{background:#087eb8}.ta-guided-fill:disabled{opacity:.6;cursor:wait}
    .ta-guided-status{font-size:11px;line-height:1.5;margin:7px 2px 0;padding:7px 9px;border-radius:7px;background:#eef4f8;color:#536a7e;white-space:pre-wrap}
    .ta-guided-field-youtube{margin-top:10px}
    @media(max-width:600px){.ta-guided-lesson{padding:10px}.ta-guided-grid,.ta-guided-media-grid{grid-template-columns:1fr}.ta-guided-section{padding:10px}.ta-guided-list{max-height:125px}}
  `;
  document.head.appendChild(guidedStyle);
  const guided = document.createElement("section");
  guided.className = "ta-guided-lesson";
  guided.innerHTML = `
    <button type="button" class="ta-guided-back">← Quay lại chat</button>
    <h3 class="ta-guided-title">🧩 Điền form bài giảng</h3>
    <section class="ta-guided-section ta-guided-blue">
      <h3>I. Thông tin bài giảng</h3>
      <div class="ta-guided-grid">
        <div class="ta-guided-field"><label>Môn học <span>(chọn một)</span></label><div class="ta-guided-list" data-list="subjects">Đang tải danh mục...</div></div>
        <div class="ta-guided-field"><label>Lớp <span>(chọn một)</span></label><div class="ta-guided-list" data-list="classes">Đang tải danh mục...</div></div>
        <div class="ta-guided-field"><label>Tên bài giảng</label><input data-value="title" type="text" placeholder="Nhập tên bài giảng"></div>
        <div class="ta-guided-field"><label>Ngày bài giảng</label><input data-value="date" type="date"></div>
      </div>
    </section>
    <section class="ta-guided-section ta-guided-orange">
      <h3>II. Tài liệu đa phương tiện</h3>
      <p class="ta-guided-muted">Chọn các tệp cần đưa vào bài giảng. Danh sách được nhóm theo thư mục PC.</p>
      <div class="ta-guided-media-grid">
        <div class="ta-guided-media-card">
          <div class="ta-guided-media-head"><strong>🎧 MP3</strong><div class="ta-guided-actions"><button type="button" data-all="mp3">Chọn tất cả</button><button type="button" data-none="mp3">Bỏ chọn</button></div></div>
          <div class="ta-guided-list" data-list="mp3">Đang tải danh sách file...</div>
        </div>
        <div class="ta-guided-media-card">
          <div class="ta-guided-media-head"><strong>🎬 MP4</strong><div class="ta-guided-actions"><button type="button" data-all="mp4">Chọn tất cả</button><button type="button" data-none="mp4">Bỏ chọn</button></div></div>
          <div class="ta-guided-list" data-list="mp4">Đang tải danh sách file...</div>
        </div>
      </div>
      <div class="ta-guided-field ta-guided-field-youtube"><label>Link YouTube <span>(mỗi dòng một link)</span></label><textarea data-value="youtube" rows="2" placeholder="Dán link YouTube tại đây"></textarea></div>
    </section>
    <section class="ta-guided-section ta-guided-green">
      <h3>III. Nội dung bài giảng</h3>
      <div class="ta-guided-field"><label>📄 Tài liệu DOCX / PDF</label><div class="ta-guided-actions ta-guided-doc-actions"><button type="button" data-all="documents">Chọn tất cả tài liệu</button><button type="button" data-none="documents">Bỏ chọn</button></div><div class="ta-guided-list" data-list="documents">Đang tải danh sách file...</div></div>
      <div class="ta-guided-field ta-guided-field-youtube"><label>Link FlipHTML5</label><input data-value="flip" type="text" placeholder="Dán link FlipHTML5"></div>
    </section>
    <button type="button" class="ta-guided-fill">✓ Điền vào form</button>
    <div class="ta-guided-status" role="status">Chưa thực hiện thao tác.</div>`;
  // BẢNG CHỌN DỮ LIỆU BÀI TẬP: cùng bố cục với Điền form bài giảng.
  const guidedExercise = document.createElement("section");
  guidedExercise.className = "ta-guided-lesson ta-guided-exercise";
  guidedExercise.innerHTML = `
    <button type="button" class="ta-guided-back">← Quay lại chat</button>
    <h3 class="ta-guided-title">🧩 Điền form bài tập bằng danh sách chọn</h3>
    <section class="ta-guided-section ta-guided-blue">
      <h3>I. Thông tin bài tập</h3>
      <div class="ta-guided-grid">
        <div class="ta-guided-field"><label>Môn học (chọn một)</label><div class="ta-guided-list" data-list="subjects">Đang tải danh mục...</div></div>
        <div class="ta-guided-field"><label>Lớp (chọn một)</label><div class="ta-guided-list" data-list="classes">Đang tải danh mục...</div></div>
        <div class="ta-guided-field"><label>Tên bài tập</label><input data-value="title" type="text" placeholder="Nhập tên bài tập"></div>
        <div class="ta-guided-field"><label>Ngày bài tập</label><input data-value="date" type="date"></div>
      </div>
    </section>
    <section class="ta-guided-section ta-guided-orange">
      <h3>II. Tài liệu đa phương tiện</h3>
      <div class="ta-guided-media-grid">
        <div class="ta-guided-media-card"><div class="ta-guided-media-head"><strong>MP3</strong><div class="ta-guided-actions"><button type="button" data-all="mp3">Chọn tất cả MP3</button><button type="button" data-none="mp3">Bỏ chọn</button></div></div><div class="ta-guided-list" data-list="mp3">Đang tải danh sách file...</div></div>
        <div class="ta-guided-media-card"><div class="ta-guided-media-head"><strong>MP4</strong><div class="ta-guided-actions"><button type="button" data-all="mp4">Chọn tất cả MP4</button><button type="button" data-none="mp4">Bỏ chọn</button></div></div><div class="ta-guided-list" data-list="mp4">Đang tải danh sách file...</div></div>
      </div>
      <div class="ta-guided-field ta-guided-field-youtube"><label>Link YouTube (mỗi dòng một link)</label><textarea data-value="youtube" rows="2" placeholder="Mỗi dòng một link YouTube"></textarea></div>
    </section>
    <section class="ta-guided-section ta-guided-green">
      <h3>III. Nội dung bài tập</h3>
      <div class="ta-guided-field"><label>File tài liệu DOCX / PDF / Ảnh</label><div class="ta-guided-actions ta-guided-doc-actions"><button type="button" data-all="documents">Chọn tất cả tài liệu</button><button type="button" data-none="documents">Bỏ chọn</button></div><div class="ta-guided-list" data-list="documents">Đang tải danh sách file...</div></div>
      <div class="ta-guided-field ta-guided-field-youtube"><label>Link FlipHTML5</label><input data-value="flip" type="text" placeholder="Dán link FlipHTML5"></div>
    </section>
    <button type="button" class="ta-guided-fill">✓ Điền vào form</button>
    <div class="ta-guided-status" role="status">Chưa thực hiện thao tác.</div>`;
  const guidedSkill = document.createElement("section");
  guidedSkill.className = "ta-guided-lesson ta-guided-skill";
  guidedSkill.innerHTML = `
    <button type="button" class="ta-guided-back">← Quay lại chat</button>
    <h3 class="ta-guided-title">🧩 Điền form bài luyện tập 4 kỹ năng bằng danh sách chọn</h3>
    <section class="ta-guided-section ta-guided-blue"><h3>I. Thông tin bài tập</h3><div class="ta-guided-grid">
      <div class="ta-guided-field"><label>Môn học (chọn một)</label><div class="ta-guided-list" data-list="subjects">Đang tải...</div></div>
      <div class="ta-guided-field"><label>Lớp (chọn một)</label><div class="ta-guided-list" data-list="classes">Đang tải...</div></div>
      <div class="ta-guided-field"><label>Kỹ năng</label><select data-value="skill"><option value="reading">Reading</option><option value="writing">Writing</option><option value="listening">Listening</option><option value="speaking">Speaking</option></select></div>
      <div class="ta-guided-field"><label>Tên bài tập</label><input data-value="title" placeholder="Nhập tên bài tập"></div>
      <div class="ta-guided-field"><label>Ngày giao bài</label><input type="datetime-local" data-value="start"></div>
      <div class="ta-guided-field"><label>Hạn nộp bài</label><input type="datetime-local" data-value="due"></div>
    </div><p class="ta-guided-muted">Trạng thái giao bài được giữ nguyên; AI không tự chuyển sang Đã giao.</p></section>
    <section class="ta-guided-section ta-guided-orange"><h3>II. Tài liệu đa phương tiện</h3><div class="ta-guided-media-grid">
      <div class="ta-guided-media-card"><div class="ta-guided-media-head"><strong>MP3</strong><div class="ta-guided-actions"><button type="button" data-all="mp3">Chọn tất cả MP3</button><button type="button" data-none="mp3">Bỏ chọn</button></div></div><div class="ta-guided-list" data-list="mp3">Đang tải...</div></div>
      <div class="ta-guided-media-card"><div class="ta-guided-media-head"><strong>MP4</strong><div class="ta-guided-actions"><button type="button" data-all="mp4">Chọn tất cả MP4</button><button type="button" data-none="mp4">Bỏ chọn</button></div></div><div class="ta-guided-list" data-list="mp4">Đang tải...</div></div></div>
      <div class="ta-guided-field ta-guided-field-youtube"><label>Link YouTube (mỗi dòng một link)</label><textarea data-value="youtube" rows="2" placeholder="Mỗi dòng một link YouTube"></textarea></div></section>
    <section class="ta-guided-section ta-guided-green"><h3>III. Nội dung, đáp án và hướng dẫn chấm</h3><div class="ta-guided-field"><label>File DOCX / PDF / Ảnh</label><div class="ta-guided-actions ta-guided-doc-actions"><button type="button" data-all="documents">Chọn tất cả tài liệu</button><button type="button" data-none="documents">Bỏ chọn</button></div><div class="ta-guided-list" data-list="documents">Đang tải...</div></div>
      <div class="ta-guided-grid" style="margin-top:10px"><div class="ta-guided-field"><label>Đáp án Reading/Listening</label><textarea data-value="answerKey" rows="4" placeholder="1=A&#10;2=C"></textarea></div><div class="ta-guided-field"><label>Tiêu chí chấm Writing/Speaking</label><textarea data-value="criteria" rows="4" placeholder="Nhập tiêu chí và hướng dẫn chấm"></textarea></div><div class="ta-guided-field"><label>Tổng điểm tối đa</label><input data-value="maxScore" type="number" min="0" max="100" step="0.25" value="10"></div></div></section>
    <button type="button" class="ta-guided-fill">✓ Điền vào form</button><div class="ta-guided-status" role="status">Chưa thực hiện thao tác.</div>`;

  // MENU CHỨC NĂNG DÙNG CHUNG: Điền form / Sửa dữ liệu / Tìm tài liệu PC.
  const quickMenu = document.createElement("section");
  quickMenu.className = "ta-agent-quick-menu";
  quickMenu.innerHTML = `
    <div class="ta-agent-quick-buttons" role="group" aria-label="Chức năng nhanh">
      <button type="button" data-quick-action="fill">🧩 Điền form</button>
      <button type="button" data-quick-action="edit">✏️ Sửa dữ liệu</button>
      <button type="button" data-quick-action="pc">📂 Tìm tài liệu trên PC</button>
    </div>
    <div class="ta-agent-quick-content" hidden></div>`;
  body.appendChild(quickMenu);
  body.appendChild(guided);
  body.appendChild(guidedExercise);
  body.appendChild(guidedSkill);

  const quickContent = quickMenu.querySelector(".ta-agent-quick-content");
  const quickButtons = [...quickMenu.querySelectorAll("[data-quick-action]")];
  const guidedBackButton = guided.querySelector(".ta-guided-back");
  guidedBackButton.addEventListener("click", () => {
    body.classList.remove("is-guided-mode");
    guided.classList.remove("is-visible");
    quickButtons.forEach(item => item.classList.remove("is-active"));
    body.scrollTop = body.scrollHeight;
  });
  guidedExercise.querySelector(".ta-guided-back").addEventListener("click", () => {
    body.classList.remove("is-guided-mode");
    guidedExercise.classList.remove("is-visible");
    quickButtons.forEach(item => item.classList.remove("is-active"));
    body.scrollTop = body.scrollHeight;
  });
  guidedSkill.querySelector(".ta-guided-back").addEventListener("click", () => { body.classList.remove("is-guided-mode"); guidedSkill.classList.remove("is-visible"); quickButtons.forEach(item => item.classList.remove("is-active")); body.scrollTop = body.scrollHeight; });
  const currentTeacherTab = () => getTabButtons().find(button => button.classList.contains("active"));
  const getCurrentTabKey = () => {
    const path = String(currentTeacherTab()?.dataset.tabSrc || "").toLowerCase();
    return path.split("/").pop().replace(/\.html?$/, "");
  };
  function showQuickContent(title, content) {
    quickContent.hidden = false;
    quickContent.replaceChildren();
    const heading = document.createElement("h3");
    heading.className = "ta-agent-quick-title";
    heading.textContent = title;
    quickContent.append(heading, content);
  }
  function makeQuickMessage(message) {
    const p = document.createElement("p");
    p.className = "ta-agent-quick-message";
    p.textContent = message;
    return p;
  }
  async function showPCFolderTree() {
    const wrap = document.createElement("div");
    wrap.className = "ta-agent-pc-tree";
    try {
      const root = await ensurePCFolder();
      const files = (await walkPCFiles(root)).sort((a, b) => a.relativePath.localeCompare(b.relativePath, "vi"));
      if (!files.length) { wrap.appendChild(makeQuickMessage("Thư mục PC hiện chưa có tệp.")); }
      else {
        const folders = new Map();
        for (const file of files) {
          const parts = file.relativePath.split("/");
          const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : "(Thư mục gốc)";
          if (!folders.has(folder)) folders.set(folder, []);
          folders.get(folder).push(file);
        }
        for (const [folder, entries] of folders) {
          const details = document.createElement("details");
          details.className = "ta-agent-pc-folder";
          const summary = document.createElement("summary");
          summary.textContent = `📁 ${folder} (${entries.length})`;
          details.appendChild(summary);
          for (const file of entries) {
            const row = document.createElement("button");
            row.type = "button";
            row.className = "ta-agent-pc-file";
            row.title = file.relativePath;
            row.textContent = `📄 ${file.name}`;
            row.addEventListener("click", () => openPCFileInBrowser(file));
            details.appendChild(row);
          }
          wrap.appendChild(details);
        }
      }
      showQuickContent(`Tài liệu trong PC: ${pcRootName}`, wrap);
    } catch (error) {
      const content = document.createElement("div");
      content.appendChild(makeQuickMessage(error.message));
      const connect = document.createElement("button");
      connect.type = "button";
      connect.className = "ta-agent-quick-connect";
      connect.textContent = "📁 Kết nối / cấp quyền thư mục PC";
      connect.addEventListener("click", () => connectFolderButton.click());
      content.appendChild(connect);
      showQuickContent("Tìm tài liệu trên PC", content);
    }
  }
  async function showCurrentTabEditList() {
    const label = getTabLabel(currentTeacherTab()) || "tab hiện tại";
    const content = document.createElement("div");
    content.className = "ta-agent-edit-list";

    const search = document.createElement("input");
    search.type = "search";
    search.className = "ta-agent-edit-search";
    search.placeholder = "Tìm theo tên dữ liệu...";
    search.setAttribute("aria-label", "Tìm dữ liệu cần sửa");

    const results = document.createElement("div");
    results.className = "ta-agent-edit-results";
    content.append(search, results);

    // Reuse the real Edit buttons rendered by the active module. Clicking an
    // item below invokes the module's existing edit handler and data loader.
    const tabRoot = document.getElementById("teacherTabContent") || document;
    const selectors = [
      "button.bg-edit-row[data-edit]",
      "button.kt-edit[data-id]",
      // Module Kỹ năng dùng button[data-edit] trực tiếp, không có class kt-edit.
      "button[data-edit]"
    ];
    const editButtons = selectors.flatMap(selector => [...tabRoot.querySelectorAll(selector)])
      .filter(button => !button.disabled && button.getClientRects().length > 0);

    const entries = editButtons.map(button => {
      const row = button.closest("tr");
      const cells = row ? [...row.cells].map(cell => cell.innerText.trim()).filter(Boolean) : [];
      const title = cells[1] || button.dataset.title || button.dataset.id || button.dataset.edit || "Bản ghi";
      const detail = cells.slice(2).filter(text => !/^(sửa|xóa|xem trước|mở đề|khóa đề)$/i.test(text)).join(" · ");
      return { button, title, detail, searchText: `${title} ${detail}`.toLocaleLowerCase("vi") };
    });

    function render(filter = "") {
      results.replaceChildren();
      const query = filter.trim().toLocaleLowerCase("vi");
      const matched = entries.filter(item => !query || item.searchText.includes(query));
      if (!matched.length) {
        results.appendChild(makeQuickMessage(entries.length ? "Không tìm thấy dữ liệu phù hợp." : `Tab “${label}” chưa có danh sách Sửa khả dụng hoặc module này chưa tải danh sách.`));
        return;
      }
      const count = document.createElement("div");
      count.className = "ta-agent-edit-count";
      count.textContent = `${matched.length} bản ghi`;
      results.appendChild(count);
      matched.forEach(item => {
        const choice = document.createElement("button");
        choice.type = "button";
        choice.className = "ta-agent-edit-item";
        const title = document.createElement("strong");
        title.textContent = item.title;
        title.title = item.title;
        choice.appendChild(title);
        if (item.detail) {
          const detail = document.createElement("span");
          detail.textContent = item.detail;
          choice.appendChild(detail);
        }
        choice.addEventListener("click", () => {
          item.button.click();
          quickContent.hidden = true;
          quickButtons.forEach(button => button.classList.remove("is-active"));
          addMessage("assistant", `Đã mở bản ghi “${item.title}” bằng chức năng Sửa hiện có. Anh kiểm tra và chỉnh sửa trên form nhé.`, "is-progress");
        });
        results.appendChild(choice);
      });
    }

    search.addEventListener("input", () => render(search.value));
    render();
    showQuickContent(`Sửa dữ liệu · ${label}`, content);
    search.focus();
  }

  quickButtons.forEach(button => button.addEventListener("click", async () => {
    quickButtons.forEach(item => item.classList.toggle("is-active", item === button));
    const action = button.dataset.quickAction;
    body.classList.remove("is-guided-mode");
    guided.classList.remove("is-visible");
    guidedExercise.classList.remove("is-visible");
    guidedSkill.classList.remove("is-visible");
    if (action === "fill") {
      const key = getCurrentTabKey();
      const label = getTabLabel(currentTeacherTab());
      if (key === "baigiang" && window.EnglishCommerceTeacherAdapters?.baigiang) {
        guidedExercise.classList.remove("is-visible");
        guided.classList.add("is-visible");
        body.classList.add("is-guided-mode");
        if (!guided.dataset.loaded) { guided.dataset.loaded = "1"; await refreshGuidedLesson(); }
        quickContent.hidden = true;
      } else if (key === "baitap" && window.EnglishCommerceTeacherAdapters?.baitap) {
        guided.classList.remove("is-visible");
        guidedExercise.classList.add("is-visible");
        body.classList.add("is-guided-mode");
        if (!guidedExercise.dataset.loaded) { guidedExercise.dataset.loaded = "1"; await refreshGuidedExercise(); }
        quickContent.hidden = true;
      } else if (key === "kynang" && window.EnglishCommerceTeacherAdapters?.kynang) {
        guided.classList.remove("is-visible"); guidedExercise.classList.remove("is-visible"); guidedSkill.classList.add("is-visible"); body.classList.add("is-guided-mode");
        if (!guidedSkill.dataset.loaded) { guidedSkill.dataset.loaded = "1"; await refreshGuidedSkill(); }
        quickContent.hidden = true;
      } else {
        const content = document.createElement("div");
        content.appendChild(makeQuickMessage(`Tab hiện tại: ${label || "Chưa chọn tab"}. Chức năng điền form cho tab này chưa có adapter kết nối. Em chưa hiển thị biểu mẫu giả để tránh điền sai dữ liệu.`));
        showQuickContent("Danh sách Điền form", content);
      }
    } else if (action === "edit") {
      await showCurrentTabEditList();
    } else {
      await showPCFolderTree();
    }
  }));

  const skillStatus = guidedSkill.querySelector(".ta-guided-status");
  function renderSkillChoices(key, items, single=false) {
    const target=guidedSkill.querySelector(`[data-list="${key}"]`); target.replaceChildren();
    if(!items.length){target.textContent="Không tìm thấy dữ liệu phù hợp.";return;}
    const groups=new Map(); for(const item of items){const path=item.relativePath||"";const parts=path.split("/");const folder=path?(parts.length>1?parts.slice(0,-1).join("/"):"(Thư mục gốc)"):"Danh mục";if(!groups.has(folder))groups.set(folder,[]);groups.get(folder).push(item);}
    for(const [folder,entries] of groups){const details=document.createElement("details");details.open=key==="subjects"||key==="classes";const summary=document.createElement("summary");summary.className="ta-guided-folder";const name=document.createElement("span");name.className="ta-guided-folder-label";name.textContent=folder;name.title=folder;const count=document.createElement("span");count.className="ta-guided-folder-count";count.textContent=`${entries.length} mục`;summary.append(name,count);const rows=document.createElement("div");rows.className="ta-guided-folder-items";
      entries.forEach(item=>{const label=document.createElement("label");label.className="ta-guided-item";const input=document.createElement("input");input.type=single?"radio":"checkbox";input.name=single?`guided-skill-${key}`:`guided-skill-${key}-${item.relativePath}`;input.value=item.id||item.relativePath;const span=document.createElement("span");span.textContent=item.name||item.id;span.title=item.relativePath||item.name||item.id;label.append(input,span);rows.append(label);});details.append(summary,rows);target.append(details);}
  }
  async function refreshGuidedSkill(){try{const state=getSkillAdapter().getState();renderSkillChoices("subjects",state.subjects||[],true);renderSkillChoices("classes",state.classes||[],true);const root=await ensurePCFolder();const files=(await walkPCFiles(root)).sort((a,b)=>a.relativePath.localeCompare(b.relativePath,"vi"));const filter=exts=>files.filter(f=>exts.includes(f.extension));renderSkillChoices("mp3",filter(["mp3","m4a","wav","ogg","aac"]));renderSkillChoices("mp4",filter(["mp4","mov","webm"]));renderSkillChoices("documents",filter(["docx","pdf","jpg","jpeg","png","webp","gif"]));skillStatus.textContent=`Đã nạp danh mục RTDB và ${files.length} file từ thư mục PC “${pcRootName}”.`;}catch(error){skillStatus.textContent=error.message;for(const key of ["mp3","mp4","documents"])guidedSkill.querySelector(`[data-list="${key}"]`).textContent="Chưa kết nối hoặc chưa được cấp quyền thư mục PC.";}}
  guidedSkill.addEventListener("click",event=>{const all=event.target.closest("[data-all]"),none=event.target.closest("[data-none]");if(all||none){const key=(all||none).dataset.all||(all||none).dataset.none;guidedSkill.querySelectorAll(`[data-list="${key}"] input[type="checkbox"]`).forEach(el=>el.checked=Boolean(all));}});
  guidedSkill.querySelector(".ta-guided-fill").addEventListener("click",async event=>{const button=event.currentTarget;button.disabled=true;const messages=[];const attempt=async(label,fn)=>{try{const result=await fn();messages.push(result?.message||`${label}: hoàn tất.`);}catch(error){messages.push(`${label}: LỖI - ${error.message}`);}};try{const adapter=getSkillAdapter(),fields={};const subject=guidedSkill.querySelector('[data-list="subjects"] input:checked'),cls=guidedSkill.querySelector('[data-list="classes"] input:checked');if(subject)fields.subjectId=subject.value;if(cls)fields.classId=cls.value;for(const [key,field] of [["skill","skill"],["title","title"],["startAt","start"],["dueAt","due"],["answerKey","answerKey"],["gradingCriteria","criteria"],["maxScore","maxScore"]]){const value=guidedSkill.querySelector(`[data-value="${field}"]`).value;if(value!=="")fields[key]=value;}if(Object.keys(fields).length)await attempt("Thông tin",()=>adapter.fillFields(fields));for(const type of ["mp3","mp4"]){const selected=[...guidedSkill.querySelectorAll(`[data-list="${type}"] input:checked`)];if(selected.length)await attempt(type.toUpperCase(),async()=>{const files=[];for(const item of selected)files.push(await(await getPCFileHandle(item.value)).getFile());const result=await adapter.addMediaFiles(type,files);selected.forEach(item=>item.checked=false);return result;});}const youtube=guidedSkill.querySelector('[data-value="youtube"]'),links=youtube.value.split(/\n|,/).map(v=>v.trim()).filter(Boolean);if(links.length)await attempt("YouTube",()=>{const result=adapter.addYoutubeLinks(links);youtube.value="";return result;});const docs=[...guidedSkill.querySelectorAll('[data-list="documents"] input:checked')];for(const item of docs)await attempt(`Tài liệu ${item.value.split("/").pop()}`,async()=>{const file=await(await getPCFileHandle(item.value)).getFile();const result=await adapter.addDocument(file);item.checked=false;return result;});messages.push("Chưa lưu bài luyện kỹ năng. Anh kiểm tra form rồi tự nhấn Thêm bài tập hoặc Lưu thay đổi.");skillStatus.textContent=messages.join("\n");}finally{button.disabled=false;}});

  const guidedStatus = guided.querySelector(".ta-guided-status");
  let guidedFiles = [];

  function renderGuidedChoices(key, items, single = false) {
    const target = guided.querySelector(`[data-list="${key}"]`);
    if (!target) return;
    if (!items.length) { target.textContent = "Không có dữ liệu phù hợp."; return; }
    target.replaceChildren();
    const grouped = new Map();
    for (const file of items) {
      const path = file.relativePath || "";
      const folder = path ? (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "(Thư mục gốc)") : "Danh mục RTDB";
      if (!grouped.has(folder)) grouped.set(folder, []);
      grouped.get(folder).push(file);
    }
    let groupIndex = 0;
    for (const [folder, files] of grouped) {
      const details = document.createElement("details");
      details.className = "ta-guided-folder-group";
      // Mở nhóm đầu tiên để người dùng thấy ngay dữ liệu, các nhóm còn lại thu gọn.
      if (groupIndex === 0) details.open = true;
      const heading = document.createElement("summary");
      heading.className = "ta-guided-folder";
      const folderName = document.createElement("span");
      folderName.className = "ta-guided-folder-label";
      folderName.textContent = folder;
      folderName.title = folder;
      const count = document.createElement("span");
      count.className = "ta-guided-folder-count";
      count.textContent = `${files.length} tệp`;
      heading.append(folderName, count);
      const rows = document.createElement("div");
      rows.className = "ta-guided-folder-items";
      for (const file of files) {
        const value = file.relativePath || file.id;
        const label = document.createElement("label");
        label.className = "ta-guided-item";
        const inputEl = document.createElement("input");
        inputEl.type = single ? "radio" : "checkbox";
        inputEl.name = single ? `guided-${key}` : `guided-${key}-${value}`;
        inputEl.value = value;
        const textEl = document.createElement("span");
        textEl.textContent = file.name || file.id;
        textEl.title = file.relativePath || file.name || file.id;
        label.append(inputEl, textEl);
        rows.appendChild(label);
      }
      details.append(heading, rows);
      target.appendChild(details);
      groupIndex++;
    }
  }

  async function refreshGuidedLesson() {
    try {
      const adapter = getLessonAdapter();
      const state = adapter.getState();
      renderGuidedChoices("subjects", state.subjects || [], true);
      renderGuidedChoices("classes", state.classes || [], true);
      const root = await ensurePCFolder();
      guidedFiles = (await walkPCFiles(root)).sort((a,b) => a.relativePath.localeCompare(b.relativePath, "vi"));
      const selectExt = exts => guidedFiles.filter(file => exts.includes(file.extension));
      renderGuidedChoices("mp3", selectExt(["mp3","m4a","wav","ogg","aac"]));
      renderGuidedChoices("mp4", selectExt(["mp4","mov","webm"]));
      renderGuidedChoices("documents", selectExt(["docx","pdf"]));
      guidedStatus.textContent = `Đã nạp danh mục RTDB và ${guidedFiles.length} file từ thư mục PC “${pcRootName}”.`;
    } catch (error) {
      guidedStatus.textContent = error.message;
      for (const key of ["mp3","mp4","documents"]) guided.querySelector(`[data-list="${key}"]`).textContent = "Chưa kết nối hoặc chưa được cấp quyền thư mục PC.";
    }
  }

  const exerciseStatus = guidedExercise.querySelector(".ta-guided-status");
  function renderExerciseChoices(key, items, single = false) {
    const target = guidedExercise.querySelector(`[data-list="${key}"]`);
    if (!target) return;
    if (!items.length) { target.textContent = "Không có dữ liệu phù hợp."; return; }
    target.replaceChildren();
    const grouped = new Map();
    for (const file of items) {
      const path = file.relativePath || "";
      const folder = path ? (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "(Thư mục gốc)") : "Danh mục RTDB";
      if (!grouped.has(folder)) grouped.set(folder, []);
      grouped.get(folder).push(file);
    }
    let groupIndex = 0;
    for (const [folder, files] of grouped) {
      const details = document.createElement("details");
      if (groupIndex++ === 0) details.open = true;
      const heading = document.createElement("summary"); heading.className = "ta-guided-folder";
      const folderName = document.createElement("span"); folderName.className = "ta-guided-folder-label"; folderName.textContent = folder; folderName.title = folder;
      const count = document.createElement("span"); count.className = "ta-guided-folder-count"; count.textContent = `${files.length} tệp`;
      heading.append(folderName, count);
      const rows = document.createElement("div"); rows.className = "ta-guided-folder-items";
      for (const file of files) {
        const value = file.relativePath || file.id;
        const label = document.createElement("label"); label.className = "ta-guided-item";
        const inputEl = document.createElement("input"); inputEl.type = single ? "radio" : "checkbox"; inputEl.name = single ? `guided-exercise-${key}` : `guided-exercise-${key}-${value}`; inputEl.value = value;
        const textEl = document.createElement("span"); textEl.textContent = file.name || file.id; textEl.title = file.relativePath || file.name || file.id;
        label.append(inputEl, textEl); rows.appendChild(label);
      }
      details.append(heading, rows); target.appendChild(details);
    }
  }
  async function refreshGuidedExercise() {
    try {
      const state = getExerciseAdapter().getState();
      renderExerciseChoices("subjects", state.subjects || [], true);
      renderExerciseChoices("classes", state.classes || [], true);
      const root = await ensurePCFolder();
      const files = (await walkPCFiles(root)).sort((a,b) => a.relativePath.localeCompare(b.relativePath, "vi"));
      const selectExt = exts => files.filter(file => exts.includes(file.extension));
      renderExerciseChoices("mp3", selectExt(["mp3","m4a","wav","ogg","aac"]));
      renderExerciseChoices("mp4", selectExt(["mp4","mov","webm"]));
      renderExerciseChoices("documents", selectExt(["docx","pdf","jpg","jpeg","png","webp","gif"]));
      exerciseStatus.textContent = `Đã nạp danh mục RTDB và ${files.length} file từ thư mục PC “${pcRootName}”.`;
    } catch (error) {
      exerciseStatus.textContent = error.message;
      for (const key of ["mp3","mp4","documents"]) guidedExercise.querySelector(`[data-list="${key}"]`).textContent = "Chưa kết nối hoặc chưa được cấp quyền thư mục PC.";
    }
  }
  guidedExercise.addEventListener("click", event => {
    const allButton = event.target.closest("[data-all]");
    const noneButton = event.target.closest("[data-none]");
    if (allButton || noneButton) {
      const key = (allButton || noneButton).dataset.all || (allButton || noneButton).dataset.none;
      guidedExercise.querySelectorAll(`[data-list="${key}"] input[type="checkbox"]`).forEach(item => item.checked = Boolean(allButton));
    }
  });
  guidedExercise.querySelector(".ta-guided-fill").addEventListener("click", async event => {
    const button = event.currentTarget; button.disabled = true;
    const messages = [];
    const attempt = async (label, fn) => { try { const result = await fn(); if (result?.message) messages.push(result.message); else messages.push(`${label}: hoàn tất.`); return true; } catch (error) { messages.push(`${label}: LỖI - ${error.message}`); return false; } };
    try {
      const adapter = getExerciseAdapter();
      const subject = guidedExercise.querySelector('[data-list="subjects"] input:checked');
      const cls = guidedExercise.querySelector('[data-list="classes"] input:checked');
      const fields = {};
      if (subject) fields.subjectId = subject.value;
      if (cls) fields.classId = cls.value;
      const title = guidedExercise.querySelector('[data-value="title"]').value.trim();
      const date = guidedExercise.querySelector('[data-value="date"]').value;
      if (title) fields.title = title;
      if (date) fields.date = date;
      if (Object.keys(fields).length) await attempt("Thông tin", () => adapter.fillFields(fields));
      for (const type of ["mp3","mp4"]) {
        const selected = [...guidedExercise.querySelectorAll(`[data-list="${type}"] input:checked`)];
        if (!selected.length) continue;
        await attempt(type.toUpperCase(), async () => {
          const files = [];
          for (const item of selected) files.push(await (await getPCFileHandle(item.value)).getFile());
          const result = await adapter.addMediaFiles(type, files);
          selected.forEach(item => item.checked = false);
          return result;
        });
      }
      const youtubeInput = guidedExercise.querySelector('[data-value="youtube"]');
      const links = youtubeInput.value.split(/\n|,/).map(value => value.trim()).filter(Boolean);
      if (links.length) await attempt("YouTube", () => { const result = adapter.addYoutubeLinks(links); youtubeInput.value = ""; return result; });
      const docs = [...guidedExercise.querySelectorAll('[data-list="documents"] input:checked')];
      for (const item of docs) await attempt(`Tài liệu ${item.value.split("/").pop()}`, async () => { const file = await (await getPCFileHandle(item.value)).getFile(); const result = await adapter.addDocument(file); item.checked = false; return result; });
      const flipInput = guidedExercise.querySelector('[data-value="flip"]');
      if (flipInput.value.trim()) await attempt("FlipHTML5", () => { const result = adapter.addFlipHTML5(flipInput.value.trim()); flipInput.value = ""; return result; });
      messages.push("Chưa lưu bài tập. Anh kiểm tra form rồi tự nhấn nút Thêm bài tập hoặc Lưu thay đổi.");
      exerciseStatus.textContent = messages.join("\n");
    } finally { button.disabled = false; }
  });

  guided.addEventListener("click", async event => {
    const allButton = event.target.closest("[data-all]");
    const noneButton = event.target.closest("[data-none]");
    if (allButton || noneButton) {
      const key = (allButton || noneButton).dataset.all || (allButton || noneButton).dataset.none;
      guided.querySelectorAll(`[data-list="${key}"] input[type="checkbox"]`).forEach(item => item.checked = Boolean(allButton));
    }
  });
  guided.querySelector(".ta-guided-fill").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    const messages = [];
    try {
      const adapter = getLessonAdapter();
      const subject = guided.querySelector('[data-list="subjects"] input:checked');
      const cls = guided.querySelector('[data-list="classes"] input:checked');
      const title = guided.querySelector('[data-value="title"]').value.trim();
      const date = guided.querySelector('[data-value="date"]').value;
      const fields = {};
      if (subject) fields.subjectId = subject.value;
      if (cls) fields.classId = cls.value;
      if (title) fields.title = title;
      if (date) fields.date = date;
      if (Object.keys(fields).length) adapter.fillFields(fields);
      messages.push("Đã điền thông tin được chọn.");

      for (const type of ["mp3","mp4"]) {
        const paths = [...guided.querySelectorAll(`[data-list="${type}"] input:checked`)].map(item => item.value);
        if (paths.length) {
          const files = [];
          for (const path of paths) files.push(await (await getPCFileHandle(path)).getFile());
          const result = await adapter.addMediaFiles(type, files);
          messages.push(result.message);
          guided.querySelectorAll(`[data-list="${type}"] input:checked`).forEach(item => item.checked = false);
        }
      }
      const youtubeInput = guided.querySelector('[data-value="youtube"]');
      const youtube = youtubeInput.value.split(/\n|,/).map(v => v.trim()).filter(Boolean);
      if (youtube.length) { messages.push(adapter.addYoutubeLinks(youtube).message); youtubeInput.value = ""; }
      const docInputs = [...guided.querySelectorAll('[data-list="documents"] input:checked')];
      for (const selected of docInputs) {
        const file = await (await getPCFileHandle(selected.value)).getFile();
        const result = await adapter.addDocument(file);
        messages.push(result.message);
        selected.checked = false;
      }
      const flipInput = guided.querySelector('[data-value="flip"]');
      const flip = flipInput.value.trim();
      if (flip) { messages.push(adapter.addFlipHTML5(flip).message); flipInput.value = ""; }
      messages.push("Chưa lưu bài giảng. Anh kiểm tra form rồi tự nhấn nút lưu khi hoàn tất.");
      guidedStatus.textContent = messages.join("\n");
    } catch (error) {
      guidedStatus.textContent = `${messages.join("\n")}\nDừng thao tác: ${error.message}`;
    } finally { button.disabled = false; }
  });

  function updateGuidedVisibility() {
    const current = getTabButtons().find(button => button.classList.contains("active"));
    const path = String(current?.dataset.tabSrc || "");
    const isLesson = /baigiang\.html/i.test(path);
    const isExercise = /baitap\.html/i.test(path);
    const isSkill = /kynang\.html/i.test(path);
    const lessonReady = Boolean(window.EnglishCommerceTeacherAdapters?.baigiang);
    const exerciseReady = Boolean(window.EnglishCommerceTeacherAdapters?.baitap);
    const skillReady = Boolean(window.EnglishCommerceTeacherAdapters?.kynang);
    if (!isLesson) { guided.classList.remove("is-visible"); guided.dataset.loaded = ""; }
    if (!isExercise) { guidedExercise.classList.remove("is-visible"); guidedExercise.dataset.loaded = ""; }
    if (!isSkill) { guidedSkill.classList.remove("is-visible"); guidedSkill.dataset.loaded = ""; }
    if (!isLesson && !isExercise && !isSkill) {
      body.classList.remove("is-guided-mode");
      quickButtons.forEach(item => item.classList.remove("is-active"));
      quickContent.hidden = true;
    }
    if ((isLesson && !lessonReady) || (isExercise && !exerciseReady) || (isSkill && !skillReady)) {
      guided.classList.remove("is-visible"); guidedExercise.classList.remove("is-visible"); guidedSkill.classList.remove("is-visible");
      body.classList.remove("is-guided-mode");
    }
  }
  const guidedObserver = new MutationObserver(updateGuidedVisibility);
  guidedObserver.observe(document.getElementById("teacherTabContent") || document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  getTabButtons().forEach(button => button.addEventListener("click", () => setTimeout(updateGuidedVisibility, 250)));
  const guidedCheck = setInterval(updateGuidedVisibility, 700);
  updateGuidedVisibility();

  function addMessage(role, text, className = "") {
    const welcome = body.querySelector(".ta-agent-welcome");
    const suggestions = body.querySelector(".ta-agent-suggestions-label")?.parentElement;
    const notice = body.querySelector(".ta-agent-notice");
    welcome?.remove();
    suggestions?.remove();
    notice?.remove();

    let stream = body.querySelector(".ta-agent-conversation");
    if (!stream) {
      stream = document.createElement("div");
      stream.className = "ta-agent-conversation";
      body.prepend(stream);
    }
    const item = document.createElement("div");
    item.className = `ta-agent-message ${role === "user" ? "is-user" : "is-assistant"} ${className}`.trim();
    item.textContent = text;
    stream.appendChild(item);
    body.scrollTop = body.scrollHeight;
    return item;
  }

  function renderPCFileResults(result) {
    if (!result || !Array.isArray(result.files)) return;
    const stream = body.querySelector(".ta-agent-conversation");
    if (!stream) return;
    const card = document.createElement("section");
    card.className = "ta-agent-file-results";
    card.style.cssText = "margin:8px 0 12px;padding:10px;border:1px solid #d5e1ef;border-radius:10px;background:#fff;color:#17324f;";
    const heading = document.createElement("div");
    heading.textContent = `📁 ${result.count} file tìm thấy · ${result.folderName || "Thư mục PC"}`;
    heading.style.cssText = "font-weight:700;font-size:13px;margin-bottom:8px;";
    card.appendChild(heading);
    if (!result.files.length) {
      const empty = document.createElement("div"); empty.textContent = "Không có file phù hợp."; empty.style.cssText = "font-size:12px;color:#64748b;"; card.appendChild(empty);
    } else {
      const groups = new Map();
      for (const file of result.files) {
        const folder = file.relativePath.includes("/") ? file.relativePath.slice(0, file.relativePath.lastIndexOf("/")) : "(Thư mục gốc)";
        if (!groups.has(folder)) groups.set(folder, []);
        groups.get(folder).push(file);
      }
      for (const [folder, files] of groups) {
        const group = document.createElement("div"); group.style.cssText = "margin-top:8px;";
        const folderTitle = document.createElement("div"); folderTitle.textContent = `📂 ${folder}`;
        folderTitle.style.cssText = "font-size:12px;font-weight:700;color:#245b91;padding:5px 2px;border-bottom:1px solid #e7edf5;";
        group.appendChild(folderTitle);
        for (const file of files) {
          const row = document.createElement("button"); row.type = "button";
          row.style.cssText = "display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:7px 5px;border:0;border-bottom:1px solid #f0f3f7;background:transparent;color:#17324f;cursor:pointer;font-size:12px;";
          const ext = String(file.extension || "").toLowerCase();
          const glyph = ext === "mp3" || ext === "wav" || ext === "m4a" ? "🎵" : ext === "mp4" || ext === "mov" ? "🎬" : ext === "pdf" ? "📕" : ext === "docx" || ext === "doc" ? "📝" : "📄";
          const name = document.createElement("span"); name.textContent = `${glyph} ${file.name}`; name.style.cssText = "flex:1;min-width:0;overflow-wrap:anywhere;";
          const size = document.createElement("small"); size.textContent = `${(Number(file.size || 0) / 1024 / 1024).toFixed(2)} MB`; size.style.cssText = "color:#64748b;white-space:nowrap;";
          row.append(name, size);
          row.addEventListener("click", () => openPCFileInBrowser(file));
          group.appendChild(row);
        }
        card.appendChild(group);
      }
    }
    stream.appendChild(card);
    body.scrollTop = body.scrollHeight;
  }

  async function openPCFileInBrowser(fileInfo) {
    try {
      const handle = await getPCFileHandle(fileInfo.relativePath);
      const file = await handle.getFile();
      const url = URL.createObjectURL(file);
      const ext = String(fileInfo.extension || "").toLowerCase();
      const supportedPreview = ["mp3", "wav", "m4a", "ogg", "mp4", "webm", "mov", "pdf", "png", "jpg", "jpeg", "gif", "webp", "txt", "md", "csv", "json", "html"].includes(ext);
      const opened = window.open(url, "_blank", "noopener");
      if (!opened) {
        const link = document.createElement("a"); link.href = url; link.target = "_blank"; link.rel = "noopener";
        if (!supportedPreview) link.download = file.name;
        document.body.appendChild(link); link.click(); link.remove();
      }
      addMessage("assistant", supportedPreview
        ? `Đã mở “${file.name}” trong tab trình duyệt để xem/nghe. Nếu cần chỉnh sửa nội dung, hãy dùng trình chỉnh sửa tương ứng trong tab bài giảng.`
        : `Đã gửi file “${file.name}” tới trình duyệt để tải/mở bằng ứng dụng mặc định nếu hệ điều hành hỗ trợ.`);
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
    } catch (error) {
      addMessage("assistant", `Không mở được file: ${error.message}`, "is-error");
    }
  }

  function setBusy(value, message = "") {
    session.busy = value;
    sendButton.disabled = value || !input.value.trim();
    sendButton.classList.toggle("is-ready", !sendButton.disabled);
    input.disabled = value;
    panel.classList.toggle("ta-agent-is-busy", value);
    if (contextLine) contextLine.textContent = message || (value ? "AI Agent đang thực hiện..." : "AI Agent đã sẵn sàng");
    if (composerNote) composerNote.textContent = value ? "Đang thực hiện yêu cầu, vui lòng chờ..." : "Nhấn Gửi hoặc Enter để giao nhiệm vụ cho AI.";
  }

  function getWorkspaceContext() {
    const active = document.querySelector("[data-tab-src].active");
    return {
      page: "teacher",
      currentTab: active ? getTabLabel(active) : "Chưa chọn tab",
      currentTabPath: active?.dataset.tabSrc || "",
      availableTools: [...toolRegistry.keys()]
    };
  }

  async function getUser() {
    if (auth.currentUser) return auth.currentUser;
    return new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      unsubscribe = onAuthStateChanged(auth, user => {
        unsubscribe();
        if (user) resolve(user);
        else reject(new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."));
      }, error => {
        unsubscribe();
        reject(error);
      });
    });
  }

  async function callAgent(user) {
    const token = await user.getIdToken();
    const response = await fetch(`${AI_WORKER_URL}/teacher-agent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({
        messages: session.messages.slice(-MAX_HISTORY),
        context: getWorkspaceContext(),
        conversationId: session.conversationId
      })
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error(`AI Worker trả về dữ liệu không hợp lệ (HTTP ${response.status}).`); }
    if (!response.ok || !data.success) throw new Error(data.error || `AI Worker lỗi HTTP ${response.status}.`);
    return data;
  }

  async function executeToolCall(toolName, args) {
    const tool = toolRegistry.get(toolName);
    if (!tool) throw new Error(`Công cụ '${toolName}' chưa được đăng ký. Đã dừng để bảo đảm an toàn.`);
    return await tool.handler(args || {});
  }

  async function submitRequest(rawText) {
    const text = String(rawText || "").trim();
    if (!text || session.busy) return;
    addMessage("user", text);
    session.messages.push({ role: "user", content: text });
    input.value = "";
    setBusy(true, "AI Agent đang phân tích yêu cầu...");

    try {
      // Điều hướng tab là thao tác xác định được từ menu thực tế;
      // xử lý trực tiếp để tránh model chọn sai tab hoặc trả tool call rỗng.
      {
        setBusy(true, "Đang tìm chức năng phù hợp...");
        // Cho phép tìm tab trực tiếp bằng tên ngắn/alias, không bắt buộc
        // câu lệnh phải bắt đầu bằng "mở", "xem" hoặc "vào".
        const navigation = resolveTeacherTab(text);
        if (navigation.success && navigation.score >= 85) {
          setBusy(true, `Đang mở: ${navigation.title}...`);
          const opened = await openTeacherTab({ query: text });
          const reply = opened.success
            ? `${opened.message} Thầy/Cô muốn thực hiện công việc gì tiếp theo?`
            : opened.message;
          addMessage("assistant", reply, opened.success ? "" : "is-error");
          session.messages.push({ role: "assistant", content: reply });
          return;
        }
        if (navigation.ambiguous && navigation.choices?.length) {
          const reply = `${navigation.message}\n${(navigation.choices || []).join("\n")}`;
          addMessage("assistant", reply);
          session.messages.push({ role: "assistant", content: reply });
          return;
        }
        if (isNavigationRequest(text)) {
          const reply = `${navigation.message}\n${(navigation.choices || []).slice(0, 10).join("\n")}`;
          addMessage("assistant", reply);
          session.messages.push({ role: "assistant", content: reply });
          return;
        }
      }

      const user = await getUser();
      if (session.uid && session.uid !== user.uid) {
        session.messages = [];
        session.conversationId = crypto.randomUUID?.() || String(Date.now());
      }
      session.uid = user.uid;

      for (let step = 0; step < MAX_TOOL_STEPS; step++) {
        const response = await callAgent(user);
        const result = response.result || {};

        if (result.type === "tool_call") {
          const toolName = String(result.tool || "");
          const args = result.arguments && typeof result.arguments === "object" ? result.arguments : {};
          const progress = addMessage("assistant", result.message || `Đang thực hiện: ${toolName}...`, "is-progress");
          setBusy(true, result.message || `Đang thực hiện: ${toolName}...`);
          session.messages.push({ role: "assistant", content: JSON.stringify(result) });

          try {
            const toolResult = await executeToolCall(toolName, args);
            progress.textContent = toolResult?.message || `Đã thực hiện ${toolName}.`;
            if (toolName === "search_pc_files") renderPCFileResults(toolResult);
            session.messages.push({ role: "user", content: `[KẾT QUẢ CÔNG CỤ ${toolName}] ${JSON.stringify(toolResult).slice(0, 6500)}` });
          } catch (toolError) {
            progress.textContent = `Không thực hiện được: ${toolError.message}`;
            session.messages.push({ role: "user", content: `[LỖI CÔNG CỤ ${toolName}] ${toolError.message}` });
          }
          continue;
        }

        const answer = String(result.message || "Em chưa xác định được yêu cầu.");
        addMessage("assistant", answer);
        session.messages.push({ role: "assistant", content: answer });
        return;
      }

      const limitMessage = "Em đã thực hiện giới hạn số bước điều phối trong một yêu cầu. Thầy/Cô vui lòng xem kết quả hiện tại hoặc chia nhỏ yêu cầu.";
      addMessage("assistant", limitMessage);
      session.messages.push({ role: "assistant", content: limitMessage });
    } catch (error) {
      addMessage("assistant", `Không thể xử lý yêu cầu: ${error.message}`, "is-error");
    } finally {
      if (session.messages.length > MAX_HISTORY) session.messages = session.messages.slice(-MAX_HISTORY);
      setBusy(false);
      input.disabled = false;
      input.focus();
    }
  }

  function refreshSendButton() {
    sendButton.disabled = session.busy || !input.value.trim();
    sendButton.classList.toggle("is-ready", !sendButton.disabled);
  }

  const connectFolderButton = document.createElement("button");
  connectFolderButton.type = "button";
  connectFolderButton.className = "ta-agent-connect-folder";
  connectFolderButton.textContent = "📁 Kết nối thư mục PC";
  connectFolderButton.style.cssText = "display:inline-flex;align-items:center;gap:6px;margin:6px 0 2px;padding:7px 11px;border:1px solid #b8cce5;border-radius:8px;background:#f2f7fd;color:#16477c;font-size:12px;font-weight:600;cursor:pointer;";
  composerNote?.parentElement?.insertBefore(connectFolderButton, composerNote);
  connectFolderButton.addEventListener("click", async () => {
    connectFolderButton.disabled = true;
    connectFolderButton.textContent = "Đang kết nối...";
    try {
      await connectPCFolderFromClick();
      connectFolderButton.textContent = `📁 Đã kết nối: ${pcRootName}`;
    } catch (error) {
      addMessage("assistant", `Không kết nối được thư mục: ${error.message}`, "is-error");
      connectFolderButton.textContent = "📁 Kết nối thư mục PC";
    } finally { connectFolderButton.disabled = false; }
  });

  input.addEventListener("input", refreshSendButton);
  document.querySelectorAll("[data-agent-prompt]").forEach(button => {
    button.addEventListener("click", () => {
      input.value = button.dataset.agentPrompt || "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    });
  });
  refreshSendButton();
  sendButton.addEventListener("click", () => submitRequest(input.value));
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitRequest(input.value);
    }
  });

  // Cho các module khác đăng ký adapter trong các bước tiếp theo.
  window.EnglishCommerceTeacherAgent = Object.freeze({
    registerTool,
    getContext: getWorkspaceContext,
    getRegisteredTools: () => [...toolRegistry.keys()],
    submit: submitRequest
  });

  if (contextLine) contextLine.textContent = "AI Agent Core đã sẵn sàng";
  if (composerNote) composerNote.textContent = "Kết nối thư mục PC để AI tìm và đọc tài liệu theo yêu cầu. Chỉ đọc file, không tải toàn bộ thư mục lên máy chủ.";
  getUser().then(async user => {
    session.uid = user.uid;
    const status = await restorePCFolder();
    if (status.connected) {
      connectFolderButton.textContent = `📁 Đã kết nối: ${pcRootName}`;
      if (contextLine) contextLine.textContent = `Đã kết nối thư mục: ${pcRootName}`;
    } else if (status.permissionRequired) {
      connectFolderButton.textContent = `📁 Cấp lại quyền: ${status.folderName}`;
    }
  }).catch(() => {});
}
