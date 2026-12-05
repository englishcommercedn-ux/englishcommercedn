
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get, set, remove, push} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { getDocumentEmbed, getDriveAudioPreviewUrl, getYoutubeEmbed, safeHttpURL, closeMediaPreview } from "./teacher-media-utils.js";

export async function initBaiGiang(container) {
  const root = container.matches?.("[data-teacher-baigiang]")
    ? container
    : container.querySelector("[data-teacher-baigiang]");

  if (!root) return () => {};

  let destroyed = false;
  let editingId = null;
  let toastTimer = null;
  let savedRange = null;
  let lessonCache = {};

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


  /* =========================================
     AI IMPORT WORD - BÀI GIẢNG
     Mỗi file Word = một bài giảng riêng
  ========================================= */

  const AI_WORKER_URL =
    "https://englishcommercedn-ai-api.englishcommercedn.workers.dev";

  let aiFileQueue = [];
  let aiFileIndex = -1;
  let aiProcessing = false;
  let mammothPromise = null;

  // Tạo giao diện nhập Word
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
    <div style="display:flex;align-items:center;gap:9px;margin-bottom:8px">
      <strong style="font-size:15px;color:#1e40af">
        ✨ Tải file word (DOCX) vào đây để AI xử lý
      </strong>
    </div>

    <div style="font-size:13px;color:#475569;line-height:1.6;margin-bottom:13px">
      Chọn một hoặc nhiều file Word (.docx). Mỗi file sẽ được xử lý
      độc lập thành một bài giảng. AI chỉ nhận diện thông tin,
      không viết lại nội dung tài liệu.
    </div>

    <input
      type="file"
      class="bg-ai-file-input"
      accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      multiple
      style="
        display:block;
        width:100%;
        max-width:520px;
        padding:10px;
        border:1px dashed #93c5fd;
        border-radius:8px;
        background:#fff;
        font-size:13px;
        box-sizing:border-box;
      "
    >

    <div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:12px">
      <button
        type="button"
        class="bg-ai-process"
        style="
          border:0;
          border-radius:8px;
          padding:10px 16px;
          background:#2563eb;
          color:#fff;
          font-weight:700;
          cursor:pointer;
        "
      >
        ✨ AI xử lý
      </button>

      <button
        type="button"
        class="bg-ai-next"
        hidden
        style="
          border:0;
          border-radius:8px;
          padding:10px 16px;
          background:#059669;
          color:#fff;
          font-weight:700;
          cursor:pointer;
        "
      >
        Nạp file tiếp theo →
      </button>
    </div>

    <div
      class="bg-ai-status"
      role="status"
      aria-live="polite"
      style="
        margin-top:12px;
        font-size:13px;
        color:#475569;
        line-height:1.6;
        white-space:pre-line;
      "
    >
      Chưa chọn file Word.
    </div>
  `;

  const bgAiFileInput = aiPanel.querySelector(".bg-ai-file-input");
  const bgAiProcess = aiPanel.querySelector(".bg-ai-process");
  const bgAiNext = aiPanel.querySelector(".bg-ai-next");
  const bgAiStatus = aiPanel.querySelector(".bg-ai-status");

  // Đặt khu vực AI phía trên biểu mẫu bài giảng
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

  // Tải Mammoth để đọc DOCX ngay trên trình duyệt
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
            reject(
              new Error("Không khởi tạo được thư viện đọc Word.")
            );
          }
        };

        script.onerror = () => {
          mammothPromise = null;
          reject(
            new Error("Không tải được thư viện đọc Word. Kiểm tra kết nối mạng.")
          );
        };

        document.head.appendChild(script);
      });
    }

    return mammothPromise;
  }

  let jszipPromise = null;

  // Tải JSZip để đọc trực tiếp WordprocessingML trong file DOCX.
  async function loadJSZip() {
    if (window.JSZip) return window.JSZip;

    if (!jszipPromise) {
      jszipPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
        script.async = true;

        script.onload = () => window.JSZip
          ? resolve(window.JSZip)
          : reject(new Error("Không khởi tạo được thư viện đọc cấu trúc Word."));

        script.onerror = () => {
          jszipPromise = null;
          reject(new Error("Không tải được thư viện đọc cấu trúc Word."));
        };

        document.head.appendChild(script);
      });
    }

    return jszipPromise;
  }

  function normalizeWordText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  // Bọc một đoạn ký tự trong HTML mà không thay đổi nội dung văn bản.
  function wrapTextRange(paragraph, start, length, styleText) {
    if (!length || !styleText) return false;

    const walker = document.createTreeWalker(
      paragraph,
      NodeFilter.SHOW_TEXT
    );

    const nodes = [];
    let fullText = "";
    let node;

    while ((node = walker.nextNode())) {
      nodes.push({
        node,
        start: fullText.length,
        end: fullText.length + node.nodeValue.length
      });

      fullText += node.nodeValue;
    }

    const end = start + length;

    const first = nodes.find(
      item => start >= item.start && start < item.end
    );

    const last = nodes.find(
      item => end > item.start && end <= item.end
    );

    if (!first || !last) return false;

    const range = document.createRange();

    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);

    const span = document.createElement("span");
    span.setAttribute("style", styleText);

    try {
      span.appendChild(range.extractContents());
      range.insertNode(span);
      return true;
    } catch (error) {
      console.warn(
        "Không thể áp dụng định dạng cho một đoạn Word:",
        error
      );

      return false;
    }
  }

  // Khôi phục căn lề và định dạng từng đoạn/run từ XML gốc của Word.
  


async function restoreWordFormatting(arrayBuffer, html) {
  try {
    const JSZip = await loadJSZip();
    const zip = await JSZip.loadAsync(arrayBuffer);

    const documentFile = zip.file("word/document.xml");
    if (!documentFile) return html;

    const documentXml = await documentFile.async("string");

    const xml = new DOMParser().parseFromString(
      documentXml,
      "application/xml"
    );

    if (xml.querySelector("parsererror")) return html;

    const wordNs =
      "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

    // Đọc styles.xml để khôi phục cả định dạng được kế thừa.
    let stylesXml = null;
    const stylesFile = zip.file("word/styles.xml");

    if (stylesFile) {
      const stylesText = await stylesFile.async("string");

      stylesXml = new DOMParser().parseFromString(
        stylesText,
        "application/xml"
      );

      if (stylesXml.querySelector("parsererror")) {
        stylesXml = null;
      }
    }

    function getChildren(element, localName) {
      if (!element) return [];

      return [...element.children].filter(
        child => child.localName === localName
      );
    }

    function getChild(element, localName) {
      return getChildren(element, localName)[0] || null;
    }

    function getWordValue(element) {
      return element?.getAttributeNS(wordNs, "val") || "";
    }

    // Lập danh sách style theo styleId.
    const styleMap = new Map();

    if (stylesXml) {
      const styleElements = [
        ...stylesXml.getElementsByTagNameNS(wordNs, "style")
      ];

      for (const style of styleElements) {
        const styleId = style.getAttributeNS(wordNs, "styleId");

        if (styleId) {
          styleMap.set(styleId, style);
        }
      }
    }

    // Lấy chuỗi style kế thừa từ style hiện tại đến basedOn.
    function getStyleChain(styleId) {
      const result = [];
      const visited = new Set();

      let currentId = styleId;

      while (currentId && !visited.has(currentId)) {
        visited.add(currentId);

        const style = styleMap.get(currentId);
        if (!style) break;

        result.push(style);

        const basedOn = getChild(style, "basedOn");
        currentId = getWordValue(basedOn);
      }

      return result;
    }

    // Lấy styleId của đoạn Word.
    function getParagraphStyleId(wordParagraph) {
      const pPr = getChild(wordParagraph, "pPr");
      const pStyle = getChild(pPr, "pStyle");

      return getWordValue(pStyle);
    }

    // Lấy styleId của run.
    function getRunStyleId(run) {
      const rPr = getChild(run, "rPr");
      const rStyle = getChild(rPr, "rStyle");

      return getWordValue(rStyle);
    }

    // Tìm thuộc tính trong chuỗi style.
    function findStyleProperty(chain, propertyName, propertyGroup) {
      for (const style of chain) {
        const group = getChild(style, propertyGroup);
        const property = getChild(group, propertyName);

        if (property) return property;
      }

      return null;
    }

    // Đọc thuộc tính định dạng run từ docDefaults.
    function getDefaultRunProperty(propertyName) {
      if (!stylesXml) return null;

      const defaults = getChild(
        stylesXml.documentElement,
        "docDefaults"
      );

      const rPrDefault = getChild(defaults, "rPrDefault");
      const rPr = getChild(rPrDefault, "rPr");

      return getChild(rPr, propertyName);
    }

    // Đọc căn lề mặc định từ docDefaults.
    function getDefaultParagraphAlignment() {
      if (!stylesXml) return "";

      const defaults = getChild(
        stylesXml.documentElement,
        "docDefaults"
      );

      const pPrDefault = getChild(defaults, "pPrDefault");
      const pPr = getChild(pPrDefault, "pPr");
      const jc = getChild(pPr, "jc");

      return getWordValue(jc);
    }

    const wordParagraphs = [
      ...xml.getElementsByTagNameNS(wordNs, "p")
    ];

    const htmlDoc = new DOMParser().parseFromString(
      String(html || ""),
      "text/html"
    );

    // Mammoth chuyển nhiều đoạn Word dạng danh sách thành <li>.
    const htmlParagraphs = [
      ...htmlDoc.body.querySelectorAll(
        "p, h1, h2, h3, h4, h5, h6, li"
      )
    ];

    // Chuẩn hóa văn bản và lưu vị trí ký tự gốc.
    function normalizeWithMap(value) {
      const source = String(value || "");
      let normalized = "";
      const map = [];

      let pendingSpace = -1;

      for (let i = 0; i < source.length; i++) {
        const char = source[i];

        if (/\s/.test(char) || char === "\u00A0") {
          if (normalized.length && pendingSpace < 0) {
            pendingSpace = i;
          }

          continue;
        }

        if (pendingSpace >= 0) {
          normalized += " ";
          map.push(pendingSpace);
          pendingSpace = -1;
        }

        normalized += char;
        map.push(i);
      }

      return { normalized, map };
    }

    const alignMap = {
      left: "left",
      center: "center",
      right: "right",
      both: "justify",
      distribute: "justify"
    };

    let htmlIndex = 0;
    let matchedCount = 0;
    let formattedRunCount = 0;
    let alignedParagraphCount = 0;

    for (const wordParagraph of wordParagraphs) {
      const wordText = [
        ...wordParagraph.getElementsByTagNameNS(wordNs, "t")
      ]
        .map(item => item.textContent || "")
        .join("");

      const expected = normalizeWithMap(wordText).normalized;

      if (!expected) continue;

      // Ghép đoạn Word với phần tử HTML theo thứ tự xuất hiện.
      let matched = null;
      let matchedAt = -1;

      for (let i = htmlIndex; i < htmlParagraphs.length; i++) {
        const candidate = normalizeWithMap(
          htmlParagraphs[i].textContent
        ).normalized;

        if (candidate === expected) {
          matched = htmlParagraphs[i];
          matchedAt = i;
          break;
        }
      }

      if (!matched) continue;

      htmlIndex = matchedAt + 1;
      matchedCount++;

      const pPr = getChild(wordParagraph, "pPr");
      const paragraphStyleId = getParagraphStyleId(wordParagraph);
      const paragraphStyleChain = getStyleChain(paragraphStyleId);

      // Khôi phục căn lề: trực tiếp -> style kế thừa -> mặc định.
      const directJc = getChild(pPr, "jc");

      let alignment = getWordValue(directJc);

      if (!alignment) {
        const inheritedJc = findStyleProperty(
          paragraphStyleChain,
          "jc",
          "pPr"
        );

        alignment = getWordValue(inheritedJc);
      }

      if (!alignment) {
        alignment = getDefaultParagraphAlignment();
      }

      if (alignMap[alignment]) {
        matched.style.textAlign = alignMap[alignment];
        alignedParagraphCount++;
      }

      // Đọc định dạng mặc định của paragraph mark trong pPr/rPr.
      const paragraphRunProperties = getChild(pPr, "rPr");

      const paragraphColor = getChild(
        paragraphRunProperties,
        "color"
      );

      const paragraphUnderline = getChild(
        paragraphRunProperties,
        "u"
      );

      // Lấy bản đồ ký tự trong HTML.
      let htmlText = normalizeWithMap(matched.textContent);

      const runs = [
        ...wordParagraph.getElementsByTagNameNS(wordNs, "r")
      ];

      let searchFrom = 0;

      for (const run of runs) {
        const runText = [
          ...run.getElementsByTagNameNS(wordNs, "t")
        ]
          .map(item => item.textContent || "")
          .join("");

        if (!runText) continue;

        const directRPr = getChild(run, "rPr");
        const characterStyleId = getRunStyleId(run);
        const characterStyleChain = getStyleChain(characterStyleId);

        // Thứ tự ưu tiên:
        // run trực tiếp -> character style -> paragraph style
        // -> định dạng paragraph mark -> docDefaults.
        function resolveRunProperty(propertyName) {
          const direct = getChild(directRPr, propertyName);
          if (direct) return direct;

          const characterProperty = findStyleProperty(
            characterStyleChain,
            propertyName,
            "rPr"
          );

          if (characterProperty) return characterProperty;

          const paragraphProperty = findStyleProperty(
            paragraphStyleChain,
            propertyName,
            "rPr"
          );

          if (paragraphProperty) return paragraphProperty;

          if (propertyName === "color" && paragraphColor) {
            return paragraphColor;
          }

          if (
            propertyName === "u" &&
            paragraphUnderline
          ) {
            return paragraphUnderline;
          }

          return getDefaultRunProperty(propertyName);
        }

        const colorNode = resolveRunProperty("color");
        const underlineNode = resolveRunProperty("u");

        const color = getWordValue(colorNode);
        const underline = getWordValue(underlineNode);

        const styles = [];

        // Khôi phục màu RGB.
        if (
          color &&
          color.toLowerCase() !== "auto" &&
          /^[0-9A-F]{6}$/i.test(color)
        ) {
          styles.push(`color:#${color}`);
        }

        // Khôi phục gạch chân.
        if (
          underline &&
          !["none", "0", "false"].includes(
            String(underline).toLowerCase()
          )
        ) {
          styles.push("text-decoration:underline");
        }

        if (!styles.length) continue;

        const normalizedRun = normalizeWithMap(runText).normalized;

        if (!normalizedRun) continue;

        // Tìm run trong đoạn HTML tương ứng.
        const position = htmlText.normalized.indexOf(
          normalizedRun,
          searchFrom
        );

        if (position < 0) continue;

        const start = htmlText.map[position];
        const lastPosition = position + normalizedRun.length - 1;
        const end = htmlText.map[lastPosition] + 1;

        if (
          start === undefined ||
          end === undefined ||
          end <= start
        ) {
          continue;
        }

        if (
          wrapTextRange(
            matched,
            start,
            end - start,
            styles.join(";")
          )
        ) {
          formattedRunCount++;

          // Cập nhật bản đồ sau khi đã bọc span.
          htmlText = normalizeWithMap(matched.textContent);
          searchFrom = position + normalizedRun.length;
        }
      }
    }

    console.log("[WORD FORMAT]", {
      wordParagraphs: wordParagraphs.length,
      htmlParagraphs: htmlParagraphs.length,
      matchedParagraphs: matchedCount,
      alignedParagraphs: alignedParagraphCount,
      formattedRuns: formattedRunCount
    });

    if (!matchedCount) {
      console.warn(
        "Không ghép được đoạn Word XML với HTML Mammoth; giữ nguyên HTML."
      );

      return html;
    }

    return htmlDoc.body.innerHTML;

  } catch (error) {
    console.warn(
      "Không khôi phục được định dạng Word; giữ nguyên HTML Mammoth:",
      error
    );

    return html;
  }
}



  
// Chỉ chọn khi có đúng một kết quả khớp tên
// Chỉ đối chiếu chính xác tuyệt đối với tên đang có trong danh mục.
function findUniqueCatalogOption(select, aiValue) {
  if (typeof aiValue !== "string" || aiValue.length === 0) {
    return "";
  }

  const matches = [...select.options].filter(option => {
    return (
      option.value &&
      option.textContent === aiValue
    );
  });

  return matches.length === 1 ? matches[0].value : "";
}


  // Chuyển ngày nhận diện sang định dạng input type=date
  function normalizeAIExamDate(value) {
    if (!value) return "";

    const text = String(value).trim();

    // yyyy-mm-dd
    let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);

      const date = new Date(year, month - 1, day);

      if (
        date.getFullYear() === year &&
        date.getMonth() === month - 1 &&
        date.getDate() === day
      ) {
        return [
          String(year).padStart(4, "0"),
          String(month).padStart(2, "0"),
          String(day).padStart(2, "0")
        ].join("-");
      }

      return "";
    }

    // dd/mm/yyyy hoặc dd-mm-yyyy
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
    ) {
      return "";
    }

    return [
      String(year).padStart(4, "0"),
      String(month).padStart(2, "0"),
      String(day).padStart(2, "0")
    ].join("-");
  }

  // Kiểm tra biểu mẫu đang có nội dung chưa lưu
  function hasCurrentLessonContent() {
    return Boolean(
      editingId ||
      bgTenBai.value.trim() ||
      bgNgay.value ||
      bgNoiDung.innerHTML.trim() ||
      bgMonHoc.value ||
      bgLop.value ||
      collectMedia().mp3.length ||
      collectMedia().mp4.length ||
      collectMedia().youtube.length
    );
  }

  // Lấy Firebase ID Token và gọi Worker
  async function requestAIExtraction(documentText) {
    const currentUser = auth.currentUser;

    if (!currentUser) {
      throw new Error("Phiên đăng nhập đã hết. Anh vui lòng đăng nhập lại.");
    }

    const token = await currentUser.getIdToken();

    const response = await fetch(
      `${AI_WORKER_URL}/extract-lesson`,
      {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },

        body: JSON.stringify({
          text: documentText
        })
      }
    );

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

