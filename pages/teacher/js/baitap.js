
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import {ref,get,set,remove,push} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import {uploadGoogleDriveFile, getGoogleDriveFileBlob, deleteGoogleDriveFile} from "../../../scripts/googleDriveService.js";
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
  const pendingDriveFiles = new Map();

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

  /* =====================================================
   MEDIA BÀI TẬP
   MP3 / MP4: upload Google Drive
   YouTube: nhập URL
===================================================== */

const mediaContainers = {
  mp3: bgMp3List,
  mp4: bgMp4List,
  youtube: bgYoutubeList
};

const mediaLabels = {
  mp3: "MP3",
  mp4: "MP4",
  youtube: "YouTube"
};

function normalizeMedia(media = {}) {
  function normalize(value) {
    if (Array.isArray(value)) {
      return value.filter(item =>
        (typeof item === "string" && item.trim()) ||
        (item && typeof item === "object" && (item.fileId || item.url))
      );
    }

    if (typeof value === "string" && value.trim()) {
      return [value];
    }

    if (value && typeof value === "object" && (value.fileId || value.url)) {
      return [value];
    }

    return [];
  }

  return {
    mp3: [
      ...normalize(media.mp3),
      ...normalize(media.mp32)
    ],
    mp4: normalize(media.mp4),
    youtube: normalize(media.youtube)
  };
}

function mediaEntryUrl(entry) {
  if (typeof entry === "string") return entry.trim();

  if (!entry || typeof entry !== "object") return "";

  return entry.url ||
    entry.webViewLink ||
    (entry.fileId
      ? `https://drive.google.com/file/d/${encodeURIComponent(entry.fileId)}/view`
      : "");
}

function getMediaEntryUrl(entry) {
  if (typeof entry === "string") {
    return entry.trim();
  }

  if (!entry || typeof entry !== "object") {
    return "";
  }

  if (entry.url || entry.webViewLink) {
    return String(entry.url || entry.webViewLink).trim();
  }

  if (entry.fileId) {
    return `https://drive.google.com/file/d/${encodeURIComponent(entry.fileId)}/view`;
  }

  return "";
}

function getMediaEntryUrl(entry) {
  if (typeof entry === "string") {
    return entry.trim();
  }

  if (!entry || typeof entry !== "object") {
    return "";
  }

  return String(
    entry.url ||
    entry.webViewLink ||
    (entry.fileId
      ? `https://drive.google.com/file/d/${encodeURIComponent(entry.fileId)}/view`
      : "")
  ).trim();
}

