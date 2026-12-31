
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get, set, remove, push} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { uploadGoogleDriveFile, getGoogleDriveFileBlob, deleteGoogleDriveFile} from "../../../scripts/googleDriveService.js";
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
  const pendingDriveFiles = new Map();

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

  const bgInsertFile = $("#bgInsertFile");
  const bgDocumentFile = $("#bgDocumentFile");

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


    let mammothPromise = null;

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
   MEDIA FILES - GOOGLE DRIVE
========================= */

const mediaContainers = {
  mp3: bgMp3List,
  mp4: bgMp4List,
  youtube: bgYoutubeList
};

function mediaEntries(value) {
  if (Array.isArray(value)) {
    return value.filter(item =>
      (typeof item === "string" && item.trim()) ||
      (item && typeof item === "object" && (item.url || item.fileId))
    );
  }

  if (typeof value === "string" && value.trim()) return [value];

  if (value && typeof value === "object" && (value.url || value.fileId)) {
    return [value];
  }

  return [];
}

function mediaEntryUrl(entry) {
  return typeof entry === "string"
    ? entry.trim()
    : String(entry?.url || entry?.webViewLink || "").trim();
}

function normalizeMedia(media = {}) {
  return {
    mp3: [...mediaEntries(media.mp3), ...mediaEntries(media.mp32)],
    mp4: mediaEntries(media.mp4),
    youtube: mediaEntries(media.youtube)
  };
}