// Đọc URL thật từ hyperlink trong Word và phân loại theo nhãn
function extractWordResources(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(html || ""), "text/html");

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
  let inLessonContent = false;

  function addURL(type, url) {
    const safe = safeHttpURL(url);
    if (!safe || seen[type].has(safe)) return;

    seen[type].add(safe);
    result[type].push(safe);
  }

  function getURLs(element) {
    const urls = [];

    // Ưu tiên lấy href thật, kể cả khi Word chỉ hiển thị chữ
    // thay vì hiển thị nguyên URL.
    element.querySelectorAll("a[href]").forEach(anchor => {
      const href = safeHttpURL(anchor.getAttribute("href"));
      if (href) urls.push(href);
    });

    // Bổ sung trường hợp URL được ghi trực tiếp thành văn bản.
    const text = element.textContent || "";
    const matches = text.match(/https?:\/\/[^\s<>"']+/gi) || [];

    matches.forEach(url => {
      const cleaned = url.replace(/[),.;]+$/g, "");
      const safe = safeHttpURL(cleaned);
      if (safe) urls.push(safe);
    });

    return [...new Set(urls)];
  }

  function isDocumentURL(url) {
    try {
      const host = new URL(url).hostname.toLowerCase();

      return (
        host === "drive.google.com" ||
        host.endsWith(".drive.google.com") ||
        host === "docs.google.com" ||
        host.endsWith(".fliphtml5.com") ||
        host.endsWith(".flipbookpdf.net")
      );
    } catch {
      return false;
    }
  }

  const blocks = [
    ...doc.body.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6, tr")
  ];

  blocks.forEach(block => {
    const text = (block.textContent || "")
      .replace(/\s+/g, " ")
      .trim();

    const normalized = text.toLowerCase();

    if (/^nội dung bài giảng\s*:/i.test(text)) {
      inLessonContent = true;
      activeType = "";
      return;
    }

    if (/^(?:tài liệu\s*)?mp3\b/i.test(normalized)) {
      activeType = "mp3";
      inLessonContent = false;
    } else if (/^(?:video\s*)?mp4\b/i.test(normalized)) {
      activeType = "mp4";
      inLessonContent = false;
    } else if (/^(?:video\s*)?youtube\b/i.test(normalized)) {
      activeType = "youtube";
      inLessonContent = false;
    } else if (
      /^(?:tên bài giảng|ngày bài giảng|ngày giảng|môn học|lớp học)\s*:/i.test(text)
    ) {
      activeType = "";
      inLessonContent = false;
    }

    const urls = getURLs(block);

    if (inLessonContent) {
      urls.forEach(url => {
        if (isDocumentURL(url)) {
          addURL("documents", url);
        }
      });

      return;
    }

    if (activeType) {
      urls.forEach(url => addURL(activeType, url));

      // Chỉ tiếp tục nhóm nếu dòng hiện tại là URL hoặc dòng trống.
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


// Chuyển hyperlink Google Drive / FlipHTML5 trong nội dung
// thành khối tài liệu giống nút Chèn link tài liệu.

function insertDocumentBlocksIntoHTML(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(
    String(html || ""),
    "text/html"
  );

  // BƯỚC 1: Nhận diện URL nằm dưới dạng văn bản thuần.
  // Mammoth có thể không tạo thẻ <a href> từ hyperlink Word.
  const walker = doc.createTreeWalker(
    doc.body,
    NodeFilter.SHOW_TEXT
  );

  const textNodes = [];
  let textNode;

  while ((textNode = walker.nextNode())) {
    const parent = textNode.parentElement;

    if (!parent) continue;

    // Không xử lý văn bản nằm trong các thành phần không phù hợp.
    if (
      parent.closest(
        "a, script, style, iframe, code, pre, .bg-lesson-resource"
      )
    ) {
      continue;
    }

    if (/https?:\/\/\S+/i.test(textNode.nodeValue || "")) {
      textNodes.push(textNode);
    }
  }

  textNodes.forEach(node => {
    const text = node.nodeValue || "";
    const regex = /https?:\/\/[^\s<>"']+/gi;
    const fragment = doc.createDocumentFragment();

    let lastIndex = 0;
    let match;
    let changed = false;

    while ((match = regex.exec(text)) !== null) {
      let rawUrl = match[0];

      // Loại dấu câu ở cuối URL, không làm mất dấu câu trong link.
      const trailingMatch = rawUrl.match(/[.,;!?)}\]]+$/);
      const trailing = trailingMatch ? trailingMatch[0] : "";

      if (trailing) {
        rawUrl = rawUrl.slice(0, -trailing.length);
      }

      if (!rawUrl) continue;

      const safeUrl = safeHttpURL(rawUrl);

      if (!safeUrl) continue;

      let host = "";

      try {
        host = new URL(safeUrl).hostname.toLowerCase();
      } catch {
        continue;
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

      if (!isDocument) continue;

      // Giữ nguyên phần văn bản đứng trước URL.
      fragment.appendChild(
        doc.createTextNode(text.slice(lastIndex, match.index))
      );

      const anchor = doc.createElement("a");
      anchor.href = safeUrl;
      anchor.textContent = rawUrl;

      fragment.appendChild(anchor);

      if (trailing) {
        fragment.appendChild(doc.createTextNode(trailing));
      }

      lastIndex = match.index + match[0].length;
      changed = true;
    }

    if (changed) {
      fragment.appendChild(
        doc.createTextNode(text.slice(lastIndex))
      );

      node.replaceWith(fragment);
    }
  });

  // BƯỚC 2: Chuyển các thẻ liên kết thành khung tài liệu.
  // Dùng lại chính buildDocumentBlock() của nút chèn thủ công.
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
      anchor.textContent.trim() || "Tài liệu bài giảng",
      url
    );

    if (!blockHTML) return;

    const template = doc.createElement("template");
    template.innerHTML = blockHTML;

    anchor.replaceWith(template.content);
  });

  return doc.body.innerHTML;
}


  // Xử lý một file Word
  async function processOneWordFile(file) {
    if (!file) {
      throw new Error("Không tìm thấy file Word.");
    }

    if (!/\.docx$/i.test(file.name)) {
      throw new Error(
        `File "${file.name}" không phải định dạng .docx.`
      );
    }

    if (file.size > 20 * 1024 * 1024) {
      throw new Error(
        `File "${file.name}" vượt quá giới hạn 20 MB.`
      );
    }

    const mammoth = await loadMammoth();

    if (destroyed) return;

    setAIStatus(
      `Đang đọc file: ${file.name}\nVui lòng chờ...`
    );

    const arrayBuffer = await file.arrayBuffer();

    // Chuyển DOCX thành HTML để giữ cấu trúc và định dạng cơ bản
    const htmlResult = await mammoth.convertToHtml({
      arrayBuffer
    });

// Bổ sung căn lề, màu chữ và gạch chân trực tiếp từ XML gốc của Word.
const formattedHTML = await restoreWordFormatting(
  arrayBuffer,
  htmlResult.value || ""
);

console.log("[FORMAT 1 - MAMMOTH]", htmlResult.value);
console.log("[FORMAT 2 - RESTORE]", formattedHTML);

    // Trích xuất văn bản riêng để gửi AI
    const textResult = await mammoth.extractRawText({
      arrayBuffer
    });

    const documentText = String(
  textResult.value ?? ""
);

if (!documentText.trim()) {
  throw new Error(
    `Không đọc được nội dung văn bản trong "${file.name}".`
  );
}

    if (!documentText) {
      throw new Error(
        `Không đọc được nội dung văn bản trong "${file.name}".`
      );
    }

    if (documentText.length > 100000) {
      throw new Error(
        `File "${file.name}" có nội dung vượt giới hạn 100.000 ký tự của API.`
      );
    }

    if (destroyed) return;

    setAIStatus(
      `Đã đọc Word: ${file.name}\nĐang gửi thông tin nhận diện đến AI...`
    );

    // Chỉ gửi văn bản, không gửi HTML hoặc file gốc lên Worker
    const aiData = await requestAIExtraction(documentText);

    if (destroyed) return;

    // Chỉ bắt đầu điền biểu mẫu sau khi đã xử lý xong
    clearForm();

    // Nội dung bài giảng được lấy từ Word, không nhờ AI viết lại
    
// Giữ lại các link giáo viên đã nhập thủ công trước đó.
const manualMedia = collectMedia();

// Lấy URL trực tiếp từ hyperlink trong Word.
const wordResources = extractWordResources(formattedHTML);

// Chỉ bắt đầu điền biểu mẫu sau khi đã xử lý xong.
clearForm();

// Nội dung bài giảng được lấy nguyên từ Word.
const extractedBody = extractLessonBodyHTML(formattedHTML);

console.log("[FORMAT 3 - EXTRACT]", extractedBody.html);


if (!extractedBody.found) {
bgNoiDung.innerHTML = sanitizeHTML(formattedHTML);

  showToast(
    "Không tìm thấy dòng 'Nội dung bài giảng:'. Anh vui lòng kiểm tra nội dung Word.",
    "error"
  );
} else {
  // Tự chèn link Google Drive / FlipHTML5
  // bằng đúng cơ chế của nút Chèn link tài liệu.
  console.log("[AI LINK] HTML trước khi chuyển:", extractedBody.html);

const parser = new DOMParser();
const testDoc = parser.parseFromString(
  extractedBody.html,
  "text/html"
);

console.table(
  [...testDoc.querySelectorAll("a")].map(a => ({
    text: a.textContent,
    href: a.getAttribute("href")
  }))
);

const contentHTML = insertDocumentBlocksIntoHTML(
  extractedBody.html
);

console.log("[AI LINK] HTML sau khi chuyển:", contentHTML);

const safeContentHTML = sanitizeHTML(contentHTML);
console.log("[FORMAT 4 - SANITIZE]", safeContentHTML);

console.log("[AI LINK] HTML sau sanitize:", safeContentHTML);

bgNoiDung.innerHTML = safeContentHTML;
}

// Ghép link đã có thủ công với link lấy từ Word.
// Không ghi đè hoặc tạo URL giả.
function mergeMediaLinks(manualLinks, wordLinks) {
  return [...new Set([
    ...(manualLinks || []),
    ...(wordLinks || [])
  ])];
}

setMedia({
  mp3: mergeMediaLinks(manualMedia.mp3, wordResources.mp3),
  mp4: mergeMediaLinks(manualMedia.mp4, wordResources.mp4),
  youtube: mergeMediaLinks(manualMedia.youtube, wordResources.youtube)
});


    // Điền tên bài nếu AI nhận diện được
    bgTenBai.value =
      typeof aiData.title === "string"
        ? aiData.title
        : "";

    // Đối chiếu môn học với danh mục Firebase
    const subjectId = findUniqueCatalogOption(
      bgMonHoc,
      aiData.subject
    );

    bgMonHoc.value = subjectId;

    // Đối chiếu lớp với danh mục Firebase
    const classId = findUniqueCatalogOption(
      bgLop,
      aiData.className
    );

    bgLop.value = classId;

    // Ngày không hợp lệ hoặc không nhận diện được thì để trống
    bgNgay.value = normalizeAIExamDate(aiData.date);

    // Tổng hợp thông tin chưa nhận diện được
    const missing = [];

    if (!bgTenBai.value.trim()) {
      missing.push("Tên bài giảng");
    }

    if (!subjectId) {
      missing.push(
        aiData.subject
          ? `Môn học không khớp duy nhất với danh mục: ${aiData.subject}`
          : "Môn học"
      );
    }

    if (!classId) {
      missing.push(
        aiData.className
          ? `Lớp không khớp với danh mục: ${aiData.className}`
          : "Lớp"
      );
    }

    if (!bgNgay.value) {
      missing.push("Ngày học");
    }

    const remaining =
      aiFileQueue.length - aiFileIndex - 1;

    let status =
      `Đã xử lý: ${file.name}\n` +
	`Nội dung Word đã được đưa vào biểu mẫu.\n` +
	`MP3: ${wordResources.mp3.length} link\n` +
	`MP4: ${wordResources.mp4.length} link\n` +
	`YouTube: ${wordResources.youtube.length} link\n` +
	`Link tài liệu trong nội dung: ${wordResources.documents.length} link\n` +
      `Môn học: ${subjectId ? bgMonHoc.selectedOptions[0].textContent : "Chưa xác định"}\n` +
      `Lớp: ${classId ? bgLop.selectedOptions[0].textContent : "Chưa xác định"}\n` +
      `Ngày học: ${bgNgay.value || "Chưa xác định"}\n`;

    if (missing.length) {
      status +=
        `\nCần kiểm tra / bổ sung:\n- ${missing.join("\n- ")}`;
    } else {
      status += "\nĐã nhận diện đủ thông tin.";
    }

    status +=
      "\n\nVui lòng kiểm tra nội dung trước khi nhấn Thêm/Lưu.";

    if (remaining > 0) {
      status +=
        `\n\nCòn ${remaining} file Word đang chờ xử lý.`;
    }

    setAIStatus(
  status,
  missing.length ? "error" : "success"
);

    bgAiNext.hidden = remaining <= 0;
    bgAiNext.disabled = false;

    root.querySelector(".bg-editor-panel")?.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  // Xử lý file hiện tại trong hàng đợi
  async function processCurrentAIFile() {
    if (aiProcessing) return;

    const file = aiFileQueue[aiFileIndex];

    if (!file) return;

    if (hasCurrentLessonContent()) {
      const confirmed = window.confirm(
        "Biểu mẫu hiện tại đang có nội dung.\n\n" +
        "Nếu tiếp tục, nội dung biểu mẫu sẽ được thay bằng tài liệu Word mới.\n\n" +
        "Anh đã lưu bài giảng hiện tại và muốn tiếp tục chưa?"
      );

      if (!confirmed) return;
    }

    aiProcessing = true;

    bgAiProcess.disabled = true;
    bgAiNext.disabled = true;

    bgAiProcess.textContent = "Đang xử lý...";
    bgAiNext.hidden = true;

    try {
      await processOneWordFile(file);

    } catch (error) {
      console.error("AI Word import error:", error);

      setAIStatus(
        `Không xử lý được file: ${file.name}\n${error.message}\n\n` +
        "Anh có thể thử lại hoặc chuyển sang file tiếp theo.",
        "error"
      );

      bgAiNext.hidden =
        aiFileIndex >= aiFileQueue.length - 1;

    } finally {
      aiProcessing = false;

      bgAiProcess.disabled = false;
      bgAiNext.disabled = false;

      bgAiProcess.textContent = "✨ Xử lý lại file hiện tại";
    }
  }

  // Chọn và xử lý danh sách file
  listen(bgAiProcess, "click", async () => {
    const files = [...(bgAiFileInput.files || [])];

    if (!files.length) {
      setAIStatus(
        "Anh vui lòng chọn ít nhất một file Word (.docx).",
        "warning"
      );
      return;
    }

    aiFileQueue = files;
    aiFileIndex = 0;

    await processCurrentAIFile();
  });

  // Chuyển sang file tiếp theo, không tự động lưu
  listen(bgAiNext, "click", async () => {
    if (aiProcessing) return;

    if (aiFileIndex >= aiFileQueue.length - 1) {
      bgAiNext.hidden = true;
      return;
    }

    aiFileIndex++;

    await processCurrentAIFile();
  });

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
  const lessonPath = `teacher/${uid}/baigiang`;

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
    try {
      await Promise.all([
        loadCatalog("catalog/monhoc", bgMonHoc, "Chọn môn học"),
        loadCatalog("catalog/lop", bgLop, "Chọn lớp")
      ]);
    } catch (error) {
      console.error("Lỗi tải danh mục bài giảng:", error);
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
  const drivePreview = getDriveAudioPreviewUrl(url);

  if (drivePreview) {
    return `
      <iframe
        src="${drivePreview}"
        width="100%"
        height="240"
        allow="autoplay"
        allowfullscreen
        style="border:0;border-radius:8px">
      </iframe>
      <a href="${safeURL}" target="_blank"
        rel="noopener noreferrer">Mở video trên Google Drive</a>
    `;
  }

  return `
    <video controls preload="metadata" src="${safeURL}"></video>
    <a href="${safeURL}" target="_blank"
      rel="noopener noreferrer">Mở link</a>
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


function extractLessonBodyHTML(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(html || ""), "text/html");

  // Tìm đúng dòng đánh dấu bắt đầu nội dung bài giảng.
  const marker = [...doc.body.querySelectorAll("*")].find(element => {
    const text = (element.textContent || "")
      .replace(/\s+/g, " ")
      .trim();

    return /^Nội dung bài giảng\s*:\s*$/i.test(text);
  });

  // Không tìm thấy dấu mốc thì giữ nguyên, tuyệt đối không tự xóa.
  if (!marker) {
    return {
      html: doc.body.innerHTML,
      found: false
    };
  }

  // Lấy toàn bộ nội dung đứng sau dấu mốc,
  // kể cả khi Word đặt nội dung trong các thẻ bao ngoài.
  const fragment = doc.createDocumentFragment();
  let current = marker;

  while (current && current !== doc.body) {
    let sibling = current.nextSibling;

    while (sibling) {
      fragment.appendChild(sibling.cloneNode(true));
      sibling = sibling.nextSibling;
    }

    current = current.parentNode;
  }

  const wrapper = doc.createElement("div");
  wrapper.appendChild(fragment);

  return {
    html: wrapper.innerHTML,
    found: true
  };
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

    const safeTitle = escapeHTML(title || "Tài liệu bài giảng");
    const safeUrl = escapeHTML(url);
    const safeEmbed = escapeHTML(embed.src);

    return `
      <div class="bg-lesson-resource" contenteditable="false"
        data-resource-type="${escapeHTML(embed.type)}">
        <div class="bg-lesson-resource-heading">
          <span>📄 ${safeTitle}</span>
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer">Mở tài liệu ↗</a>
        </div>
        <div class="bg-lesson-resource-frame">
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
      ${mediaPreviewHTML("mp4", url)}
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
    const title = bgTenBai.value.trim() || "Bài giảng chưa đặt tên";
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
      showToast("Vui lòng chọn môn học, lớp và nhập tên bài giảng", "error");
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
        ? lessonCache[editingId]?.created_at || Date.now()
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
      const newRef = push(ref(db, lessonPath));
      const id = newRef.key;

      await writeNode(`${lessonPath}/${id}`, data);

      showToast("Đã thêm bài giảng thành công");
      clearForm();
      await loadList();
    } catch (error) {
      console.error("Lỗi thêm bài giảng:", error);
      showToast("Không thể thêm bài giảng", "error");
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
      await writeNode(`${lessonPath}/${editingId}`, data);

      showToast("Đã cập nhật bài giảng");
      clearForm();
      await loadList();
    } catch (error) {
      console.error("Lỗi lưu bài giảng:", error);
      showToast("Không thể lưu bài giảng", "error");
    } finally {
      bgSave.disabled = false;
    }
  });

  /* =========================
     LOAD LIST
  ========================= */

  async function loadList() {
    try {
      const data = await readNode(lessonPath);

      if (destroyed) return;

      lessonCache = data || {};
      bgList.innerHTML = "";

      const entries = Object.entries(lessonCache).sort((a, b) => {
        const timeA = a[1]?.updated_at || a[1]?.created_at || 0;
        const timeB = b[1]?.updated_at || b[1]?.created_at || 0;
        return timeB - timeA;
      });

      bgCount.textContent = `${entries.length} bài giảng`;

      if (!entries.length) {
        bgList.innerHTML = `
          <tr><td colspan="6" class="bg-empty">
            Chưa có bài giảng nào
          </td></tr>
        `;
        return;
      }

      entries.forEach(([id, item], index) => {
        const row = document.createElement("tr");

        row.innerHTML = `
          <td>${index + 1}</td>
          <td class="bg-lesson-title">${escapeHTML(item.title || "Chưa có tên")}</td>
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
      console.error("Lỗi tải danh sách bài giảng:", error);
      bgList.innerHTML = `
        <tr><td colspan="6" class="bg-empty">
          Không thể tải danh sách bài giảng
        </td></tr>
      `;
      bgCount.textContent = "Lỗi tải dữ liệu";
    }
  }

  /* =========================
     EDIT
  ========================= */

  async function editLesson(id) {
    const data = lessonCache[id];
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
    const item = lessonCache[id];
    if (!item) return;

    if (!window.confirm(`Anh có chắc muốn xóa bài giảng "${item.title || ""}"?`)) {
      return;
    }

    try {
      await deleteNode(`${lessonPath}/${id}`);

      if (editingId === id) clearForm();

      showToast("Đã xóa bài giảng");
      await loadList();
    } catch (error) {
      console.error("Lỗi xóa bài giảng:", error);
      showToast("Không thể xóa bài giảng", "error");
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
    console.error("Lỗi khởi tạo bài giảng:", error);
    showToast("Không thể khởi tạo mục bài giảng", "error");
  }

    return () => {
    destroyed = true;
    clearTimeout(toastTimer);
    document.body.classList.remove("bg-preview-open");

    cleanups.forEach(cleanup => cleanup());

    // Xóa giao diện nhập Word khi rời tab
    aiPanel.remove();

    // Giải phóng danh sách file tạm trong bộ nhớ
    aiFileQueue = [];
    aiFileIndex = -1;
  };
}