function mediaPreviewHTML(type, entry) {
  const url = getMediaEntryUrl(entry);
  if (!url) return "";

  const safeURL = escapeHTML(url);

  // MP3
  if (type === "mp3") {
    const driveUrl = getDriveAudioPreviewUrl(url);

    if (driveUrl) {
      return `
        <iframe
          src="${escapeHTML(driveUrl)}"
          title="Audio bài tập"
          width="100%"
          height="80"
          loading="lazy"
          allow="autoplay"
          style="display:block;width:100%;height:80px;border:0;border-radius:8px">
        </iframe>
      `;
    }

    return `
      <audio controls preload="none" style="width:100%">
        <source src="${safeURL}">
      </audio>
    `;
  }

  // MP4
  if (type === "mp4") {
    if (/drive\.google\.com/i.test(url)) {
      const embed = getDocumentEmbed(url);
      const embedSrc = embed?.src || "";

      if (!embedSrc) {
        return `<a href="${safeURL}" target="_blank"
          rel="noopener noreferrer">Mở video Google Drive</a>`;
      }

      return `
        <iframe
          src="${escapeHTML(embedSrc)}"
          title="Video bài tập"
          loading="lazy"
          allow="autoplay; fullscreen"
          allowfullscreen
          style="display:block;width:100%;max-width:100%;aspect-ratio:16/9;border:0;border-radius:8px">
        </iframe>
      `;
    }

    return `
      <video
        controls
        preload="metadata"
        style="display:block;width:100%;max-width:100%;border-radius:8px">
        <source src="${safeURL}" type="video/mp4">
        Trình duyệt không hỗ trợ phát video.
      </video>
    `;
  }

  // YouTube
  if (type === "youtube") {
    const embed = getYoutubeEmbed(url);

    return embed
      ? `
        <iframe
          src="${escapeHTML(embed)}"
          title="YouTube preview"
          loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowfullscreen
          style="display:block;width:100%;max-width:100%;aspect-ratio:16/9;border:0;border-radius:8px">
        </iframe>
      `
      : `
        <a href="${safeURL}" target="_blank"
          rel="noopener noreferrer">Mở YouTube</a>
      `;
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

      return file?.fileId
        ? { ...file, url }
        : url;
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

async function downloadExerciseFile(file) {
  if (!file?.fileId) {
    if (file?.url) {
      window.open(file.url, "_blank", "noopener,noreferrer");
    }
    return;
  }

  const blob = await getGoogleDriveFileBlob({
    role: "Teacher",
    category: "Exercise",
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

async function uploadExerciseMedia(file, type) {
  const uploaded = await uploadGoogleDriveFile(file, {
    role: "Teacher",
    category: "Exercise"
  });

  if (!uploaded?.id) {
    throw new Error("Google Drive không trả về mã file.");
  }

  const entry = {
    fileId: uploaded.id,
    name: uploaded.name || file.name,
    mimeType: uploaded.mimeType || file.type || "",
    size: Number(uploaded.size || file.size),
    category: "Exercise",
    url: uploaded.webViewLink ||
      `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`
  };

  pendingDriveFiles.set(entry.fileId, entry);

  renderMediaRow(type, entry);

  return entry;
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
      <input
        type="url"
        class="bg-media-url"
        placeholder="${type === "youtube" ? "Dán link YouTube..." : "Đường dẫn file"}"
        value="${escapeHTML(url)}"
        ${file?.fileId ? "readonly" : ""}
      >

      ${file?.fileId
        ? `<button type="button" class="bg-download-media" title="Tải về">↓</button>`
        : ""
      }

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
    const removeButton = row.querySelector(".bg-remove-media");

    if (
      driveFile?.fileId &&
      !window.confirm(`Xóa file "${driveFile.name}" khỏi Google Drive?`)
    ) {
      return;
    }

    removeButton.disabled = true;

    try {
      if (driveFile?.fileId) {
        await deleteGoogleDriveFile({
          role: "Teacher",
          category: "Exercise",
          fileId: driveFile.fileId
        });

        pendingDriveFiles.delete(driveFile.fileId);
      }

      if (editingId) {
        const values = collectMediaRows(type, row);

        await writeNode(
          `${baitapPath}/${editingId}/media/${type}`,
          values.length ? values : null
        );

        baitapCache[editingId].media ||= {};
        baitapCache[editingId].media[type] = values;
      }

      row.remove();
      showToast("Đã xóa mục media.");

    } catch (error) {
      removeButton.disabled = false;
      console.error("Lỗi xóa media bài tập:", error);
      showToast(`Không thể xóa file: ${error.message}`, "error");
    }
  });

  const downloadButton = row.querySelector(".bg-download-media");

  if (downloadButton) {
    listen(downloadButton, "click", async () => {
      downloadButton.disabled = true;

      try {
        await downloadExerciseFile(file);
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


// MP3/MP4 chọn file, YouTube nhập link.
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
        await uploadExerciseMedia(file, type);
        showToast(`Đã tải ${file.name} lên Google Drive.`);
      } catch (error) {
        console.error("Lỗi upload media bài tập:", error);
        showToast(`Upload thất bại: ${error.message}`, "error");
      } finally {
        button.disabled = false;
      }
    }, { once: true });

    picker.click();
  });
});

/* =====================================================
   CHÈN FILE TÀI LIỆU VÀ FLIPHTML5
===================================================== */

function buildDocumentBlock(title, url) {
  const safeUrl = safeHttpURL(url);
  if (!safeUrl) return "";

  let host = "";

  try {
    host = new URL(safeUrl).hostname.toLowerCase();
  } catch {
    return "";
  }

  const isFlipHTML5 =
    host === "fliphtml5.com" ||
    host.endsWith(".fliphtml5.com");

  if (!isFlipHTML5) return "";

  const safeTitle = escapeHTML(title || "Tài liệu FlipHTML5");

  return `
    <div class="bg-lesson-resource bg-flip-resource">
      <div class="bg-lesson-resource-heading">
        <strong>📖 ${safeTitle}</strong>
        <a href="${escapeHTML(safeUrl)}"
           target="_blank"
           rel="noopener noreferrer">
          Mở tài liệu riêng
        </a>
      </div>

      <div class="bg-flip-responsive">
        <iframe
          src="${escapeHTML(safeUrl)}"
          title="${safeTitle}"
          loading="lazy"
          seamless="seamless"
          scrolling="no"
          frameborder="0"
          allowtransparency="true"
          allowfullscreen="true">
        </iframe>
      </div>
    </div>

    <p><br></p>
  `;
}


function getDocumentFileType(file) {
  const name = String(file.name || "").toLowerCase();
  const mime = String(file.type || "").toLowerCase();

  if (
    name.endsWith(".docx") ||
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) return "docx";

  if (name.endsWith(".pdf") || mime === "application/pdf") {
    return "pdf";
  }

  if (
    /\.(jpg|jpeg|png|webp|gif)$/i.test(name) ||
    mime.startsWith("image/")
  ) return "image";

  return "";
}


function readExerciseImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Không đọc được hình ảnh."));

    reader.readAsDataURL(file);
  });
}


