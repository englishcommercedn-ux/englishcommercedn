
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import {ref,get,set,remove,push} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { getDocumentEmbed, getDriveAudioPreviewUrl, getYoutubeEmbed, safeHttpURL, closeMediaPreview } from "./teacher-media-utils.js";

export async function initBaiTap(container) {
  const root = container.matches?.("[data-teacher-baitap]")
    ? container
    : container.querySelector("[data-teacher-baitap]");

  if (!root) return;

  let destroyed = false;
  let editingId = null;
  let toastTimer = null;
  let savedRange = null;
  let baitapCache = {};

  const cleanups = [];

  const $ = selector => root.querySelector(selector);

  const bgId = $("#bgId");
  const bgMonHoc = $("#bgMonHoc");
  const bgLop = $("#bgLop");
  const bgTenBai = $("#bgTenBai");
  const bgNgay = $("#bgNgay");
  const bgNoiDung = $("#bgNoiDung");

  const bgMp3List = $("#bgMp3List");
  const bgMp4List = $("#bgMp4List");
  const bgYoutubeList = $("#bgYoutubeList");
  const bgList = $("#bgList");

  const bgAdd = $("#bgAdd");
  const bgSave = $("#bgSave");
  const bgCancel = $("#bgCancel");
  const bgCount = $("#bgCount");

  const linkModal = $("#bgLinkModal");
  const linkTitle = $("#bgLinkTitle");
  const linkUrl = $("#bgLinkUrl");

  const previewModal = $("#bgPreviewModal");

  const listen = (element, event, callback) => {
    if (!element) return;
    element.addEventListener(event, callback);
    cleanups.push(() => element.removeEventListener(event, callback));
  };

  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);

  const showToast = (message, type = "success") => {
    const toast = $("#bgToast");
    if (!toast) return;

    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.className = `bg-toast show ${type}`;

    toastTimer = setTimeout(() => {
      toast.classList.remove("show");
    }, 2800);
  };

  const getUser = () => auth.currentUser;

  const waitForUser = () => new Promise(resolve => {
    if (getUser()) {
      resolve(getUser());
      return;
    }

    let unsubscribe = null;

    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js")
      .then(({ onAuthStateChanged }) => {
        unsubscribe = onAuthStateChanged(auth, user => {
          if (unsubscribe) unsubscribe();
          resolve(user);
        }, () => {
          if (unsubscribe) unsubscribe();
          resolve(null);
        });
      })
      .catch(() => resolve(null));
  });

  const user = await waitForUser();

  if (!user || destroyed) {
    if (!destroyed) {
      const loginURL = new URL("logingv.html", window.location.href).href;
      await requireRole("teacher", loginURL);
    }
    return () => {};
  }

  const loginURL = new URL("logingv.html", window.location.href).href;
  const allowed = await requireRole("teacher", loginURL);

  if (allowed === false || destroyed) return () => {};

  const uid = user.uid;
  const baitapPath = `teacher/${uid}/baitap`;

  const readNode = async path => {
    const snapshot = await get(ref(db, path));
    return snapshot.exists() ? snapshot.val() : null;
  };

  const writeNode = async (path, value) => {
    await set(ref(db, path), value);
  };

  const deleteNode = async path => {
    await remove(ref(db, path));
  };

  /* =========================
     LOAD DANH MỤC
  ========================= */

  async function loadCatalog(path, select, placeholder) {
    select.innerHTML = `<option value="">Đang tải...</option>`;

    const data = await readNode(path);

    if (destroyed) return;

    select.innerHTML = `<option value="">-- ${placeholder} --</option>`;

    if (!data) return;

    Object.entries(data).forEach(([id, item]) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = item?.name || item?.ten || id;
      select.appendChild(option);
    });
  }

  async function loadCatalogs() {
console.log("Bài tập: bắt đầu tải danh mục");
  console.log("Môn học:", bgMonHoc, "Lớp:", bgLop);
    try {
      await Promise.all([
        loadCatalog("catalog/monhoc", bgMonHoc, "Chọn môn học"),
        loadCatalog("catalog/lop", bgLop, "Chọn lớp")
      ]);
    } catch (error) {
      console.error("Lỗi tải danh mục bài tập:", error);
      showToast("Không tải được danh mục môn học hoặc lớp", "error");
    }
  }

  /* =========================
     MEDIA LINK
  ========================= */

  const mediaContainers = {
    mp3: bgMp3List,
    mp4: bgMp4List,
    youtube: bgYoutubeList
  };

  const mediaLabels = {
    mp3: "Link MP3",
    mp4: "Link MP4",
    youtube: "Link YouTube"
  };

  function normalizeMedia(media = {}) {
    const normalize = value => {
      if (Array.isArray(value)) {
        return value.filter(item => typeof item === "string" && item.trim());
      }

      if (typeof value === "string" && value.trim()) return [value];

      return [];
    };

    return {
      mp3: [
        ...normalize(media.mp3),
        ...normalize(media.mp32)
      ],
      mp4: normalize(media.mp4),
      youtube: normalize(media.youtube)
    };
  }

  

  function mediaPreviewHTML(type, url) {
    if (!url) return "";

    const safeURL = escapeHTML(url);

    if (type === "mp3") {
  const driveUrl = getDriveAudioPreviewUrl(url);

  if (driveUrl) {
    return `
      <iframe
        src="${driveUrl}"
        width="100%"
        height="80"
        allow="autoplay"
        style="border:0;border-radius:8px">
      </iframe>
    `;
  }

  return `
    <audio controls preload="none" style="width:100%">
      <source src="${url}" type="audio/mpeg">
      Trình duyệt không hỗ trợ phát âm thanh.
    </audio>
  `;
}

    if (type === "mp4") {
      return `
        <video controls preload="metadata" src="${safeURL}"></video>
        <a href="${safeURL}" target="_blank" rel="noopener noreferrer">Mở link</a>
      `;
    }

    if (type === "youtube") {
      const embed = getYoutubeEmbed(url);

      return embed
        ? `<iframe src="${escapeHTML(embed)}" title="YouTube preview"
             loading="lazy" allowfullscreen></iframe>`
        : `<a href="${safeURL}" target="_blank" rel="noopener noreferrer">Mở YouTube</a>`;
    }

    return "";
  }

  function renderMediaRow(type, url = "") {
    const container = mediaContainers[type];
    if (!container) return;

    const row = document.createElement("div");
    row.className = "bg-media-row";
    row.dataset.mediaType = type;

    row.innerHTML = `
      <div class="bg-media-input-line">
        <input type="url" class="bg-media-url"
          placeholder="Dán ${mediaLabels[type]}..." value="${escapeHTML(url)}">
        <button type="button" class="bg-remove-media" title="Xóa link">×</button>
      </div>
      <div class="bg-media-preview"></div>
    `;

    container.appendChild(row);

    const input = row.querySelector(".bg-media-url");
    const preview = row.querySelector(".bg-media-preview");

    const updatePreview = () => {
      const value = input.value.trim();

      preview.innerHTML = "";

      if (!value) return;

      try {
        new URL(value);
      } catch {
        preview.textContent = "Đường dẫn chưa hợp lệ";
        return;
      }

      preview.innerHTML = mediaPreviewHTML(type, value);
    };

    listen(input, "input", updatePreview);

    listen(row.querySelector(".bg-remove-media"), "click", () => {
      row.remove();
    });

    updatePreview();
  }

  function collectMedia() {
    const result = {};

    Object.entries(mediaContainers).forEach(([type, container]) => {
      result[type] = [...container.querySelectorAll(".bg-media-url")]
        .map(input => input.value.trim())
        .filter(Boolean);
    });

    return result;
  }

  function setMedia(media) {
    Object.values(mediaContainers).forEach(container => {
      container.innerHTML = "";
    });

    const normalized = normalizeMedia(media);

    Object.entries(normalized).forEach(([type, links]) => {
      links.forEach(url => renderMediaRow(type, url));
    });

    Object.entries(mediaContainers).forEach(([type, container]) => {
      if (!container.children.length) renderMediaRow(type);
    });
  }

  root.querySelectorAll("[data-add-media]").forEach(button => {
    listen(button, "click", () => {
      renderMediaRow(button.dataset.addMedia);
    });
  });

  /* =========================
     WORD HTML SANITIZER
     Giữ định dạng, loại bỏ mã nguy hiểm
  ========================= */

  const allowedTags = new Set([
    "P", "DIV", "SPAN", "BR", "HR",
    "H1", "H2", "H3", "H4", "H5", "H6",
    "B", "STRONG", "I", "EM", "U", "S", "SUB", "SUP",
    "FONT", "MARK", "BLOCKQUOTE", "PRE", "CODE",
    "UL", "OL", "LI",
    "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH", "CAPTION",
    "A", "IMG", "IFRAME",
    "SECTION", "ARTICLE"
  ]);

  const safeStyleProperties = new Set([
    "font-family", "font-size", "font-weight", "font-style",
    "text-decoration", "text-align", "text-indent",
    "color", "background-color",
    "line-height", "letter-spacing",
    "margin", "margin-top", "margin-bottom", "margin-left", "margin-right",
    "padding", "padding-top", "padding-bottom", "padding-left", "padding-right",
    "border", "border-top", "border-bottom", "border-left", "border-right",
    "border-collapse", "border-spacing",
    "width", "height", "max-width", "min-width",
    "vertical-align", "white-space", "list-style-type"
  ]);

  function cleanStyle(styleText) {
    const output = [];

    String(styleText || "").split(";").forEach(rule => {
      const index = rule.indexOf(":");
      if (index < 0) return;

      const property = rule.slice(0, index).trim().toLowerCase();
      const value = rule.slice(index + 1).trim();

      if (!safeStyleProperties.has(property)) return;
      if (/url\s*\(|expression\s*\(|javascript:|@import/i.test(value)) return;

      output.push(`${property}:${value}`);
    });

    return output.join(";");
  }

  

  function sanitizeHTML(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(html || ""), "text/html");

    doc.querySelectorAll("script,style,meta,link,object,embed,form,svg,math").forEach(el => el.remove());

    function cleanNode(node) {
      [...node.childNodes].forEach(child => {
        if (child.nodeType === Node.COMMENT_NODE) {
          child.remove();
          return;
        }

        if (child.nodeType !== Node.ELEMENT_NODE) return;

        const tag = child.tagName.toUpperCase();

        if (!allowedTags.has(tag)) {
          if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED"].includes(tag)) {
            child.remove();
          } else {
            child.replaceWith(...child.childNodes);
          }
          return;
        }

        [...child.attributes].forEach(attribute => {
          const name = attribute.name.toLowerCase();

          if (name.startsWith("on") || name === "srcdoc") {
            child.removeAttribute(attribute.name);
            return;
          }

          if (name === "style") {
            const style = cleanStyle(attribute.value);
            if (style) child.setAttribute("style", style);
            else child.removeAttribute("style");
            return;
          }

          if (name === "href" && tag === "A") {
            const safe = safeHttpURL(attribute.value);
            if (safe) child.setAttribute("href", safe);
            else child.removeAttribute("href");
            return;
          }

          if (name === "src" && ["IMG", "IFRAME"].includes(tag)) {
            const value = attribute.value.trim();

            if (tag === "IMG" && value.startsWith("data:image/")) return;

            const safe = safeHttpURL(value);
            if (safe) child.setAttribute("src", safe);
            else child.removeAttribute("src");
            return;
          }

          const allowedAttributes = [
  	"colspan", "rowspan", "width", "height", "align",
 	 "valign", "border", "cellpadding", "cellspacing",
  	"alt", "title", "target", "rel", "start", "type",
  	"class", "contenteditable", "data-resource-type"
	];

          if (!allowedAttributes.includes(name)) {
            child.removeAttribute(attribute.name);
          }
        });

        if (tag === "A") {
          child.setAttribute("target", "_blank");
          child.setAttribute("rel", "noopener noreferrer");
        }

        if (tag === "IFRAME") {
          child.setAttribute("loading", "lazy");
          child.setAttribute("allowfullscreen", "");
          child.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-forms");
        }

        cleanNode(child);
      });
    }

    cleanNode(doc.body);
    return doc.body.innerHTML;
  }

  /* =========================
     PASTE WORD
  ========================= */

  listen(bgNoiDung, "paste", event => {
    const clipboard = event.clipboardData;
    if (!clipboard) return;

    const html = clipboard.getData("text/html");

    if (html) {
      event.preventDefault();

      const cleaned = sanitizeHTML(html);
      insertHTMLAtCursor(cleaned);
      return;
    }

    const text = clipboard.getData("text/plain");
    if (text) {
      event.preventDefault();

      const paragraphs = text.split(/\r?\n/).map(line =>
        `<p>${escapeHTML(line) || "&nbsp;"}</p>`
      ).join("");

      insertHTMLAtCursor(paragraphs);
    }
  });

  function rememberEditorSelection() {
    const selection = window.getSelection();

    if (!selection || !selection.rangeCount) return;

    const range = selection.getRangeAt(0);

    if (bgNoiDung.contains(range.commonAncestorContainer)) {
      savedRange = range.cloneRange();
    }
  }

  listen(bgNoiDung, "keyup", rememberEditorSelection);
  listen(bgNoiDung, "mouseup", rememberEditorSelection);
  listen(bgNoiDung, "focus", rememberEditorSelection);

  function insertHTMLAtCursor(html) {
    bgNoiDung.focus();

    const selection = window.getSelection();

    if (savedRange) {
      selection.removeAllRanges();
      selection.addRange(savedRange);
    }

    if (!selection || !selection.rangeCount) {
      bgNoiDung.insertAdjacentHTML("beforeend", html);
      return;
    }

    const range = selection.getRangeAt(0);

    if (!bgNoiDung.contains(range.commonAncestorContainer)) {
      bgNoiDung.insertAdjacentHTML("beforeend", html);
      return;
    }

    range.deleteContents();

    const template = document.createElement("template");
    template.innerHTML = html;

    const fragment = template.content;
    const lastNode = fragment.lastChild;

    range.insertNode(fragment);

    if (lastNode) {
      range.setStartAfter(lastNode);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      savedRange = range.cloneRange();
    }
  }

  /* =========================
     CHÈN LINK TÀI LIỆU
  ========================= */

  

  function buildDocumentBlock(title, url) {
    const embed = getDocumentEmbed(url);
    if (!embed) return "";

    const safeTitle = escapeHTML(title || "Tài liệu bài tập");
    const safeUrl = escapeHTML(url);
    const safeEmbed = escapeHTML(embed.src);

    return `
      <div class="bg-baitap-resource" contenteditable="false"
        data-resource-type="${escapeHTML(embed.type)}">
        <div class="bg-baitap-resource-heading">
          <span>📄 ${safeTitle}</span>
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer">Mở tài liệu ↗</a>
        </div>
        <div class="bg-baitap-resource-frame">
          <iframe src="${safeEmbed}" loading="lazy"
            title="${safeTitle}"
            allowfullscreen
            sandbox="allow-scripts allow-same-origin allow-presentation allow-forms">
          </iframe>
        </div>
      </div>
      <p><br></p>
    `;
  }


  /* =========================================
     AI IMPORT WORD - BÀI TẬP
  ========================================= */

  const AI_WORKER_URL =
    "https://englishcommercedn-ai-api.englishcommercedn.workers.dev";

  let aiFileQueue = [];
  let aiFileIndex = -1;
  let aiProcessing = false;
  let mammothPromise = null;

  const aiPanel = document.createElement("section");
  aiPanel.className = "bg-ai-import-panel";
  aiPanel.style.cssText = `
    margin: 0 0 18px;
    padding: 18px;
    border: 1px solid #bfdbfe;
    border-radius: 12px;
    background: #f8fbff;
  `;

  aiPanel.innerHTML = `
    <div style="font-size:15px;font-weight:700;color:#1e40af;margin-bottom:8px">
      ✨ Tải file word (DOCX) vào đây để AI xử lý
    </div>

    <div style="font-size:13px;color:#475569;line-height:1.6;margin-bottom:13px">
      Chọn một hoặc nhiều file Word (.docx). Mỗi file được xử lý riêng.
      AI chỉ nhận diện thông tin, không viết lại nội dung Word.
    </div>

    <input
      type="file"
      class="bg-ai-file-input"
      accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      multiple
      style="display:block;width:100%;max-width:520px;padding:10px;
        border:1px dashed #93c5fd;border-radius:8px;background:#fff;
        font-size:13px;box-sizing:border-box"
    >

    <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:12px">
      <button type="button" class="bg-ai-process"
        style="border:0;border-radius:8px;padding:10px 16px;
        background:#2563eb;color:#fff;font-weight:700;cursor:pointer">
        ✨ AI xử lý
      </button>

      <button type="button" class="bg-ai-next" hidden
        style="border:0;border-radius:8px;padding:10px 16px;
        background:#059669;color:#fff;font-weight:700;cursor:pointer">
        Nạp file tiếp theo →
      </button>
    </div>

    <div class="bg-ai-status" role="status" aria-live="polite"
      style="margin-top:12px;font-size:13px;color:#475569;
      line-height:1.6;white-space:pre-line">
      Chưa chọn file Word.
    </div>
  `;

  const bgAiFileInput = aiPanel.querySelector(".bg-ai-file-input");
  const bgAiProcess = aiPanel.querySelector(".bg-ai-process");
  const bgAiNext = aiPanel.querySelector(".bg-ai-next");
  const bgAiStatus = aiPanel.querySelector(".bg-ai-status");

  const bgEditorPanel = root.querySelector(".bg-editor-panel");

  if (bgEditorPanel) {
    bgEditorPanel.insertAdjacentElement("beforebegin", aiPanel);
  }

  function setAIStatus(message, type = "normal") {
    bgAiStatus.textContent = message;

    const colors = {
      normal: "#475569",
      success: "#047857",
      error: "#b91c1c",
      warning: "#b45309"
    };

    bgAiStatus.style.color = colors[type] || colors.normal;
  }

  async function loadMammoth() {
    if (window.mammoth) return window.mammoth;

    if (!mammothPromise) {
      mammothPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");

        script.src =
          "https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js";

        script.async = true;

        script.onload = () => {
          if (window.mammoth) {
            resolve(window.mammoth);
          } else {
            reject(new Error("Không khởi tạo được thư viện đọc Word."));
          }
        };

        script.onerror = () => {
          mammothPromise = null;
          reject(new Error("Không tải được thư viện đọc Word."));
        };

        document.head.appendChild(script);
      });
    }

    return mammothPromise;
  }

  function normalizeAILabel(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  }

  function findUniqueCatalogOption(select, aiValue) {
    if (!aiValue) return "";

    const target = normalizeAILabel(aiValue);
    if (!target) return "";

    const matches = [...select.options].filter(option =>
      option.value &&
      normalizeAILabel(option.textContent) === target
    );

    return matches.length === 1 ? matches[0].value : "";
  }

  function normalizeAIDate(value) {
    if (!value) return "";

    const text = String(value).trim();
    let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      const date = new Date(year, month - 1, day);

      if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day
      ) return "";

      return [
        String(year).padStart(4, "0"),
        String(month).padStart(2, "0"),
        String(day).padStart(2, "0")
      ].join("-");
    }

    match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (!match) return "";

    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    const date = new Date(year, month - 1, day);

    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) return "";

    return [
      String(year).padStart(4, "0"),
      String(month).padStart(2, "0"),
      String(day).padStart(2, "0")
    ].join("-");
  }

  function hasCurrentBaiTapContent() {
    const media = collectMedia();

    return Boolean(
      editingId ||
      bgTenBai.value.trim() ||
      bgNgay.value ||
      bgNoiDung.innerHTML.trim() ||
      bgMonHoc.value ||
      bgLop.value ||
      media.mp3.length ||
      media.mp4.length ||
      media.youtube.length
    );
  }

  async function requestAIExtraction(documentText) {
    const currentUser = auth.currentUser;

    if (!currentUser) {
      throw new Error("Phiên đăng nhập đã hết. Anh vui lòng đăng nhập lại.");
    }

    const token = await currentUser.getIdToken();

const response = await fetch(`${AI_WORKER_URL}/extract-assignment`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${token}`
      },
      body: JSON.stringify({ text: documentText })
    });

    let result;

    try {
      result = await response.json();
    } catch {
      throw new Error(
        `Worker trả về dữ liệu không hợp lệ. HTTP ${response.status}.`
      );
    }

    if (!response.ok || !result.success) {
      throw new Error(
        result.error ||
        `Không thể trích xuất thông tin. HTTP ${response.status}.`
      );
    }

    return result.data || {};
  }

  // Đọc và phân loại các link media theo nhãn trong Word.
  function extractBaiTapResources(html) {
    const doc = new DOMParser().parseFromString(
      String(html || ""),
      "text/html"
    );

    const result = {
      mp3: [],
      mp4: [],
      youtube: [],
      documents: []
    };

    const seen = {
      mp3: new Set(),
      mp4: new Set(),
      youtube: new Set(),
      documents: new Set()
    };

    let activeType = "";

    function addURL(type, url) {
      const safe = safeHttpURL(url);

      if (!safe || seen[type].has(safe)) return;

      seen[type].add(safe);
      result[type].push(safe);
    }

    function getURLs(element) {
      const urls = [];

      element.querySelectorAll("a[href]").forEach(anchor => {
        const href = safeHttpURL(anchor.getAttribute("href"));
        if (href) urls.push(href);
      });

      const matches =
        (element.textContent || "").match(/https?:\/\/[^\s<>"']+/gi) || [];

      matches.forEach(url => {
        const safe = safeHttpURL(url.replace(/[),.;]+$/g, ""));
        if (safe) urls.push(safe);
      });

      return [...new Set(urls)];
    }

    const blocks = [
      ...doc.body.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6, tr")
    ];

    blocks.forEach(block => {
      const text = (block.textContent || "")
        .replace(/\s+/g, " ")
        .trim();

      const normalized = text.toLowerCase();

      if (/^(?:tài liệu\s*)?mp3\b/i.test(normalized)) {
        activeType = "mp3";
      } else if (/^(?:video\s*)?mp4\b/i.test(normalized)) {
        activeType = "mp4";
      } else if (/^(?:video\s*)?youtube\b/i.test(normalized)) {
        activeType = "youtube";
      } else if (
        /^(?:tên bài tập|tên bài|ngày bài tập|ngày giao|môn học|lớp học|lớp)\s*:/i.test(text)
      ) {
        activeType = "";
      }

      const urls = getURLs(block);

      urls.forEach(url => {
        if (activeType) {
          addURL(activeType, url);
          return;
        }

        try {
          const host = new URL(url).hostname.toLowerCase();

          if (
            host === "drive.google.com" ||
            host.endsWith(".drive.google.com") ||
            host === "docs.google.com" ||
            host === "fliphtml5.com" ||
            host.endsWith(".fliphtml5.com") ||
            host === "flipbookpdf.net" ||
            host.endsWith(".flipbookpdf.net")
          ) {
            addURL("documents", url);
          }
        } catch {}
      });

      if (activeType) {
        const remainingText = text
          .replace(/https?:\/\/[^\s<>"']+/gi, "")
          .replace(/[\s()[\]{}.,;:]+/g, "");

        if (remainingText && !urls.length) {
          activeType = "";
        }
      }
    });

    return result;
  }

// Chỉ lấy phần HTML nằm sau nhãn "Nội dung bài tập".
// Nếu không tìm thấy nhãn, giữ nguyên tài liệu để không tự ý làm mất nội dung.
function extractBaiTapContentHTML(html) {
  const doc = new DOMParser().parseFromString(
    String(html || ""),
    "text/html"
  );

  const normalize = value => String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  const marker = [...doc.body.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li")]
    .find(element => normalize(element.textContent) === "noi dung bai tap");

  if (!marker) {
    return { html: doc.body.innerHTML, found: false };
  }

  const range = doc.createRange();
  range.setStartAfter(marker);
  range.setEndAfter(doc.body.lastChild);

  const wrapper = doc.createElement("div");
  wrapper.appendChild(range.cloneContents());

  return { html: wrapper.innerHTML, found: true };
}

  // Chuyển link tài liệu trong Word thành khung nhúng của Bài tập.
  function insertBaiTapDocumentBlocks(html) {
    const doc = new DOMParser().parseFromString(
      String(html || ""),
      "text/html"
    );

    const anchors = [...doc.body.querySelectorAll("a[href]")];

    anchors.forEach(anchor => {
      const url = safeHttpURL(anchor.getAttribute("href"));
      if (!url) return;

      let host = "";

      try {
        host = new URL(url).hostname.toLowerCase();
      } catch {
        return;
      }

      const isDocument =
        host === "drive.google.com" ||
        host.endsWith(".drive.google.com") ||
        host === "docs.google.com" ||
        host.endsWith(".docs.google.com") ||
        host === "fliphtml5.com" ||
        host.endsWith(".fliphtml5.com") ||
        host === "flipbookpdf.net" ||
        host.endsWith(".flipbookpdf.net");

      if (!isDocument) return;

      const blockHTML = buildDocumentBlock(
        anchor.textContent.trim() || "Tài liệu bài tập",
        url
      );

      if (!blockHTML) return;

      const template = doc.createElement("template");
      template.innerHTML = blockHTML;
      anchor.replaceWith(template.content);
    });

    return doc.body.innerHTML;
  }

  async function processOneBaiTapWordFile(file) {
    if (!file) throw new Error("Không tìm thấy file Word.");

    if (!/\.docx$/i.test(file.name)) {
      throw new Error(`File "${file.name}" không phải định dạng .docx.`);
    }

    if (file.size > 20 * 1024 * 1024) {
      throw new Error(`File "${file.name}" vượt quá giới hạn 20 MB.`);
    }

    const mammoth = await loadMammoth();
    if (destroyed) return;

    setAIStatus(`Đang đọc file: ${file.name}\nVui lòng chờ...`);

    const arrayBuffer = await file.arrayBuffer();

    const htmlResult = await mammoth.convertToHtml({ arrayBuffer });
    const textResult = await mammoth.extractRawText({ arrayBuffer });

    const documentText = String(textResult.value || "").trim();

    if (!documentText) {
      throw new Error(`Không đọc được nội dung văn bản trong "${file.name}".`);
    }

    if (documentText.length > 100000) {
      throw new Error(
        `File "${file.name}" vượt giới hạn 100.000 ký tự của API.`
      );
    }

    if (destroyed) return;

    setAIStatus(
      `Đã đọc Word: ${file.name}\nĐang gửi thông tin nhận diện đến AI...`
    );

    const aiData = await requestAIExtraction(documentText);
    if (destroyed) return;

    // Lấy media giáo viên đã nhập trước khi thay biểu mẫu.
    const manualMedia = collectMedia();

    // HTML lấy trực tiếp từ Word, không dùng AI viết lại.
const wordHTML = htmlResult.value || "";

// Lấy các đường dẫn media từ toàn bộ tài liệu Word.
const wordResources = extractBaiTapResources(wordHTML);

// Chỉ lấy phần nội dung nằm sau nhãn "Nội dung bài tập".
const extractedContent = extractBaiTapContentHTML(wordHTML);

// Chuyển các link tài liệu trong phần nội dung thành khung nhúng.
const contentHTML = insertBaiTapDocumentBlocks(extractedContent.html);

clearForm();

bgNoiDung.innerHTML = sanitizeHTML(contentHTML);

    const mergeLinks = (manual, imported) => [
      ...new Set([...(manual || []), ...(imported || [])])
    ];

    setMedia({
      mp3: mergeLinks(manualMedia.mp3, wordResources.mp3),
      mp4: mergeLinks(manualMedia.mp4, wordResources.mp4),
      youtube: mergeLinks(manualMedia.youtube, wordResources.youtube)
    });

    bgTenBai.value =
      typeof aiData.title === "string" ? aiData.title : "";

    const subjectId = findUniqueCatalogOption(bgMonHoc, aiData.subject);
    bgMonHoc.value = subjectId;

    const classId = findUniqueCatalogOption(bgLop, aiData.className);
    bgLop.value = classId;

    bgNgay.value = normalizeAIDate(aiData.date);

    const missing = [];

    if (!bgTenBai.value.trim()) missing.push("Tên bài tập");

    if (!subjectId) {
      missing.push(
        aiData.subject
          ? `Môn học không khớp duy nhất: ${aiData.subject}`
          : "Môn học"
      );
    }

    if (!classId) {
      missing.push(
        aiData.className
          ? `Lớp không khớp duy nhất: ${aiData.className}`
          : "Lớp"
      );
    }

    if (!bgNgay.value) missing.push("Ngày bài tập");

    const remaining = aiFileQueue.length - aiFileIndex - 1;

    let status =
      `Đã xử lý: ${file.name}\n` +
      "Nội dung Word gốc đã được đưa vào biểu mẫu.\n" +
      `MP3: ${wordResources.mp3.length} link\n` +
      `MP4: ${wordResources.mp4.length} link\n` +
      `YouTube: ${wordResources.youtube.length} link\n` +
      `Link tài liệu: ${wordResources.documents.length} link\n` +
      `Môn học: ${subjectId ? bgMonHoc.selectedOptions[0].textContent : "Chưa xác định"}\n` +
      `Lớp: ${classId ? bgLop.selectedOptions[0].textContent : "Chưa xác định"}\n` +
      `Ngày: ${bgNgay.value || "Chưa xác định"}\n`;

    if (missing.length) {
      status += `\nCần kiểm tra/bổ sung:\n- ${missing.join("\n- ")}`;
    } else {
      status += "\nĐã nhận diện đủ thông tin.";
    }
    
    if (!extractedContent.found) {
    status += "\n\nLưu ý: Không tìm thấy nhãn 'Nội dung bài tập'; hệ thống giữ nguyên toàn bộ HTML Word trong ô nội dung để tránh tự ý loại bỏ dữ liệu. Anh vui lòng kiểm tra lại.";
    }
    status += "\n\nVui lòng kiểm tra nội dung trước khi nhấn Thêm/Lưu.";

    if (remaining > 0) {
      status += `\n\nCòn ${remaining} file Word đang chờ xử lý.`;
    }

    setAIStatus(status, missing.length ? "warning" : "success");

    bgAiNext.hidden = remaining <= 0;
    bgAiNext.disabled = false;

    root.querySelector(".bg-editor-panel")?.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  async function processCurrentBaiTapAIFile() {
    if (aiProcessing) return;

    const file = aiFileQueue[aiFileIndex];
    if (!file) return;

    if (hasCurrentBaiTapContent()) {
      const confirmed = window.confirm(
        "Biểu mẫu bài tập hiện tại đang có nội dung.\n\n" +
        "Nếu tiếp tục, nội dung biểu mẫu sẽ được thay bằng tài liệu Word mới.\n\n" +
        "Anh đã lưu bài tập hiện tại và muốn tiếp tục chưa?"
      );

      if (!confirmed) return;
    }

    aiProcessing = true;
    bgAiProcess.disabled = true;
    bgAiNext.disabled = true;
    bgAiProcess.textContent = "Đang xử lý...";
    bgAiNext.hidden = true;

    try {
      await processOneBaiTapWordFile(file);
    } catch (error) {
      console.error("AI Bài tập Word import error:", error);

      setAIStatus(
        `Không xử lý được file: ${file.name}\n${error.message}\n\n` +
        "Anh có thể thử lại hoặc chuyển sang file tiếp theo.",
        "error"
      );

      bgAiNext.hidden = aiFileIndex >= aiFileQueue.length - 1;
    } finally {
      aiProcessing = false;
      bgAiProcess.disabled = false;
      bgAiNext.disabled = false;
      bgAiProcess.textContent = "✨ Xử lý lại file hiện tại";
    }
  }

  listen(bgAiProcess, "click", async () => {
    const files = [...(bgAiFileInput.files || [])];

    if (!files.length) {
      setAIStatus("Anh vui lòng chọn ít nhất một file Word (.docx).", "warning");
      return;
    }

    aiFileQueue = files;
    aiFileIndex = 0;

    await processCurrentBaiTapAIFile();
  });

  listen(bgAiNext, "click", async () => {
    if (aiProcessing) return;

    if (aiFileIndex >= aiFileQueue.length - 1) {
      bgAiNext.hidden = true;
      return;
    }

    aiFileIndex++;
    await processCurrentBaiTapAIFile();
  });


  function openLinkModal() {
    rememberEditorSelection();
    linkTitle.value = "";
    linkUrl.value = "";
    linkModal.hidden = false;
    linkUrl.focus();
  }

  function closeLinkModal() {
    linkModal.hidden = true;
  }

  listen($("#bgInsertLink"), "click", openLinkModal);

  root.querySelectorAll("[data-close-modal]").forEach(button => {
    listen(button, "click", closeLinkModal);
  });

  listen($("#bgConfirmLink"), "click", () => {
    const url = linkUrl.value.trim();
    const title = linkTitle.value.trim();

    if (!url) {
      showToast("Anh chưa nhập đường dẫn tài liệu", "error");
      linkUrl.focus();
      return;
    }

    const safeUrl = safeHttpURL(url);

    if (!safeUrl) {
      showToast("Đường dẫn không hợp lệ", "error");
      return;
    }

    const html = buildDocumentBlock(title, safeUrl);

    if (!html) {
      showToast("Không nhận diện được đường dẫn", "error");
      return;
    }

    insertHTMLAtCursor(html);
    closeLinkModal();
    showToast("Đã chèn tài liệu vào nội dung");
  });

  /* =========================
     PREVIEW
  ========================= */

  function previewMediaHTML(media) {
    const normalized = normalizeMedia(media);
    let html = "";
    
	normalized.mp3.forEach(url => {
  	html += `
    	<div class="bg-preview-media-item">
      	${mediaPreviewHTML("mp3", url)}
    	</div>
	  `;
	});


    normalized.mp4.forEach(url => {
      html += `
        <div class="bg-preview-media-item">
          <video controls preload="metadata" src="${escapeHTML(url)}"></video>
        </div>
      `;
    });

    normalized.youtube.forEach(url => {
      const embed = getYoutubeEmbed(url);

      if (embed) {
        html += `
          <div class="bg-preview-media-item">
            <iframe src="${escapeHTML(embed)}" loading="lazy" allowfullscreen></iframe>
          </div>
        `;
      }
    });

    return html;
  }

  function openPreview() {
    const title = bgTenBai.value.trim() || "Bài tập chưa đặt tên";
    const subject = bgMonHoc.selectedOptions[0]?.textContent || "";
    const className = bgLop.selectedOptions[0]?.textContent || "";
    const date = bgNgay.value || "";

    $("#bgPreviewTitle").textContent = title;
    $("#bgPreviewMeta").textContent =
      `Môn học: ${subject}  |  Lớp: ${className}  |  Ngày: ${date}`;

    const content = sanitizeHTML(bgNoiDung.innerHTML);

    $("#bgPreviewContent").innerHTML =
      previewMediaHTML(collectMedia()) + content;

    previewModal.hidden = false;
    document.body.classList.add("bg-preview-open");
  }
function closePreview() {
    closeMediaPreview(previewModal);
  }

  listen($("#bgPreview"), "click", openPreview);
  listen($("#bgClosePreview"), "click", closePreview);

  listen(previewModal, "click", event => {
    if (event.target === previewModal) closePreview();
  });

  listen(document, "keydown", event => {
    if (event.key === "Escape" && !previewModal.hidden) {
      closePreview();
    }
  });

  /* =========================
     COLLECT DATA
  ========================= */

  function collectData() {
    const subjectId = bgMonHoc.value;
    const classId = bgLop.value;
    const title = bgTenBai.value.trim();

    if (!subjectId || !classId || !title) {
      showToast("Vui lòng chọn môn học, lớp và nhập tên bài tập", "error");
      return null;
    }

    return {
      subjectId,
      classId,
      title,
      ngay: bgNgay.value || "",
      content_html: sanitizeHTML(bgNoiDung.innerHTML),
      media: collectMedia(),
      created_at: editingId
        ? baitapCache[editingId]?.created_at || Date.now()
        : Date.now(),
      updated_at: Date.now()
    };
  }

  /* =========================
     RESET FORM
  ========================= */

  function clearForm() {
    editingId = null;

    bgId.textContent = "Tự động";
    bgTenBai.value = "";
    bgNgay.value = "";
    bgNoiDung.innerHTML = "";

    bgMonHoc.value = "";
    bgLop.value = "";

    setMedia({});

    bgAdd.hidden = false;
    bgSave.hidden = true;
    bgCancel.hidden = true;

    root.querySelector(".bg-editor-panel")?.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  listen(bgCancel, "click", clearForm);

  /* =========================
     ADD
  ========================= */

  listen(bgAdd, "click", async () => {
    const data = collectData();
    if (!data) return;

    bgAdd.disabled = true;

    try {
      const newRef = push(ref(db, baitapPath));
      const id = newRef.key;

      await writeNode(`${baitapPath}/${id}`, data);

      showToast("Đã thêm bài tập thành công");
      clearForm();
      await loadList();
    } catch (error) {
      console.error("Lỗi thêm bài tập:", error);
      showToast("Không thể thêm bài tập", "error");
    } finally {
      bgAdd.disabled = false;
    }
  });

  /* =========================
     SAVE
  ========================= */

  listen(bgSave, "click", async () => {
    if (!editingId) return;

    const data = collectData();
    if (!data) return;

    bgSave.disabled = true;

    try {
      await writeNode(`${baitapPath}/${editingId}`, data);

      showToast("Đã cập nhật bài tập");
      clearForm();
      await loadList();
    } catch (error) {
      console.error("Lỗi lưu bài tập:", error);
      showToast("Không thể lưu bài tập", "error");
    } finally {
      bgSave.disabled = false;
    }
  });

  /* =========================
     LOAD LIST
  ========================= */

  async function loadList() {
    try {
      const data = await readNode(baitapPath);

      if (destroyed) return;

      baitapCache = data || {};
      bgList.innerHTML = "";

      const entries = Object.entries(baitapCache).sort((a, b) => {
        const timeA = a[1]?.updated_at || a[1]?.created_at || 0;
        const timeB = b[1]?.updated_at || b[1]?.created_at || 0;
        return timeB - timeA;
      });

      bgCount.textContent = `${entries.length} bài tập`;

      if (!entries.length) {
        bgList.innerHTML = `
          <tr><td colspan="6" class="bg-empty">
            Chưa có bài tập nào
          </td></tr>
        `;
        return;
      }

      entries.forEach(([id, item], index) => {
        const row = document.createElement("tr");

        row.innerHTML = `
          <td>${index + 1}</td>
          <td class="bg-baitap-title">${escapeHTML(item.title || "Chưa có tên")}</td>
          <td>${escapeHTML(bgMonHoc.querySelector(`option[value="${CSS.escape(item.subjectId || "")}"]`)?.textContent || item.subjectId || "")}</td>
          <td>${escapeHTML(bgLop.querySelector(`option[value="${CSS.escape(item.classId || "")}"]`)?.textContent || item.classId || "")}</td>
          <td>${escapeHTML(item.ngay || "")}</td>
          <td>
            <div class="bg-row-actions">
              <button type="button" class="bg-edit-row" data-edit="${escapeHTML(id)}">✏️ Sửa</button>
              <button type="button" class="bg-delete-row" data-delete="${escapeHTML(id)}">🗑️ Xóa</button>
            </div>
          </td>
        `;

        bgList.appendChild(row);
      });

    } catch (error) {
      console.error("Lỗi tải danh sách bài tập:", error);
      bgList.innerHTML = `
        <tr><td colspan="6" class="bg-empty">
          Không thể tải danh sách bài tập
        </td></tr>
      `;
      bgCount.textContent = "Lỗi tải dữ liệu";
    }
  }

  /* =========================
     EDIT
  ========================= */

  async function editLesson(id) {
    const data = baitapCache[id];
    if (!data) return;

    editingId = id;

    bgId.textContent = id;
    bgMonHoc.value = data.subjectId || "";
    bgLop.value = data.classId || "";
    bgTenBai.value = data.title || "";
    bgNgay.value = data.ngay || "";

    bgNoiDung.innerHTML = sanitizeHTML(data.content_html || "");

    setMedia(data.media || {});

    bgAdd.hidden = true;
    bgSave.hidden = false;
    bgCancel.hidden = false;

    root.querySelector(".bg-page-header")?.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  /* =========================
     DELETE
  ========================= */

  async function deleteLesson(id) {
    const item = baitapCache[id];
    if (!item) return;

    if (!window.confirm(`Anh có chắc muốn xóa bài tập "${item.title || ""}"?`)) {
      return;
    }

    try {
      await deleteNode(`${baitapPath}/${id}`);

      if (editingId === id) clearForm();

      showToast("Đã xóa bài tập");
      await loadList();
    } catch (error) {
      console.error("Lỗi xóa bài tập:", error);
      showToast("Không thể xóa bài tập", "error");
    }
  }

  listen(bgList, "click", event => {
    const editButton = event.target.closest("[data-edit]");
    const deleteButton = event.target.closest("[data-delete]");

    if (editButton) editLesson(editButton.dataset.edit);
    if (deleteButton) deleteLesson(deleteButton.dataset.delete);
  });

  /* =========================
     INIT
  ========================= */

  try {
    await loadCatalogs();

    if (destroyed) return () => {};

    setMedia({});
    await loadList();
  } catch (error) {
    console.error("Lỗi khởi tạo bài tập:", error);
    showToast("Không thể khởi tạo mục bài tập", "error");
  }

  return () => {
    destroyed = true;
    clearTimeout(toastTimer);
    document.body.classList.remove("bg-preview-open");
    cleanups.forEach(cleanup => cleanup());
  };
}