function mediaPreviewHTML(type, url) {
  if (!url) return "";

  const safeURL = escapeHTML(url);

  if (type === "mp3") {
    const driveUrl = getDriveAudioPreviewUrl(url);

    if (driveUrl) {
      return `
        <iframe src="${escapeHTML(driveUrl)}"
          width="100%" height="80"
          allow="autoplay"
          style="border:0;border-radius:8px">
        </iframe>
      `;
    }

    return `
      <audio controls preload="none" style="width:100%">
        <source src="${safeURL}" type="audio/mpeg">
      </audio>
    `;
  }

  if (type === "mp4") {
    const drivePreview = getDriveAudioPreviewUrl(url);

    if (drivePreview) {
      return `
        <iframe src="${escapeHTML(drivePreview)}"
          width="100%" height="240"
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
      ? `<iframe src="${escapeHTML(embed)}" title="YouTube preview" loading="lazy" allowfullscreen></iframe>`
      : `<a href="${safeURL}" target="_blank" rel="noopener noreferrer">Mở YouTube</a>`;
  }

  return "";
}

function collectMediaRows(type, excludedRow = null) {
  const container = mediaContainers[type];
  if (!container) return [];

  return [...container.querySelectorAll(".bg-media-row")]
    .filter(row => row !== excludedRow)
    .map(row => {
      const url = row.querySelector(".bg-media-url")?.value.trim() || "";
      const file = row.__driveFile;

      return file?.fileId ? { ...file, url } : url;
    })
    .filter(item => typeof item === "string" ? item : item.url);
}

function collectMedia() {
  return Object.fromEntries(
    Object.keys(mediaContainers).map(type => [
      type,
      collectMediaRows(type)
    ])
  );
}

async function downloadDriveFile(file) {
  if (!file?.fileId) {
    if (file?.url) window.open(file.url, "_blank", "noopener,noreferrer");
    return;
  }

  const blob = await getGoogleDriveFileBlob({
    role: "Teacher",
    category: "Lession",
    fileId: file.fileId,
    disposition: "attachment"
  });

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = objectUrl;
  anchor.download = file.name || "tai-lieu";

  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}

async function removeDriveFile(file) {
  if (!file?.fileId) return;

  await deleteGoogleDriveFile({
    role: "Teacher",
    category: "Lession",
    fileId: file.fileId
  });

  pendingDriveFiles.delete(file.fileId);
}

function renderMediaRow(type, entry = "") {
  const container = mediaContainers[type];
  if (!container) return;

  const file = entry && typeof entry === "object"
    ? { ...entry }
    : null;

  const url = mediaEntryUrl(entry);

  const row = document.createElement("div");
  row.className = "bg-media-row";
  row.dataset.mediaType = type;
  row.__driveFile = file;

  row.innerHTML = `
    <div class="bg-media-input-line">
      <input type="url"
        class="bg-media-url"
        placeholder="${type === "youtube" ? "Dán link YouTube..." : "Đường dẫn file"}"
        value="${escapeHTML(url)}"
        ${file?.fileId ? "readonly" : ""}>

      ${file?.fileId
        ? `<button type="button" class="bg-download-media" title="Tải về">↓</button>`
        : ""}

      <button type="button" class="bg-remove-media" title="Xóa">×</button>
    </div>

    <small class="bg-file-name">${escapeHTML(file?.name || "")}</small>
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

  listen(row.querySelector(".bg-remove-media"), "click", async () => {
    const driveFile = row.__driveFile;

    if (
      driveFile?.fileId &&
      !confirm(`Xóa vĩnh viễn file "${driveFile.name || driveFile.fileId}" khỏi Google Drive?`)
    ) return;

    const removeButton = row.querySelector(".bg-remove-media");
    removeButton.disabled = true;

    try {
      if (driveFile?.fileId) {
        await removeDriveFile(driveFile);
      }

      if (editingId) {
        if (type !== "youtube") {
          const values = collectMediaRows(type, row).filter(item =>
            !(item && typeof item === "object" &&
              item.fileId && pendingDriveFiles.has(item.fileId))
          );

          await writeNode(
            `${lessonPath}/${editingId}/media/${type}`,
            values.length ? values : null
          );

          lessonCache[editingId].media ||= {};
          lessonCache[editingId].media[type] = values;

        } else {
          const values = collectMediaRows("youtube", row);

          await writeNode(
            `${lessonPath}/${editingId}/media/youtube`,
            values.length ? values : null
          );

          lessonCache[editingId].media ||= {};
          lessonCache[editingId].media.youtube = values;
        }
      }

      row.remove();
      showToast("Đã xóa mục được chọn.");

    } catch (error) {
      removeButton.disabled = false;
      console.error("Lỗi xóa file bài giảng:", error);
      showToast(`Không thể xóa file: ${error.message}`, "error");
    }
  });

  const downloadButton = row.querySelector(".bg-download-media");

  if (downloadButton) {
    listen(downloadButton, "click", async () => {
      downloadButton.disabled = true;

      try {
        await downloadDriveFile(file);
      } catch (error) {
        showToast(`Không tải được file: ${error.message}`, "error");
      } finally {
        downloadButton.disabled = false;
      }
    });
  }

  updatePreview();
}

function setMedia(media) {
  Object.values(mediaContainers).forEach(container => {
    container.innerHTML = "";
  });

  const normalized = normalizeMedia(media);

  Object.entries(normalized).forEach(([type, entries]) => {
    entries.forEach(entry => renderMediaRow(type, entry));
  });

  if (!bgYoutubeList.children.length) {
    renderMediaRow("youtube");
  }
}

async function uploadLessonAsset(file, type) {
  const uploaded = await uploadGoogleDriveFile(file, {
    role: "Teacher",
    category: "Lession"
  });

  const entry = {
    fileId: uploaded.id,
    name: uploaded.name || file.name,
    mimeType: uploaded.mimeType || file.type || "application/octet-stream",
    size: Number(uploaded.size || file.size),
    category: "Lession",
    url: uploaded.webViewLink ||
      `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`
  };

  pendingDriveFiles.set(entry.fileId, entry);

  if (type === "content") {
    renderContentFile(entry);
  } else {
    renderMediaRow(type, entry);
  }

  return entry;
}

root.querySelectorAll("[data-add-media]").forEach(button => {
  listen(button, "click", () => {
    const type = button.dataset.addMedia;

    if (type === "youtube") {
      renderMediaRow("youtube");
      return;
    }

    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = type === "mp3"
      ? ".mp3,.m4a,.wav,.ogg,.aac,audio/*"
      : ".mp4,.mov,.webm,video/*";

    picker.addEventListener("change", async () => {
      const file = picker.files?.[0];
      if (!file) return;

      button.disabled = true;

      try {
        await uploadLessonAsset(file, type);
        showToast(`Đã tải ${file.name} lên Google Drive.`);
      } catch (error) {
        console.error("Lỗi upload media bài giảng:", error);
        showToast(`Upload thất bại: ${error.message}`, "error");
      } finally {
        button.disabled = false;
      }
    }, { once: true });

    picker.click();
  });
});


/* =========================
   FILE NỘI DUNG BÀI GIẢNG
========================= */

const contentFilesList = $("#bgContentFilesList");
const contentFilesButton = $("#bgAddContentFiles");

function normalizeContentFiles(value) {
  if (!Array.isArray(value)) return [];

  return value.filter(item =>
    item && typeof item === "object" && item.fileId && item.url
  );
}

function collectContentFiles() {
  return [
    ...(contentFilesList?.querySelectorAll("[data-content-file]") || [])
  ]
    .map(row => row.__driveFile)
    .filter(file => file?.fileId);
}

function renderContentFile(file) {
  if (!contentFilesList || !file) return;

  const row = document.createElement("div");
  row.className = "bg-media-row bg-content-file-row";
  row.dataset.contentFile = "1";
  row.__driveFile = { ...file };

  row.innerHTML = `
    <div class="bg-media-input-line">
      <span class="bg-content-file-name">
        📄 ${escapeHTML(file.name || "Tài liệu")}
      </span>

      <button type="button" class="bg-download-media" title="Tải về">↓</button>
      <button type="button" class="bg-remove-media" title="Xóa file">×</button>
    </div>

    <a href="${escapeHTML(file.url)}"
      target="_blank" rel="noopener noreferrer">Mở tài liệu</a>
  `;

  contentFilesList.appendChild(row);

  listen(row.querySelector(".bg-download-media"), "click", async () => {
    try {
      await downloadDriveFile(row.__driveFile);
    } catch (error) {
      showToast(`Không tải được file: ${error.message}`, "error");
    }
  });

  listen(row.querySelector(".bg-remove-media"), "click", async () => {
    if (!confirm(`Xóa vĩnh viễn "${file.name}" khỏi Google Drive?`)) return;

    const button = row.querySelector(".bg-remove-media");
    button.disabled = true;

    try {
      await removeDriveFile(row.__driveFile);

      if (editingId) {
        const remaining = [
          ...contentFilesList.querySelectorAll("[data-content-file]")
        ]
          .filter(item => item !== row)
          .map(item => item.__driveFile)
          .filter(file =>
            file?.fileId && !pendingDriveFiles.has(file.fileId)
          );

        await writeNode(
          `${lessonPath}/${editingId}/content_files`,
          remaining.length ? remaining : null
        );

        lessonCache[editingId].content_files = remaining;
      }

      row.remove();
      showToast("Đã xóa tài liệu.");

    } catch (error) {
      button.disabled = false;
      showToast(`Không thể xóa tài liệu: ${error.message}`, "error");
    }
  });
}

if (contentFilesButton && contentFilesList) {
  listen(contentFilesButton, "click", () => {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.multiple = true;

    picker.accept =
      ".doc,.docx,.pdf,.rtf,.txt,.jpg,.jpeg,.png,.gif,.webp,.bmp," +
      "application/pdf,application/msword," +
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/*";

    picker.addEventListener("change", async () => {
      const files = [...(picker.files || [])];
      if (!files.length) return;

      contentFilesButton.disabled = true;

      try {
        for (const file of files) {
          await uploadLessonAsset(file, "content");
        }

        showToast(`Đã tải lên ${files.length} tài liệu.`);

      } catch (error) {
        console.error("Lỗi upload tài liệu bài giảng:", error);
        showToast(`Upload tài liệu thất bại: ${error.message}`, "error");
      } finally {
        contentFilesButton.disabled = false;
      }
    }, { once: true });

    picker.click();
  });
}

function setContentFiles(files) {
  if (!contentFilesList) return;

  contentFilesList.innerHTML = "";
  normalizeContentFiles(files).forEach(renderContentFile);
}

async function discardPendingDriveFiles() {
  const files = [...pendingDriveFiles.values()];
  const failures = [];

  for (const file of files) {
    try {
      await removeDriveFile(file);
    } catch (error) {
      failures.push(`${file.name}: ${error.message}`);
    }
  }

  if (failures.length) {
    showToast(
      `Một số file tải lên chưa xóa được:\n${failures.join("\n")}`,
      "error"
    );
    return false;
  }

  pendingDriveFiles.clear();
  return true;
}

function commitPendingDriveFiles() {
  pendingDriveFiles.clear();
}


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
    "SECTION", "ARTICLE","A", "IMG", "IFRAME", "BUTTON",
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

	  if (name === "data-remove-drive-resource" && tag !== "BUTTON") {
  	  child.removeAttribute(attribute.name);
  	return;
	}

          const allowedAttributes = [
  "colspan", "rowspan", "width", "height", "align",
  "valign", "border", "cellpadding", "cellspacing",
  "alt", "title", "target", "rel", "start", "type",
  "class", "contenteditable",
  "data-resource-type",
  "data-drive-file-id",
  "data-drive-name",
  "data-drive-category",
  "data-editor-only",
  "data-remove-drive-resource"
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

  /* =====================================================
   CHÈN FILE TÀI LIỆU TRỰC TIẾP VÀO HTML BÀI GIẢNG
   DOCX: chuyển thành HTML, giữ file gốc trên Drive
   PDF: iframe preview + link tải file gốc
   IMAGE: chèn ảnh trực tiếp vào nội dung
===================================================== */

function buildDriveResourceBlock({
  file,
  contentHTML,
  type
}) {
  const fileId = String(file.id || "");
  const fileName = String(file.name || "Tài liệu bài giảng");

  if (!fileId) {
    throw new Error("Google Drive không trả về mã tệp.");
  }

  const safeId = escapeHTML(fileId);
  const safeName = escapeHTML(fileName);
  const downloadUrl =
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;

  let bodyHTML = "";

  if (type === "pdf") {
    const previewUrl =
      `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;

    bodyHTML = `
      <div class="bg-lesson-resource-frame">
        <iframe
          src="${escapeHTML(previewUrl)}"
          title="${safeName}"
          loading="lazy"
          allowfullscreen
          sandbox="allow-scripts allow-same-origin allow-presentation allow-forms">
        </iframe>
      </div>
    `;
  } else {
    bodyHTML = contentHTML || "";
  }

  return `
    <div
      class="bg-lesson-resource bg-drive-resource"
      data-resource-type="${type}"
      data-drive-file-id="${safeId}"
      data-drive-name="${safeName}"
      data-drive-category="Lession"
    >
      ${bodyHTML}

      <div class="bg-resource-source">
        📎 ${safeName}
        <a
          href="${escapeHTML(downloadUrl)}"
          target="_blank"
          rel="noopener noreferrer">
          Tải file gốc
        </a>

        <button
          type="button"
          data-editor-only="true"
          data-remove-drive-resource="true">
          × Xóa tài liệu
        </button>
      </div>
    </div>

    <p><br></p>
  `;
}


function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(
      new Error("Không đọc được nội dung hình ảnh.")
    );

    reader.readAsDataURL(file);
  });
}


async function convertDocxToHTML(file) {
  const mammoth = await loadMammoth();
  const arrayBuffer = await file.arrayBuffer();

  const result = await mammoth.convertToHtml({
    arrayBuffer
  });

  const restoredHTML = await restoreWordFormatting(
    arrayBuffer,
    result.value || ""
  );

  if (!restoredHTML.trim()) {
    throw new Error("Không đọc được nội dung trong file Word.");
  }

  return sanitizeHTML(restoredHTML);
}


function getDocumentFileType(file) {
  const name = String(file.name || "").toLowerCase();
  const mime = String(file.type || "").toLowerCase();

  if (
    name.endsWith(".docx") ||
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "docx";
  }

  if (name.endsWith(".pdf") || mime === "application/pdf") {
    return "pdf";
  }

  if (
    /\.(jpg|jpeg|png|webp|gif)$/i.test(name) ||
    mime.startsWith("image/")
  ) {
    return "image";
  }

  return "";
}


async function insertDriveDocument(file) {
  if (!file) return;

  const type = getDocumentFileType(file);

  if (!type) {
    showToast("Chỉ hỗ trợ DOCX, PDF và hình ảnh JPG, PNG, WEBP, GIF.", "error");
    return;
  }

  if (file.size <= 0 || file.size > 20 * 1024 * 1024) {
    showToast("File không hợp lệ hoặc vượt giới hạn 20 MB.", "error");
    return;
  }

  let contentHTML = "";

  try {
    // Chuyển đổi nội dung trước khi upload để tránh tạo file rác
    // nếu trình duyệt không đọc được tài liệu.
    if (type === "docx") {
      showToast("Đang đọc và chuyển đổi nội dung Word...");
      contentHTML = await convertDocxToHTML(file);
    }

    if (type === "image") {
      const dataUrl = await readFileAsDataURL(file);

      contentHTML = `
        <p>
          <img
            src="${dataUrl}"
            alt="${escapeHTML(file.name)}"
            style="max-width:100%;height:auto">
        </p>
      `;
    }

    if (destroyed) return;

    showToast("Đang tải file lên Google Drive...");

    const uploadedFile = await uploadGoogleDriveFile(file, {
      role: "Teacher",
      category: "Lession"
    });

    if (!uploadedFile?.id) {
      throw new Error("Không nhận được mã file từ Google Drive.");
    }

    const html = buildDriveResourceBlock({
      file: uploadedFile,
      contentHTML,
      type
    });

    insertHTMLAtCursor(html);

    showToast("Đã tải file lên Drive và chèn vào nội dung bài giảng.");
    return true;

  } catch (error) {
    console.error("Lỗi chèn file bài giảng:", error);
    showToast(
      error.message || "Không thể chèn file tài liệu.",
      "error"
    );
    return false;
  }
}

// Chèn FlipHML5.

const bgInsertFlip = $("#bgInsertFlip");
listen(bgInsertFlip, "mousedown", rememberEditorSelection);
listen(bgInsertFlip, "click", () => {
  rememberEditorSelection();

  const url = window.prompt(
    "Dán đường link sách hoặc tài liệu FlipHTML5:"
  );

  if (!url) return;

  const safeUrl = safeHttpURL(url.trim());

  if (!safeUrl) {
    showToast("Đường link không hợp lệ.", "error");
    return;
  }

  let host = "";

  try {
    host = new URL(safeUrl).hostname.toLowerCase();
  } catch {
    showToast("Không đọc được đường link.", "error");
    return;
  }

  const isFlipHTML5 =
    host === "fliphtml5.com" ||
    host.endsWith(".fliphtml5.com") ||
    host === "flipbookpdf.net" ||
    host.endsWith(".flipbookpdf.net");

  if (!isFlipHTML5) {
    showToast("Đây không phải đường link FlipHTML5 hợp lệ.", "error");
    return;
  }

  const title = window.prompt(
    "Nhập tên tài liệu (có thể để trống):",
    "Tài liệu FlipHTML5"
  ) || "Tài liệu FlipHTML5";

  const html = buildDocumentBlock(title, safeUrl);

  if (!html) {
    showToast("Không tạo được khung FlipHTML5.", "error");
    return;
  }

  insertHTMLAtCursor(html);
  showToast("Đã chèn tài liệu FlipHTML5 vào bài giảng.");
});

// Lưu vị trí con trỏ trước khi mở hộp chọn file.
listen(bgInsertFile, "mousedown", rememberEditorSelection);
listen(bgInsertFile, "click", () => {
  rememberEditorSelection();
  bgDocumentFile.value = "";
  bgDocumentFile.click();
});

listen(bgDocumentFile, "change", async () => {
  const file = bgDocumentFile.files?.[0];
  if (!file) return;

  await insertDriveDocument(file);

  bgDocumentFile.value = "";
});


// Xóa một tài liệu được chèn trong nội dung.
// Chỉ xóa file Drive sau khi Worker xác nhận quyền sở hữu.

listen(bgNoiDung, "click", async event => {
  const removeButton = event.target.closest(
    "[data-remove-drive-resource]"
  );

  if (!removeButton) return;

  const block = removeButton.closest("[data-drive-file-id]");
  if (!block) return;

  const fileId = block.dataset.driveFileId;

  if (!fileId) {
    showToast("Không tìm thấy mã file Google Drive.", "error");
    return;
  }

  const fileName = block.dataset.driveName || "tài liệu này";

  if (!window.confirm(`Anh có chắc muốn xóa "${fileName}" khỏi bài giảng và Google Drive?`)) {
    return;
  }

  removeButton.disabled = true;

  try {
    await deleteGoogleDriveFile({
      role: "Teacher",
      category: "Lession",
      fileId
    });

    // Xóa khối khỏi HTML sau khi Drive xác nhận xóa thành công.
    block.remove();

    // Nếu đang sửa bài giảng đã lưu, cập nhật ngay content_html.
    // Không ghi đè các trường thông tin khác đang chỉnh sửa.
    if (editingId) {
      await set(
        ref(db, `${lessonPath}/${editingId}/content_html`),
        sanitizeHTML(bgNoiDung.innerHTML)
      );
    }

    showToast("Đã xóa tài liệu khỏi Google Drive.");

  } catch (error) {
    console.error("Lỗi xóa tài liệu bài giảng:", error);

    removeButton.disabled = false;

    showToast(
      error.message || "Không thể xóa tài liệu. Nội dung vẫn được giữ lại.",
      "error"
    );
  }
});

  /* =========================
     PREVIEW
  ========================= */

  
function previewMediaHTML(media) {
  const normalized = normalizeMedia(media);
  let html = "";

  normalized.mp3.forEach(entry => {
    html += `
      <div class="bg-preview-media-item">
        ${mediaPreviewHTML("mp3", mediaEntryUrl(entry))}
      </div>
    `;
  });

  normalized.mp4.forEach(entry => {
    html += `
      <div class="bg-preview-media-item">
        ${mediaPreviewHTML("mp4", mediaEntryUrl(entry))}
      </div>
    `;
  });

  normalized.youtube.forEach(entry => {
    const embed = getYoutubeEmbed(mediaEntryUrl(entry));

    if (embed) {
      html += `
        <div class="bg-preview-media-item">
          <iframe src="${escapeHTML(embed)}"
            loading="lazy" allowfullscreen></iframe>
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

    const contentFilesHTML = collectContentFiles().map(file => `
  <div class="bg-preview-media-item bg-preview-content-file">
    <a href="${escapeHTML(file.url)}"
      target="_blank" rel="noopener noreferrer">
      📄 ${escapeHTML(file.name || "Tài liệu đính kèm")}
    </a>
  </div>
`).join("");

$("#bgPreviewContent").innerHTML =
  previewMediaHTML(collectMedia()) + contentFilesHTML + content;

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
	content_files: collectContentFiles(),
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
    setContentFiles([]);

    bgAdd.hidden = false;
    bgSave.hidden = true;
    bgCancel.hidden = true;

    root.querySelector(".bg-editor-panel")?.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  listen(bgCancel, "click", async () => {
  const cleared = await discardPendingDriveFiles();
  if (cleared) clearForm();
   });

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
      commitPendingDriveFiles();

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
      commitPendingDriveFiles();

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
    if (pendingDriveFiles.size) {
    const discarded = await discardPendingDriveFiles();
    if (!discarded) return;
    }
    if (!data) return;

    editingId = id;

    bgId.textContent = id;
    bgMonHoc.value = data.subjectId || "";
    bgLop.value = data.classId || "";
    bgTenBai.value = data.title || "";
    bgNgay.value = data.ngay || "";

    bgNoiDung.innerHTML = sanitizeHTML(data.content_html || "");

    setMedia(data.media || {});
    setContentFiles(data.content_files || []);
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

  
function collectLessonDriveFiles(item) {
  const found = new Map();
  const media = item?.media || {};

  // 1. Gom MP3 và MP4 đã lưu trong Firebase.
  // Không xóa YouTube vì đây không phải file do giáo viên upload.
  ["mp3", "mp4", "mp32"].forEach(type => {
    mediaEntries(media[type]).forEach(entry => {
      if (
        entry &&
        typeof entry === "object" &&
        entry.fileId
      ) {
        found.set(entry.fileId, entry);
      }
    });
  });

  // 2. Gom các file tài liệu lưu trong content_files (nếu có).
  normalizeContentFiles(item?.content_files).forEach(file => {
    found.set(file.fileId, file);
  });

  // 3. Gom các file được chèn trực tiếp trong HTML bài giảng.
  const parser = new DOMParser();
  const doc = parser.parseFromString(
    String(item?.content_html || ""),
    "text/html"
  );

  doc.querySelectorAll("[data-drive-file-id]").forEach(element => {
    const fileId = element.getAttribute("data-drive-file-id");

    if (!fileId) return;

    found.set(fileId, {
      fileId,
      name: element.getAttribute("data-drive-name") || "Tài liệu bài giảng",
      category: "Lession"
    });
  });

  // Map giúp loại bỏ fileId trùng lặp.
  return [...found.values()];
}

async function deleteLesson(id) {
  const item = lessonCache[id];
  if (!item) return;

  const files = collectLessonDriveFiles(item);

  if (!window.confirm(
    `Anh có chắc muốn xóa bài giảng "${item.title || ""}" và ${files.length} file tài liệu/MP3/MP4 liên quan trên Google Drive?`
  )) {
    return;
  }

  const deleteButton = bgList.querySelector(
    `[data-delete="${CSS.escape(id)}"]`
  );

  if (deleteButton) {
    deleteButton.disabled = true;
    deleteButton.textContent = "Đang xóa...";
  }

  try {
    // Xóa lần lượt tất cả file thuộc bài giảng.
    // Nếu một file lỗi, dừng lại và giữ bản ghi Firebase.
    for (const file of files) {
      await deleteGoogleDriveFile({
        role: "Teacher",
        category: "Lession",
        fileId: file.fileId
      });
    }

    // Chỉ xóa bài giảng trên Firebase sau khi xóa file thành công.
    await deleteNode(`${lessonPath}/${id}`);

    if (editingId === id) {
      clearForm();
    }

    showToast(
      `Đã xóa bài giảng và ${files.length} file liên quan trên Google Drive.`
    );

    await loadList();

  } catch (error) {
    console.error("Lỗi xóa bài giảng:", error);

    if (deleteButton) {
      deleteButton.disabled = false;
      deleteButton.textContent = "🗑️ Xóa";
    }

    showToast(
      `Không thể xóa toàn bộ file. Bài giảng vẫn được giữ trên hệ thống. Chi tiết: ${error.message}`,
      "error"
    );
  }
}


  listen(bgList, "click", event => {
    const editButton = event.target.closest("[data-edit]");
    const deleteButton = event.target.closest("[data-delete]");

    if (editButton) editLesson(editButton.dataset.edit);
    if (deleteButton) deleteLesson(deleteButton.dataset.delete);
  });

  /* =========================
     TEACHER AI AGENT ADAPTER
     Agent chỉ thao tác trên form; không tự lưu bài giảng.
  ========================= */
  const lessonAgentAdapter = {
    getState() {
      const readOptions = select => [...select.options]
        .filter(option => option.value)
        .map(option => ({ id: option.value, name: option.textContent.trim() }));
      return {
        ready: Boolean(bgMonHoc.options.length > 1 && bgLop.options.length > 1),
        fields: {
          subjectId: bgMonHoc.value,
          subjectName: bgMonHoc.selectedOptions[0]?.textContent?.trim() || "",
          classId: bgLop.value,
          className: bgLop.selectedOptions[0]?.textContent?.trim() || "",
          title: bgTenBai.value,
          date: bgNgay.value,
          youtube: collectMedia().youtube.map(mediaEntryUrl).filter(Boolean),
          mp3Count: collectMedia().mp3.length,
          mp4Count: collectMedia().mp4.length,
          contentHTMLPresent: Boolean(bgNoiDung.innerHTML.trim())
        },
        subjects: readOptions(bgMonHoc),
        classes: readOptions(bgLop),
        editing: Boolean(editingId),
        editingId: editingId || null
      };
    },
    fillFields(values = {}) {
      const setSelect = (select, id, name, label) => {
        if (id) {
          const option = [...select.options].find(item => item.value === String(id));
          if (!option) throw new Error(`${label} không có trong danh mục RTDB.`);
          select.value = option.value;
        } else if (name) {
          const normalized = String(name).trim().toLocaleLowerCase();
          const matches = [...select.options].filter(item => item.value && item.textContent.trim().toLocaleLowerCase() === normalized);
          if (matches.length !== 1) throw new Error(matches.length ? `${label} có nhiều kết quả trùng tên; vui lòng chọn theo danh sách.` : `Không tìm thấy ${label} “${name}” trong RTDB.`);
          select.value = matches[0].value;
        }
      };
      setSelect(bgMonHoc, values.subjectId, values.subjectName, "Môn học");
      setSelect(bgLop, values.classId, values.className, "Lớp");
      if (values.title !== undefined) bgTenBai.value = String(values.title).slice(0, 300);
      if (values.date !== undefined) {
        const date = String(values.date || "").trim();
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Ngày bài giảng phải có định dạng YYYY-MM-DD.");
        bgNgay.value = date;
      }
      return { success: true, message: "Đã điền thông tin vào form bài giảng. Chưa lưu RTDB.", state: this.getState() };
    },
    async addMediaFiles(type, files) {
      if (!["mp3", "mp4"].includes(type)) throw new Error("Loại media chỉ được là MP3 hoặc MP4.");
      if (!Array.isArray(files) || !files.length) throw new Error("Chưa có file nào được chọn.");
      const added = [];
      for (const file of files) {
        const ext = String(file.name || "").split(".").pop().toLowerCase();
        const valid = type === "mp3" ? ["mp3", "m4a", "wav", "ogg", "aac"].includes(ext) : ["mp4", "mov", "webm"].includes(ext);
        if (!valid) throw new Error(`File “${file.name}” không đúng định dạng ${type.toUpperCase()}.`);
        added.push(await uploadLessonAsset(file, type));
      }
      return { success: true, count: added.length, files: added.map(file => ({ name: file.name, fileId: file.fileId })), message: `Đã tải ${added.length} file ${type.toUpperCase()} lên Google Drive và thêm vào form. Chưa lưu bài giảng.` };
    },
    addYoutubeLinks(links) {
      if (!Array.isArray(links) || !links.length) throw new Error("Chưa có link YouTube.");
      const added = [];
      for (const raw of links) {
        const url = safeHttpURL(String(raw || "").trim());
        if (!url) throw new Error(`Link không hợp lệ: ${raw}`);
        let host = "";
        try { host = new URL(url).hostname.toLowerCase(); } catch {}
        if (!(host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtu.be")) throw new Error(`Đây không phải link YouTube: ${raw}`);
        renderMediaRow("youtube", url);
        added.push(url);
      }
      return { success: true, count: added.length, message: `Đã thêm ${added.length} link YouTube vào form. Chưa lưu bài giảng.` };
    },
    async addDocument(file) {
      bgNoiDung.focus();
      rememberEditorSelection();
      if (!savedRange) {
        const range = document.createRange();
        range.selectNodeContents(bgNoiDung);
        range.collapse(false);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        savedRange = range.cloneRange();
      }
      const inserted = await insertDriveDocument(file);
      if (!inserted) throw new Error(`Không chèn được tài liệu “${file.name}”. Kiểm tra thông báo trong form.`);
      return { success: true, message: `Đã chèn tài liệu “${file.name}” vào nội dung form. Chưa lưu bài giảng.` };
    },
    addFlipHTML5(url, title = "Tài liệu FlipHTML5") {
      const safeUrl = safeHttpURL(String(url || "").trim());
      if (!safeUrl) throw new Error("Link FlipHTML5 không hợp lệ.");
      const host = new URL(safeUrl).hostname.toLowerCase();
      if (!(host === "fliphtml5.com" || host.endsWith(".fliphtml5.com") || host === "flipbookpdf.net" || host.endsWith(".flipbookpdf.net"))) throw new Error("Link không thuộc FlipHTML5/FlipbookPDF.");
      bgNoiDung.focus();
      rememberEditorSelection();
      if (!savedRange) {
        const range = document.createRange(); range.selectNodeContents(bgNoiDung); range.collapse(false);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); savedRange = range.cloneRange();
      }
      const html = buildDocumentBlock(String(title || "Tài liệu FlipHTML5"), safeUrl);
      if (!html) throw new Error("Không tạo được khung FlipHTML5.");
      insertHTMLAtCursor(html);
      return { success: true, message: "Đã chèn link FlipHTML5 vào nội dung form. Chưa lưu bài giảng." };
    }
  };
  window.EnglishCommerceTeacherAdapters ||= {};
  window.EnglishCommerceTeacherAdapters.baigiang = lessonAgentAdapter;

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
    if (window.EnglishCommerceTeacherAdapters?.baigiang === lessonAgentAdapter) {
      delete window.EnglishCommerceTeacherAdapters.baigiang;
    }
    clearTimeout(toastTimer);
    document.body.classList.remove("bg-preview-open");
    cleanups.forEach(cleanup => cleanup());
  };
}