async function convertExerciseDocx(file) {
  const mammoth = await loadMammoth();
  const arrayBuffer = await file.arrayBuffer();

  const result = await mammoth.convertToHtml({ arrayBuffer });

  if (!result.value?.trim()) {
    throw new Error("Không đọc được nội dung file Word.");
  }

  return sanitizeHTML(result.value);
}


function buildExerciseDriveBlock(file, type, contentHTML = "") {
  if (!file?.id) {
    throw new Error("Google Drive không trả về mã file.");
  }

  const fileId = escapeHTML(file.id);
  const fileName = escapeHTML(file.name || "Tài liệu bài tập");

  const downloadUrl =
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(file.id)}`;

  let body = contentHTML;

  if (type === "pdf") {
    const previewUrl =
      `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/preview`;

    body = `
      <div class="bg-lesson-resource-frame">
        <iframe
          src="${escapeHTML(previewUrl)}"
          title="${fileName}"
          loading="lazy"
          allowfullscreen>
        </iframe>
      </div>
    `;
  }

  return `
    <div
      class="bg-lesson-resource bg-drive-resource"
      data-resource-type="${type}"
      data-drive-file-id="${fileId}"
      data-drive-name="${fileName}"
      data-drive-category="Exercise"
    >
      ${body}

      <div class="bg-resource-source">
        📎 ${fileName}
        <a href="${escapeHTML(downloadUrl)}"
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


async function insertExerciseDocument(file) {
  if (!file) return;

  const type = getDocumentFileType(file);

  if (!type) {
    showToast("Chỉ hỗ trợ DOCX, PDF và ảnh JPG, PNG, WEBP, GIF.", "error");
    return;
  }

  if (file.size <= 0 || file.size > 20 * 1024 * 1024) {
    showToast("File không hợp lệ hoặc vượt giới hạn 20 MB.", "error");
    return;
  }

  let contentHTML = "";

  try {
    if (type === "docx") {
      showToast("Đang đọc nội dung Word...");
      contentHTML = await convertExerciseDocx(file);
    }

    if (type === "image") {
      const dataUrl = await readExerciseImage(file);

      contentHTML = `
        <p>
          <img
            src="${dataUrl}"
            alt="${escapeHTML(file.name)}"
            style="max-width:100%;height:auto">
        </p>
      `;
    }

    showToast("Đang tải file lên Google Drive...");

    const uploaded = await uploadGoogleDriveFile(file, {
      role: "Teacher",
      category: "Exercise"
    });

    if (!uploaded?.id) {
      throw new Error("Không nhận được mã file từ Google Drive.");
    }

    pendingDriveFiles.set(uploaded.id, {
      fileId: uploaded.id,
      name: uploaded.name || file.name,
      category: "Exercise"
    });

    const html = buildExerciseDriveBlock(
      uploaded,
      type,
      contentHTML
    );

    insertHTMLAtCursor(html);

    showToast("Đã tải file và chèn vào nội dung bài tập.");

  } catch (error) {
    console.error("Lỗi chèn tài liệu bài tập:", error);
    showToast(error.message || "Không thể chèn tài liệu.", "error");
  }
}


// Nút chèn file tài liệu.
listen(bgInsertFile, "mousedown", rememberEditorSelection);

listen(bgInsertFile, "click", () => {
  rememberEditorSelection();
  bgDocumentFile.value = "";
  bgDocumentFile.click();
});

listen(bgDocumentFile, "change", async () => {
  const file = bgDocumentFile.files?.[0];
  if (!file) return;

  await insertExerciseDocument(file);
  bgDocumentFile.value = "";
});


// Nút chèn FlipHTML5.
listen(bgInsertFlip, "mousedown", rememberEditorSelection);

listen(bgInsertFlip, "click", () => {
  rememberEditorSelection();

  const url = window.prompt("Dán đường link FlipHTML5:");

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

  if (
    host !== "fliphtml5.com" &&
    !host.endsWith(".fliphtml5.com")
  ) {
    showToast("Đây không phải link FlipHTML5.", "error");
    return;
  }

  const title = window.prompt(
    "Tên tài liệu:",
    "Tài liệu FlipHTML5"
  ) || "Tài liệu FlipHTML5";

  const html = buildDocumentBlock(title, safeUrl);

  if (!html) {
    showToast("Không tạo được khung FlipHTML5.", "error");
    return;
  }

  insertHTMLAtCursor(html);
  showToast("Đã chèn FlipHTML5 vào nội dung bài tập.");
});


// Xóa file tài liệu đã chèn trong HTML.
listen(bgNoiDung, "click", async event => {
  const button = event.target.closest("[data-remove-drive-resource]");
  if (!button) return;

  const block = button.closest("[data-drive-file-id]");
  if (!block) return;

  const fileId = block.dataset.driveFileId;
  const fileName = block.dataset.driveName || "tài liệu";

  if (!window.confirm(`Xóa "${fileName}" khỏi nội dung và Google Drive?`)) {
    return;
  }

  button.disabled = true;

  try {
    await deleteGoogleDriveFile({
      role: "Teacher",
      category: "Exercise",
      fileId
    });

    pendingDriveFiles.delete(fileId);
    block.remove();

    if (editingId) {
      await writeNode(
        `${baitapPath}/${editingId}/content_html`,
        sanitizeHTML(bgNoiDung.innerHTML)
      );
    }

    showToast("Đã xóa tài liệu.");

  } catch (error) {
    button.disabled = false;
    console.error("Lỗi xóa tài liệu bài tập:", error);
    showToast(`Không thể xóa tài liệu: ${error.message}`, "error");
  }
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
    "A", "IMG", "IFRAME", "BUTTON",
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

	if (name === "data-drive-file-id" && tag !== "DIV") {
	child.removeAttribute(attribute.name);
	return;
	}

          const allowedAttributes = [
  	"colspan", "rowspan", "width", "height", "align",
 	 "valign", "border", "cellpadding", "cellspacing",
  	"alt", "title", "target", "rel", "start", "type",
  	"class","contenteditable","data-resource-type",
	"data-drive-file-id","data-drive-name","data-drive-category",
	"data-editor-only","data-remove-drive-resource"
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

   let mammothPromise = null;
  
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

  ["mp3", "mp4", "youtube"].forEach(type => {
    normalized[type].forEach(entry => {
      const url = getMediaEntryUrl(entry);
      if (!url) return;

      html += `
        <div class="bg-preview-media-item">
          ${mediaPreviewHTML(type, url)}
        </div>
      `;
    });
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

  const parser = new DOMParser();
  const doc = parser.parseFromString(
    String(item.content_html || ""),
    "text/html"
  );

  const fileIds = new Set();

  // File tài liệu trong nội dung HTML.
  doc.querySelectorAll("[data-drive-file-id]").forEach(element => {
    const fileId = element.getAttribute("data-drive-file-id");
    if (fileId) fileIds.add(fileId);
  });

  // File MP3/MP4 đã upload.
  const media = normalizeMedia(item.media || {});

  ["mp3", "mp4"].forEach(type => {
    media[type].forEach(entry => {
      if (entry && typeof entry === "object" && entry.fileId) {
        fileIds.add(entry.fileId);
      }
    });
  });

  if (!window.confirm(
    `Anh có chắc muốn xóa bài tập "${item.title || ""}" và ${fileIds.size} file liên quan trên Google Drive?`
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
    for (const fileId of fileIds) {
      await deleteGoogleDriveFile({
        role: "Teacher",
        category: "Exercise",
        fileId
      });
    }

    await deleteNode(`${baitapPath}/${id}`);

    if (editingId === id) clearForm();

    showToast("Đã xóa bài tập và các file liên quan.");
    await loadList();

  } catch (error) {
    console.error("Lỗi xóa bài tập:", error);

    if (deleteButton) {
      deleteButton.disabled = false;
      deleteButton.textContent = "🗑️ Xóa";
    }

    showToast(
      `Không thể xóa toàn bộ file. Bài tập vẫn được giữ lại. ${error.message}`,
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
     INIT
  ========================= */

  try {
    await loadCatalogs();

    if (destroyed) return () => {};

    setMedia({});
    await loadList();

    const adapters = window.EnglishCommerceTeacherAdapters ||= {};
    const exerciseAdapter = {
      getState() {
        const options = select => [...(select?.options || [])]
          .filter(option => option.value)
          .map(option => ({ id: option.value, name: option.textContent.trim() }));
        return {
          subjects: options(bgMonHoc),
          classes: options(bgLop),
          title: bgTenBai?.value || "",
          date: bgNgay?.value || ""
        };
      },
      fillFields(fields = {}) {
        const choose = (select, id, name, label) => {
          if (!select || (!id && !name)) return;
          let option = id ? [...select.options].find(item => item.value === String(id)) : null;
          if (!option && name) {
            const matches = [...select.options].filter(item => item.value && item.textContent.trim().toLocaleLowerCase("vi") === String(name).trim().toLocaleLowerCase("vi"));
            if (matches.length === 1) option = matches[0];
            else if (matches.length > 1) throw new Error(`Có nhiều lựa chọn ${label} trùng tên.`);
          }
          if (!option) throw new Error(`Không tìm thấy ${label} phù hợp trong danh mục.`);
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        };
        choose(bgMonHoc, fields.subjectId, fields.subject || fields.subjectName, "môn học");
        choose(bgLop, fields.classId, fields.className || fields.class, "lớp");
        if (fields.title != null) { bgTenBai.value = String(fields.title); bgTenBai.dispatchEvent(new Event("input", { bubbles: true })); }
        if (fields.date != null) { bgNgay.value = String(fields.date); bgNgay.dispatchEvent(new Event("change", { bubbles: true })); }
        return { success: true, message: "Đã điền thông tin bài tập." };
      },
      async addMediaFiles(type, files) {
        if (!["mp3", "mp4"].includes(type)) throw new Error("Loại media không hợp lệ.");
        const results = [], errors = [];
        for (const file of files || []) {
          try { const entry = await uploadExerciseMedia(file, type); results.push(entry.name); }
          catch (error) { errors.push(`${file?.name || "File"}: ${error.message}`); }
        }
        if (!results.length && errors.length) throw new Error(errors.join("\n"));
        return { success: true, message: `Đã thêm ${results.length} file ${type.toUpperCase()}.` + (errors.length ? `\nFile lỗi: ${errors.join("; ")}` : ""), added: results, errors };
      },
      addYoutubeLinks(links) {
        const values = Array.isArray(links) ? links : [];
        let added = 0;
        for (const value of values) {
          const url = String(value || "").trim();
          if (!url) continue;
          renderMediaRow("youtube", url);
          added++;
        }
        return { success: true, message: `Đã thêm ${added} link YouTube.` };
      },
      async addDocument(file) {
        if (!file) throw new Error("Chưa chọn tài liệu.");
        await insertExerciseDocument(file);
        return { success: true, message: `Đã xử lý tài liệu ${file.name}. Kiểm tra thông báo trên form nếu có lỗi.` };
      },
      addFlipHTML5(url, title = "Tài liệu FlipHTML5") {
        const safeUrl = safeHttpURL(String(url || "").trim());
        if (!safeUrl) throw new Error("Link FlipHTML5 không hợp lệ.");
        const host = new URL(safeUrl).hostname.toLowerCase();
        if (host !== "fliphtml5.com" && !host.endsWith(".fliphtml5.com")) throw new Error("Đây không phải link FlipHTML5.");
        const html = buildDocumentBlock(String(title || "Tài liệu FlipHTML5"), safeUrl);
        if (!html) throw new Error("Không tạo được khung FlipHTML5.");
        insertHTMLAtCursor(html);
        return { success: true, message: "Đã chèn link FlipHTML5 vào nội dung bài tập." };
      }
    };
    adapters.baitap = exerciseAdapter;
  } catch (error) {
    console.error("Lỗi khởi tạo bài tập:", error);
    showToast("Không thể khởi tạo mục bài tập", "error");
  }

  return () => {
    destroyed = true;
    if (window.EnglishCommerceTeacherAdapters?.baitap) delete window.EnglishCommerceTeacherAdapters.baitap;
    clearTimeout(toastTimer);
    document.body.classList.remove("bg-preview-open");
    cleanups.forEach(cleanup => cleanup());
  };
}

