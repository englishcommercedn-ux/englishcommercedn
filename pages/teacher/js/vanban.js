import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ADMIN_UID } from "../../../scripts/authService.js";
import { uploadMedia, deleteMedia, parseDriveMediaReference } from "../../../scripts/mediaService.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get, set, update, remove, push, serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { uploadGoogleDriveFile, getGoogleDriveFileBlob, deleteGoogleDriveFile} from "../../../scripts/googleDriveService.js";

const ALLOWED_TAGS = new Set([
  "A", "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "P", "DIV", "BR",
  "SPAN", "FONT", "H1", "H2", "H3", "H4", "BLOCKQUOTE", "UL", "OL", "LI",
  "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "IMG", "HR", "IFRAME", "FIGURE", "FIGCAPTION"
]);
const ALLOWED_STYLE = new Set([
  "font-family", "font-size", "font-weight", "font-style", "text-decoration",
  "color", "background-color", "text-align", "vertical-align", "line-height",
  "margin", "margin-left", "margin-right", "text-indent", "border", "border-collapse",
  "width", "height", "max-width", "padding", "list-style-type"
]);
const LINK_TYPES = ["audio", "video", "youtube"];

function safeUrl(value) {
    const raw = String(value || "").trim();
    if (/^gdrive:\/\/(Teacher|Student|Admin)\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/i.test(raw)) return raw;
  try {
    const url = new URL(String(value || "").trim());
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch { return ""; }
}

function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  const walk = (node) => {
    [...node.childNodes].forEach((child) => {
      if (child.nodeType === Node.COMMENT_NODE) { child.remove(); return; }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      if (!ALLOWED_TAGS.has(child.tagName)) {
        if (["SCRIPT", "STYLE", "OBJECT", "EMBED", "SVG", "MATH", "FORM", "INPUT", "BUTTON"].includes(child.tagName)) {
          child.remove();
          return;
        }
        walk(child);
        child.replaceWith(...child.childNodes);
        return;
      }
      [...child.attributes].forEach((attr) => {
        const name = attr.name.toLowerCase();
        if (name.startsWith("on") || name === "srcdoc" || name === "contenteditable") {
          child.removeAttribute(attr.name); return;
        }
        if (name === "style") {
          const safeStyles = [];
          for (const rule of attr.value.split(";")) {
            const colon = rule.indexOf(":");
            if (colon < 1) continue;
            const prop = rule.slice(0, colon).trim().toLowerCase();
            const val = rule.slice(colon + 1).trim();
            if (ALLOWED_STYLE.has(prop) && !/url\s*\(|expression|javascript|@import/i.test(val)) {
              safeStyles.push(`${prop}: ${val}`);
            }
          }
          if (safeStyles.length) child.setAttribute("style", safeStyles.join("; "));
          else child.removeAttribute("style");
          return;
        }
        if (name === "href" && child.tagName === "A") {
          const url = safeUrl(attr.value);
          if (url) child.setAttribute("href", url); else child.removeAttribute("href");
          return;
        }
        if (name === "src" && ["IMG", "IFRAME"].includes(child.tagName)) {
          const savedDriveRef = child.tagName === "IMG"
            ? child.getAttribute("data-drive-file-ref")
            : "";
          const url = parseDriveMediaReference(savedDriveRef)
            ? savedDriveRef
            : safeUrl(attr.value);
          if (url) child.setAttribute("src", url); else child.removeAttribute("src");
          return;
        }
        const allowed = (child.tagName === "IMG" && ["alt", "title", "width", "height", "data-drive-file-ref"].includes(name)) ||
          (child.tagName === "DIV" && name === "class" && attr.value.trim() === "vb-drive-image") ||
          (child.tagName === "IFRAME" && ["title", "width", "height", "allow", "allowfullscreen", "sandbox", "loading"].includes(name)) ||
          (child.tagName === "A" && ["target", "rel", "title"].includes(name)) ||
          (["TD", "TH"].includes(child.tagName) && ["colspan", "rowspan"].includes(name));
        if (!allowed) child.removeAttribute(attr.name);
      });
      if (child.tagName === "A") {
        child.setAttribute("target", "_blank");
        child.setAttribute("rel", "noopener noreferrer");
      }
      if (child.tagName === "IFRAME") {
        child.setAttribute("loading", "lazy");
        child.setAttribute("allowfullscreen", "");
        child.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
      }
      walk(child);
    });
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

function googleDrivePreviewUrl(value) {
  const url = safeUrl(value);
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (!/(^|\.)drive\.google\.com$/i.test(parsed.hostname)) return "";
    const fileId = parsed.pathname.match(/\/file\/d\/([^/]+)/)?.[1] ||
      parsed.pathname.match(/\/document\/d\/([^/]+)/)?.[1] ||
      parsed.searchParams.get("id") || "";
    if (!fileId || !/^[\w-]+$/.test(fileId)) return "";
    return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
  } catch { return ""; }
}

function youtubeEmbedUrl(value) {
  const url = safeUrl(value);
  if (!url) return "";
  try {
    const parsed = new URL(url);
    let id = "";
    if (parsed.hostname.includes("youtu.be")) id = parsed.pathname.split("/").filter(Boolean)[0] || "";
    else if (parsed.hostname.includes("youtube.com")) {
      id = parsed.searchParams.get("v") || parsed.pathname.match(/\/(?:embed|shorts)\/([^/?]+)/)?.[1] || "";
    }
    return /^[\w-]{6,}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : "";
  } catch { return ""; }
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function todayLocal() {
  const date = new Date();
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
}

export async function initVanBan(container) {
  const root = container?.matches?.("[data-teacher-vanban]")
    ? container : container?.querySelector?.("[data-teacher-vanban]");
  if (!root) return () => {};

  let uid = "";
  let role = "";
  let editing = null;
  let records = [];
  let destroyed = false;
  let savedRange = null;
  let urlAction = "";
  const cleanups = [];

  const driveObjectUrls = new Map();

function getTeacherDriveRef(value) {
  const match = String(value || "").match(
    /^gdrive:\/\/(Teacher)\/(Imageslession)\/([A-Za-z0-9_-]+)$/i
  );

  if (!match) return null;

  return {
    role: "Teacher",
    category: "Imageslession",
    fileId: match[3]
  };
}

async function resolveDriveImages(container) {
  if (!container) return;

  const images = container.querySelectorAll("img[data-drive-file-ref]");

  for (const image of images) {
    const publicId = image.getAttribute("data-drive-file-ref");
    const driveRef = getTeacherDriveRef(publicId);

    if (!driveRef) continue;

    const key = `${driveRef.role}/${driveRef.category}/${driveRef.fileId}`;

    try {
      let objectUrl = driveObjectUrls.get(key);

      if (!objectUrl) {
        const blob = await getGoogleDriveFileBlob(driveRef);
        objectUrl = URL.createObjectURL(blob);
        driveObjectUrls.set(key, objectUrl);
      }

      if (image.isConnected) image.src = objectUrl;
    } catch (error) {
      console.error("Không tải được ảnh Google Drive:", publicId, error);
      if (image.isConnected) image.alt = "Không tải được ảnh Google Drive";
    }
  }
}

  const $ = (selector) => root.querySelector(selector);
  const listen = (element, event, callback) => {
    if (!element) return;
    element.addEventListener(event, callback);
    cleanups.push(() => element.removeEventListener(event, callback));
  };
  const message = (text, type = "info") => {
  const box = $("[data-vb-message]");
  if (!box) {
    console.error("Không tìm thấy vùng thông báo Văn bản.");
    return;
  }

  box.textContent = text;
  box.className = `vb-alert vb-alert-${type}`;
  box.hidden = !text;

  if (text) {
    box.scrollIntoView({
      behavior: "smooth",
      block: "nearest"
    });
  }
};

  const editor = $("[data-vb-editor]");

  function driveFileReferenceFromUrl(value) {
    return parseDriveMediaReference(value) ? String(value) : "";
  }

  function createDriveImageWrapper(img, publicId) {
    const wrapper = document.createElement("div");
    wrapper.className = "vb-drive-image";
    wrapper.setAttribute("contenteditable", "false");
    wrapper.setAttribute("data-vb-image-wrapper", "true");
    wrapper.setAttribute("draggable", "false");
    img.setAttribute("data-drive-file-ref", publicId);
    img.setAttribute("draggable", "false");
    img.draggable = false;
    wrapper.appendChild(img);

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "vb-image-delete";
    removeButton.setAttribute("aria-label", "Xóa ảnh khỏi nội dung và Google Drive");
    removeButton.title = "Xóa ảnh khỏi nội dung và Google Drive";
    removeButton.textContent = "×";
    wrapper.appendChild(removeButton);
    return wrapper;
  }

  function decorateEditorImages() {
    if (!editor) return;
    editor.querySelectorAll("img").forEach((img) => {
      const publicId = img.getAttribute("data-drive-file-ref") || driveFileReferenceFromUrl(img.getAttribute("src"));
      const driveRef = parseDriveMediaReference(publicId);
      if (!driveRef || driveRef.role !== "Teacher" || driveRef.category !== "Imageslession") return;
      const canDelete = role === "admin" || (role === "teacher" && Boolean(uid));
      if (!canDelete) return;

      img.setAttribute("data-drive-file-ref", publicId);
      img.setAttribute("draggable", "false");
      img.draggable = false;

      let wrapper = img.closest(".vb-drive-image");
      if (!wrapper) {
        const parent = img.parentElement;
        const paragraph = img.closest("p");
        const paragraphOnlyImage = paragraph && paragraph !== editor &&
          [...paragraph.childNodes].every((node) => node === img || node.contains?.(img) ||
            (node.nodeType === Node.TEXT_NODE && !node.textContent.trim()));
        const parentOnlyImage = parent && parent !== editor &&
          ["DIV", "SPAN"].includes(parent.tagName) &&
          [...parent.childNodes].every((node) => node === img || (node.nodeType === Node.TEXT_NODE && !node.textContent.trim()));

        if (paragraphOnlyImage) {
          wrapper = document.createElement("div");
          paragraph.replaceWith(wrapper);
          wrapper.appendChild(img);
        } else if (parentOnlyImage) {
          wrapper = document.createElement("div");
          parent.replaceWith(wrapper);
          wrapper.appendChild(img);
        } else {
          wrapper = document.createElement("div");
          img.parentNode.insertBefore(wrapper, img);
          wrapper.appendChild(img);
        }
      } else if (wrapper.tagName !== "DIV") {
        const blockWrapper = document.createElement("div");
        wrapper.replaceWith(blockWrapper);
        blockWrapper.append(...wrapper.childNodes);
        wrapper = blockWrapper;
      }

      wrapper.className = "vb-drive-image";
      wrapper.setAttribute("contenteditable", "false");
      wrapper.setAttribute("data-vb-image-wrapper", "true");
      wrapper.setAttribute("draggable", "false");
      if (!wrapper.querySelector(".vb-image-delete")) {
        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "vb-image-delete";
        removeButton.setAttribute("aria-label", "Xóa ảnh khỏi nội dung và Google Drive");
        removeButton.title = "Xóa ảnh khỏi nội dung và Google Drive";
        removeButton.textContent = "×";
        wrapper.appendChild(removeButton);
      }

      // Luôn có một đoạn văn có thể nhập liệu ngay sau ảnh.
      const next = wrapper.nextElementSibling;
      if (!next || next.matches(".vb-drive-image") || next.getAttribute("contenteditable") === "false") {
        const paragraph = document.createElement("p");
        paragraph.innerHTML = "<br>";
        wrapper.after(paragraph);
      }
    });
  }

  const waitForUser = () => new Promise((resolve) => {
    if (auth.currentUser) return resolve(auth.currentUser);
    let unsubscribe = null;
    unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe?.();
      resolve(user || null);
    }, () => { unsubscribe?.(); resolve(null); });
  });

  function addLinkRow(type, value = "") {
    const holder = $(`[data-vb-links="${type}"]`);
    if (!holder) return;
    const row = document.createElement("div");
    row.className = "vb-link-row";
    row.innerHTML = `<input type="url" data-vb-link-value placeholder="https://…" aria-label="Đường dẫn ${type}" value="${escapeHtml(value)}"><button type="button" class="vb-remove-link" aria-label="Xóa liên kết">×</button>`;
    holder.appendChild(row);
    listen(row.querySelector("button"), "click", () => row.remove());
  }

  function getLinks(type) {
    return [...root.querySelectorAll(`[data-vb-links="${type}"] [data-vb-link-value]`)]
      .map((input) => safeUrl(input.value)).filter(Boolean);
  }

  function clearForm() {
    editing = null;
    $("[data-vb-form]").reset();
    $("[data-vb-uid]").value = uid;
    $("[data-vb-date]").value = todayLocal();
    editor.innerHTML = "";
    LINK_TYPES.forEach((type) => { $(`[data-vb-links="${type}"]`).innerHTML = ""; addLinkRow(type); });
    $("[data-vb-form-title]").textContent = "Thêm văn bản mới";
    $("[data-vb-save]").textContent = "Lưu văn bản";
  }

  function openForm(record = null) {
    clearForm();
    if (record) {
      editing = { ownerUid: record.ownerUid, id: record.id };
      $("[data-vb-form-title]").textContent = "Cập nhật văn bản";
      $("[data-vb-save]").textContent = "Lưu thay đổi";
      $("[data-vb-type]").value = record.loai || "Đề tài";
      $("[data-vb-number]").value = record.so || "";
      $("[data-vb-title]").value = record.tieuDe || "";
      $("[data-vb-date]").value = record.ngayCapNhat || todayLocal();
      editor.innerHTML = sanitizeHtml(record.noiDungHtml || "");
	decorateEditorImages();
	resolveDriveImages(editor);
      LINK_TYPES.forEach((type) => {
        const values = Array.isArray(record[`${type}Links`]) ? record[`${type}Links`] : [];
        $(`[data-vb-links="${type}"]`).innerHTML = "";
        (values.length ? values : [""]).forEach((value) => addLinkRow(type, value));
      });
    }
    $("[data-vb-form-panel]").hidden = false;
    $("[data-vb-form-panel]").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderRows() {
    const body = $("[data-vb-table-body]");
    const query = ($("[data-vb-search]").value || "").trim().toLocaleLowerCase("vi");
    const visible = records.filter((record) => [record.loai, record.so, record.tieuDe, record.ngayCapNhat]
      .join(" ").toLocaleLowerCase("vi").includes(query));
    if (!visible.length) {
      body.innerHTML = `<tr><td colspan="5" class="vb-empty">${records.length ? "Không tìm thấy văn bản phù hợp." : "Chưa có văn bản nào."}</td></tr>`;
      return;
    }
    body.innerHTML = visible.map((record, index) => `
      <tr data-vb-row="${escapeHtml(record.id)}" data-vb-owner="${escapeHtml(record.ownerUid)}">
        <td>${index + 1}</td><td><span class="vb-type-tag">${escapeHtml(record.loai || "—")}</span></td>
        <td><strong class="vb-title-cell">${escapeHtml(record.tieuDe || "Chưa có tiêu đề")}</strong>${record.so ? `<small>Số: ${escapeHtml(record.so)}</small>` : ""}</td>
        <td>${escapeHtml(record.ngayCapNhat || "—")}</td>
        <td><div class="vb-row-actions"><button type="button" data-vb-action="view">Xem</button><button type="button" data-vb-action="edit">Sửa</button><button type="button" data-vb-action="delete">Xóa</button></div></td>
      </tr>`).join("");
  }

  async function loadRecords() {
    const path = role === "admin" ? "hanhchinh/vanban" : `hanhchinh/vanban/${uid}`;
    const snapshot = await get(ref(db, path));
    const data = snapshot.exists() ? snapshot.val() : {};
    const result = [];
    if (role === "admin") {
      Object.entries(data || {}).forEach(([ownerUid, ownerDocs]) => {
        Object.entries(ownerDocs || {}).forEach(([id, value]) => {
          if (value && typeof value === "object") result.push({ ...value, id, ownerUid });
        });
      });
    } else {
      Object.entries(data || {}).forEach(([id, value]) => {
        if (value && typeof value === "object") result.push({ ...value, id, ownerUid: uid });
      });
    }
    records = result.sort((a, b) => String(b.updatedAtText || b.ngayCapNhat || "").localeCompare(String(a.updatedAtText || a.ngayCapNhat || "")));
    renderRows();
    $("[data-vb-list-caption]").textContent = role === "admin"
      ? `Tổng cộng ${records.length} văn bản của tất cả tài khoản`
      : `${records.length} văn bản do anh/chị tạo`;
  }

  function saveSelection() {
    const selection = window.getSelection();
    if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) return;
    savedRange = selection.getRangeAt(0).cloneRange();
  }

  function restoreSelection() {
    editor.focus();
    const selection = window.getSelection();
    if (!selection) return;
    if (savedRange && editor.contains(savedRange.startContainer) && editor.contains(savedRange.endContainer)) {
      selection.removeAllRanges();
      selection.addRange(savedRange);
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    savedRange = range.cloneRange();
  }

  function placeCaretAtStart(element) {
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    savedRange = range.cloneRange();
  }

  function insertHtml(html) {
    restoreSelection();
    const clean = sanitizeHtml(html);
    if (document.queryCommandSupported?.("insertHTML")) {
      document.execCommand("insertHTML", false, clean);
    } else {
      const range = window.getSelection()?.getRangeAt(0);
      if (range) {
        const fragment = range.createContextualFragment(clean);
        range.deleteContents();
        range.insertNode(fragment);
      } else editor.insertAdjacentHTML("beforeend", clean);
    }
    decorateEditorImages();
    resolveDriveImages(editor);
    saveSelection();
  }

  function insertDriveImageAtCaret(imageUrl, publicId, fileName) {
    restoreSelection();
    const selection = window.getSelection();
    if (!selection?.rangeCount) throw new Error("Không xác định được vị trí chèn ảnh. Anh đặt con trỏ trong ô Nội dung rồi thử lại.");

    const range = selection.getRangeAt(0);
    if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) {
      throw new Error("Vị trí chèn ảnh không còn nằm trong ô Nội dung. Anh đặt lại con trỏ rồi thử lại.");
    }
    if (!range.collapsed) range.deleteContents();

    const image = document.createElement("img");
    image.src = imageUrl;
    image.alt = fileName || "Hình ảnh văn bản";
    image.setAttribute("data-drive-file-ref", publicId);
    image.setAttribute("draggable", "false");
    image.draggable = false;
    image.style.maxWidth = "100%";
    image.style.height = "auto";
    const wrapper = createDriveImageWrapper(image, publicId);

    const block = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer.closest?.("p, div, h1, h2, h3, h4, blockquote, li, td, th")
      : range.startContainer.parentElement?.closest("p, div, h1, h2, h3, h4, blockquote, li, td, th");

    let continuation;
    if (block && block !== editor && editor.contains(block)) {
      const afterRange = range.cloneRange();
      afterRange.setEnd(block, block.childNodes.length);
      const afterContent = afterRange.extractContents();

      continuation = document.createElement(block.tagName === "DIV" ? "div" : "p");
      if (afterContent.childNodes.length) continuation.appendChild(afterContent);
      else continuation.innerHTML = "<br>";

      if (!block.textContent.trim() && !block.querySelector("img, table, iframe, .vb-drive-image")) {
        block.innerHTML = "<br>";
      }

      if (block.tagName === "TD" || block.tagName === "TH") {
        block.append(wrapper, continuation);
      } else if (block.tagName === "LI") {
        const imageItem = document.createElement("li");
        const textItem = document.createElement("li");
        imageItem.appendChild(wrapper);
        textItem.appendChild(continuation);
        block.after(imageItem, textItem);
        continuation = textItem;
      } else {
        block.after(wrapper, continuation);
      }
    } else {
      const afterRange = range.cloneRange();
      afterRange.setEnd(editor, editor.childNodes.length);
      const afterContent = afterRange.extractContents();
      range.insertNode(wrapper);
      continuation = document.createElement("p");
      if (afterContent.childNodes.length) continuation.appendChild(afterContent);
      else continuation.innerHTML = "<br>";
      wrapper.after(continuation);
    }

    placeCaretAtStart(continuation);
  }

async function uploadPastedImage(file) {
  if (!file || !file.type.startsWith("image/")) return;

  message("Đang tải ảnh dán lên Google Drive…", "info");

  const uploaded = await uploadGoogleDriveFile(file, {
    role: "Teacher",
    category: "Imageslession"
  });

  const fileId = String(uploaded?.id || "");
  if (!fileId) {
    throw new Error("Không nhận được mã tệp ảnh Google Drive.");
  }

  const publicId = `gdrive://Teacher/Imageslession/${fileId}`;

  const blob = await getGoogleDriveFileBlob({
    role: "Teacher",
    category: "Imageslession",
    fileId
  });

  const imageUrl = URL.createObjectURL(blob);

  driveObjectUrls.set(
    `Teacher/Imageslession/${fileId}`,
    imageUrl
  );

  insertDriveImageAtCaret(
    imageUrl,
    publicId,
    uploaded.name || file.name || "Ảnh dán"
  );

  message("Đã tải ảnh dán lên Google Drive.", "success");
}

  function openUrlDialog(action) {
    saveSelection();
    urlAction = action;
    const headings = { pdf: "Chèn tài liệu PDF", flip: "Chèn FlipHTML5", youtube: "Chèn video YouTube", link: "Chèn liên kết" };
    $("[data-vb-url-heading]").textContent = headings[action] || "Chèn liên kết";
    $("[data-vb-url-input]").value = "";
    $("[data-vb-url-modal]").hidden = false;
    $("[data-vb-url-input]").focus();
  }

  function handleInsertUrl(url, label) {
    const safe = safeUrl(url);
    if (!safe) throw new Error("Đường dẫn không hợp lệ. Vui lòng dùng URL http hoặc https.");
    if (urlAction === "pdf") {
      // Google Drive share URL (/view) must be converted to its embeddable /preview URL.
      const drivePreview = googleDrivePreviewUrl(safe);
      const previewUrl = drivePreview || safe;
      const displayName = escapeHtml(label || "Tài liệu PDF");
      insertHtml(`<section class="vb-pdf-embed" contenteditable="false" style="display:block;width:100%;margin:14px 0;padding:10px;border:1px solid #d5dee8;border-radius:8px;box-sizing:border-box;"><p style="margin:0 0 8px;font-weight:600;">📕 ${displayName}</p><iframe src="${escapeHtml(previewUrl)}" title="${displayName}" width="100%" height="620" loading="lazy" allow="autoplay" allowfullscreen></iframe><p style="margin:8px 0 0;font-size:12px;"><a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">Mở tài liệu trong Google Drive</a></p></section><p><br></p>`);
    } else if (urlAction === "flip") {
      insertHtml(`<div><p><a href="${escapeHtml(safe)}" target="_blank">📖 ${escapeHtml(label || "Mở tài liệu FlipHTML5")}</a></p><iframe src="${escapeHtml(safe)}" title="FlipHTML5" width="100%" height="620"></iframe></div>`);
    } else if (urlAction === "youtube") {
      const embed = youtubeEmbedUrl(safe);
      if (!embed) throw new Error("Không nhận diện được đường dẫn YouTube. Hãy dùng link youtube.com hoặc youtu.be.");
      insertHtml(`<div><iframe src="${embed}" title="Video YouTube" width="100%" height="360" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`);
    } else {
      insertHtml(`<a href="${escapeHtml(safe)}" target="_blank">${escapeHtml(label || safe)}</a>`);
    }
  }

  function previewRecord(record) {
    $("[data-vb-preview-title]").textContent = record.tieuDe || "Xem trước văn bản";
    $("[data-vb-preview-meta]").textContent = `${record.loai || ""}${record.so ? ` · Số ${record.so}` : ""}${record.ngayCapNhat ? ` · ${record.ngayCapNhat}` : ""}`;
    const previewContent = $("[data-vb-preview-content]");
    previewContent.innerHTML = sanitizeHtml(record.noiDungHtml || "");
    resolveDriveImages(previewContent);
    const media = [];
    (record.audioLinks || []).forEach((url) => media.push(`<audio controls preload="none" src="${escapeHtml(safeUrl(url))}"></audio>`));
    (record.videoLinks || []).forEach((url) => media.push(`<video controls preload="metadata" src="${escapeHtml(safeUrl(url))}"></video>`));
    (record.youtubeLinks || []).forEach((url) => {
      const embed = youtubeEmbedUrl(url);
      if (embed) media.push(`<iframe src="${embed}" title="YouTube" allowfullscreen></iframe>`);
      else media.push(`<a href="${escapeHtml(safeUrl(url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`);
    });
    $("[data-vb-preview-media]").innerHTML = media.length ? `<h4>Tệp nghe nhìn</h4>${media.join("")}` : "";
    $("[data-vb-modal]").hidden = false;
  }

  function collectDriveImageReferences(html) {
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    const publicIds = new Set();

    doc.querySelectorAll("img").forEach((image) => {
      const publicId = image.getAttribute("data-drive-file-ref") ||
        driveFileReferenceFromUrl(image.getAttribute("src"));

      // Chỉ thu gom ảnh thuộc kho ảnh dùng cho văn bản hội thảo.
      const driveRef = parseDriveMediaReference(publicId);
      if (driveRef?.role === "Teacher" && driveRef.category === "Imageslession") {
        publicIds.add(publicId);
      }
    });

    return [...publicIds];
  }

  async function deleteRecord(record, deleteButton = null) {
    if (!(role === "admin" || record.ownerUid === uid)) {
      message("Anh/chị không có quyền xóa văn bản này.", "error"); return;
    }

    const publicIds = collectDriveImageReferences(record.noiDungHtml || "");
    const imageCountText = publicIds.length
      ? ` Toàn bộ ${publicIds.length} ảnh trong văn bản cũng sẽ được xóa khỏi Google Drive.`
      : " Văn bản không có ảnh Google Drive cần dọn.";

    if (!window.confirm(`Xóa văn bản “${record.tieuDe || "không có tiêu đề"}”?${imageCountText} Thao tác này không thể hoàn tác.`)) return;

    if (deleteButton) {
      deleteButton.disabled = true;
      deleteButton.dataset.originalText = deleteButton.textContent;
      deleteButton.textContent = "Đang xóa…";
    }

    try {
      // Giáo viên chỉ được xóa ảnh thuộc thư mục UID của chính mình.
      // Kiểm tra trước toàn bộ danh sách để tránh xóa dở dang do ảnh không đúng chủ sở hữu.
      // Xóa từng ảnh trước. Worker coi kết quả 'not found' là đã xóa,
      // nên có thể thử lại an toàn nếu lần trước bị gián đoạn giữa chừng.
      for (let index = 0; index < publicIds.length; index += 1) {
        const publicId = publicIds[index];
        message(`Đang dọn ảnh Google Drive ${index + 1}/${publicIds.length}…`, "info");
        try {
          const driveRef = getTeacherDriveRef(publicId);
	  if (!driveRef) {
  	  throw new Error(`Không nhận diện được ảnh Google Drive: ${publicId}`);
	  }
	  await deleteGoogleDriveFile(driveRef);
        } catch (error) {
          throw new Error(`Đã dọn ${index}/${publicIds.length} ảnh. Ảnh thứ ${index + 1} chưa xóa được (${publicId}). Văn bản vẫn được giữ trong Firebase; anh có thể nhấn Xóa lại sau khi xử lý lỗi. Chi tiết: ${error.message || "lỗi Google Drive"}`);
        }
      }

      // Chỉ xóa bản ghi Firebase sau khi tất cả ảnh đã được Google Drive xác nhận xóa.
      await remove(ref(db, `hanhchinh/vanban/${record.ownerUid}/${record.id}`));
      records = records.filter((item) => !(item.id === record.id && item.ownerUid === record.ownerUid));
      renderRows();
      message(`Đã xóa văn bản${publicIds.length ? ` và dọn ${publicIds.length} ảnh khỏi Google Drive` : ""}.`, "success");
    } finally {
      if (deleteButton?.isConnected) {
        deleteButton.disabled = false;
        deleteButton.textContent = deleteButton.dataset.originalText || "Xóa";
        delete deleteButton.dataset.originalText;
      }
    }
  }

  function findRecord(row) {
    return records.find((record) => record.id === row.dataset.vbRow && record.ownerUid === row.dataset.vbOwner);
  }

  try {
    const user = await waitForUser();
    if (!user) throw new Error("Không tìm thấy phiên đăng nhập. Vui lòng đăng nhập lại.");
    uid = user.uid;
    if (uid === ADMIN_UID) {
      const snapshot = await get(ref(db, `users/admin/${uid}`));
      const account = snapshot.exists() ? snapshot.val() : null;
      if (!account || account.role !== "admin" || account.status !== "active") {
        throw new Error("Tài khoản Admin không hợp lệ hoặc đã bị khóa.");
      }
      role = "admin";
    } else {
      const snapshot = await get(ref(db, `users/teacher/${uid}`));
      const account = snapshot.exists() ? snapshot.val() : null;
      if (!account || account.role !== "teacher" || account.status !== "active") {
        throw new Error("Tài khoản không có quyền Giáo viên hoặc đã bị khóa.");
      }
      role = "teacher";
    }
    if (destroyed) return () => {};
    $("[data-vb-uid]").value = uid;
    $("[data-vb-role]").textContent = role === "admin" ? "ADMIN · Toàn quyền" : "GIÁO VIÊN";
    $("[data-vb-new]").hidden = false;
    clearForm();
    await loadRecords();
    message("Đã tải dữ liệu văn bản.", "success");
  } catch (error) {
    console.error("VĂN BẢN: Lỗi khởi tạo", error);
    message(error.message || "Không thể khởi tạo tab Văn bản.", "error");
    $("[data-vb-new]").disabled = true;
    $("[data-vb-table-body]").innerHTML = `<tr><td colspan="5" class="vb-empty">Không thể tải dữ liệu.</td></tr>`;
  }

  listen($("[data-vb-new]"), "click", () => openForm());
  listen($("[data-vb-close-form]"), "click", () => { $("[data-vb-form-panel]").hidden = true; });
  listen($("[data-vb-cancel]"), "click", () => { $("[data-vb-form-panel]").hidden = true; });
  listen($("[data-vb-search]"), "input", renderRows);
  listen(root, "click", async (event) => {
    const imageDelete = event.target.closest(".vb-image-delete");
    if (imageDelete) {
      event.preventDefault();
      event.stopPropagation();
      const wrapper = imageDelete.closest(".vb-drive-image");
      const image = wrapper?.querySelector("img[data-drive-file-ref]");
      const publicId = image?.getAttribute("data-drive-file-ref") || "";
      if (!publicId) {
        message("Không xác định được mã tệp Google Drive của ảnh nên chưa thể xóa.", "error");
        return;
      }
      if (!window.confirm("Xóa ảnh này khỏi nội dung và Google Drive? Thao tác không thể hoàn tác.")) return;
      imageDelete.disabled = true;
      try {
        const driveRef = getTeacherDriveRef(publicId);
if (!driveRef) {
  throw new Error("Không nhận diện được ảnh Google Drive.");
}

await deleteGoogleDriveFile(driveRef);

const key = `${driveRef.role}/${driveRef.category}/${driveRef.fileId}`;
const objectUrl = driveObjectUrls.get(key);

if (objectUrl) {
  URL.revokeObjectURL(objectUrl);
  driveObjectUrls.delete(key);
}

wrapper.remove();
saveSelection();
message("Đã xóa ảnh khỏi nội dung và Google Drive.", "success");

      } catch (error) {
        console.error("VĂN BẢN: Lỗi xóa ảnh Google Drive", error);
        imageDelete.disabled = false;
        message(error.message || "Không thể xóa ảnh trên Google Drive. Ảnh vẫn được giữ trong nội dung.", "error");
      }
      return;
    }

    const add = event.target.closest("[data-vb-add]");
    if (add) { addLinkRow(add.dataset.vbAdd); return; }
    const insert = event.target.closest("[data-vb-insert]");
    if (insert) {
      if (insert.dataset.vbInsert === "image") {
        saveSelection();
        $("[data-vb-image-file]")?.click();
      } else {
        openUrlDialog(insert.dataset.vbInsert);
      }
      return;
    }
    const action = event.target.closest("[data-vb-action]");
    if (action) {
      const record = findRecord(action.closest("tr"));
      if (!record) return;
      try {
        if (action.dataset.vbAction === "view") previewRecord(record);
        if (action.dataset.vbAction === "edit") {
          if (role !== "admin" && record.ownerUid !== uid) throw new Error("Anh/chị chỉ được sửa văn bản do mình tạo.");
          openForm(record);
        }
        if (action.dataset.vbAction === "delete") await deleteRecord(record, action);
      } catch (error) { message(error.message || "Không thể thực hiện thao tác.", "error"); }
    }
  });

  listen($("[data-vb-form]"), "submit", async (event) => {
    event.preventDefault();
    const saveButton = $("[data-vb-save]");
    if (!$("[data-vb-title]").value.trim()) { message("Vui lòng nhập tiêu đề văn bản.", "error"); return; }
    if (!$("[data-vb-date]").value) { message("Vui lòng chọn ngày cập nhật.", "error"); return; }
    if (editing && role !== "admin" && editing.ownerUid !== uid) { message("Anh/chị không có quyền sửa văn bản này.", "error"); return; }
    const payload = {
      ownerUid: editing?.ownerUid || uid,
      ownerRole: editing ? (records.find((r) => r.id === editing.id && r.ownerUid === editing.ownerUid)?.ownerRole || "teacher") : role,
      loai: $("[data-vb-type]").value,
      so: $("[data-vb-number]").value.trim(),
      tieuDe: $("[data-vb-title]").value.trim(),
      audioLinks: getLinks("audio"),
      videoLinks: getLinks("video"),
      youtubeLinks: getLinks("youtube"),
      ngayCapNhat: $("[data-vb-date]").value,
      noiDungHtml: sanitizeHtml(editor.innerHTML),
      updatedAt: serverTimestamp(),
      updatedAtText: new Date().toISOString()
    };
    saveButton.disabled = true;
    try {
      const docRef = editing
        ? ref(db, `hanhchinh/vanban/${editing.ownerUid}/${editing.id}`)
        : push(ref(db, `hanhchinh/vanban/${uid}`));
      if (editing) await update(docRef, payload);
      else await set(docRef, { ...payload, createdAt: serverTimestamp() });
      $("[data-vb-form-panel]").hidden = true;
      await loadRecords();
      message(editing ? "Đã cập nhật văn bản." : "Đã lưu văn bản mới.", "success");
      clearForm();
    } catch (error) {
      console.error("VĂN BẢN: Lỗi lưu", error);
      message(`Không thể lưu văn bản: ${error.message || "Lỗi Database"}`, "error");
    } finally { saveButton.disabled = false; }
  });

  listen(root, "mousedown", (event) => {
    if (event.target.closest(".vb-toolbar, [data-vb-insert=\"image\"]")) saveSelection();
  });
  listen($("[data-vb-image-file]"), "change", async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    const insertButton = $("[data-vb-insert=\"image\"]");
    if (!file.type.startsWith("image/")) {
      message("Vui lòng chọn một tệp hình ảnh.", "error");
      input.value = "";
      return;
    }

    if (insertButton) insertButton.disabled = true;
    message("Đang tải ảnh lên Google Drive…", "info");

try {
  const uploaded = await uploadGoogleDriveFile(file, {
    role: "Teacher",
    category: "Imageslession"
  });

  const fileId = String(uploaded?.id || "");
  if (!fileId) {
    throw new Error("Tải ảnh lên nhưng không nhận được mã tệp Google Drive.");
  }

  const publicId = `gdrive://Teacher/Imageslession/${fileId}`;

  const blob = await getGoogleDriveFileBlob({
    role: "Teacher",
    category: "Imageslession",
    fileId
  });

  const imageUrl = URL.createObjectURL(blob);

  driveObjectUrls.set(
    `Teacher/Imageslession/${fileId}`,
    imageUrl
  );

  insertDriveImageAtCaret(
    imageUrl,
    publicId,
    uploaded.name || file.name || "Hình ảnh văn bản"
  );
      message("Đã tải ảnh lên. Anh có thể nhập hoặc dán Word ngay ở dòng bên dưới ảnh.", "success");
    } catch (error) {
      console.error("VĂN BẢN: Lỗi tải ảnh", error);
      message(error.message || "Không thể tải ảnh lên. Vui lòng thử lại.", "error");
    } finally {
      if (insertButton) insertButton.disabled = false;
      input.value = "";
    }
  });

  listen(editor, "keyup", saveSelection);
  listen(editor, "mouseup", saveSelection);
  listen(editor, "input", saveSelection);
  listen(editor, "dragstart", (event) => {
    if (event.target.closest?.("img, .vb-drive-image")) event.preventDefault();
  });


  listen(editor, "paste", async (event) => {
  const clipboard = event.clipboardData;
  if (!clipboard) return;

  const html = clipboard.getData("text/html") || "";
  const text = clipboard.getData("text/plain") || "";

  let imageFile = null;

  // Cách 1: Đọc ảnh trực tiếp từ clipboard.files.
  imageFile = Array.from(clipboard.files || []).find(
    file => file.type.startsWith("image/")
  ) || null;

  // Cách 2: Đọc ảnh từ clipboard.items.
  if (!imageFile) {
    for (const item of Array.from(clipboard.items || [])) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        imageFile = item.getAsFile();
        if (imageFile) break;
      }
    }
  }

  // Cách 3: Đọc ảnh Data URL trong HTML.
  if (!imageFile && html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const src = doc.querySelector("img")?.getAttribute("src") || "";

    if (src.startsWith("data:image/")) {
      try {
        const response = await fetch(src);
        const blob = await response.blob();

        imageFile = new File(
          [blob],
          `anh-chup-man-hinh-${Date.now()}.png`,
          { type: blob.type || "image/png" }
        );
      } catch (error) {
        console.error("Không đọc được ảnh clipboard:", error);
      }
    }
  }

  if (imageFile) {
    event.preventDefault();
    saveSelection();

    try {
      await uploadPastedImage(imageFile);
    } catch (error) {
      console.error("Lỗi tải ảnh clipboard:", error);
      message(error.message || "Không thể tải ảnh lên Google Drive.", "error");
    }

    return;
  }

  // Không nhận diện được ảnh thì vẫn giữ nguyên chức năng dán HTML/văn bản.
  if (html) {
    event.preventDefault();
    insertHtml(html);
    return;
  }

  if (text) {
    event.preventDefault();
    insertHtml(escapeHtml(text).replace(/\r?\n/g, "<br>"));
  }
});

  root.querySelectorAll("[data-vb-command]").forEach((button) => listen(button, "click", () => {
    restoreSelection(); document.execCommand(button.dataset.vbCommand, false, null); saveSelection();
  }));
  listen($("[data-vb-format]"), "change", (event) => { restoreSelection(); document.execCommand("formatBlock", false, event.target.value); saveSelection(); });
  listen($("[data-vb-font]"), "change", (event) => { restoreSelection(); document.execCommand("fontName", false, event.target.value); saveSelection(); });
  listen($("[data-vb-size]"), "change", (event) => { restoreSelection(); document.execCommand("fontSize", false, event.target.value); saveSelection(); });
  listen($("[data-vb-color]"), "input", (event) => { restoreSelection(); document.execCommand("foreColor", false, event.target.value); saveSelection(); });
  listen($("[data-vb-highlight]"), "input", (event) => { restoreSelection(); document.execCommand("hiliteColor", false, event.target.value); saveSelection(); });
  listen($("[data-vb-link]"), "click", () => openUrlDialog("link"));
  listen($("[data-vb-url-form]"), "submit", (event) => {
    event.preventDefault();
    try {
      handleInsertUrl($("[data-vb-url-input]").value, $("[data-vb-url-label-wrap] input").value.trim());
      $("[data-vb-url-modal]").hidden = true;
    } catch (error) { message(error.message, "error"); }
  });
  root.querySelectorAll("[data-vb-close-url]").forEach((button) => listen(button, "click", () => { $("[data-vb-url-modal]").hidden = true; }));
  listen($("[data-vb-preview]"), "click", () => previewRecord({
    loai: $("[data-vb-type]").value, so: $("[data-vb-number]").value,
    tieuDe: $("[data-vb-title]").value, ngayCapNhat: $("[data-vb-date]").value,
    noiDungHtml: editor.innerHTML, audioLinks: getLinks("audio"), videoLinks: getLinks("video"), youtubeLinks: getLinks("youtube")
  }));
  listen($("[data-vb-close-preview]"), "click", () => { $("[data-vb-modal]").hidden = true; });
  listen($("[data-vb-modal]"), "click", (event) => { if (event.target === $("[data-vb-modal]")) $("[data-vb-modal]").hidden = true; });
  listen($("[data-vb-url-modal]"), "click", (event) => { if (event.target === $("[data-vb-url-modal]")) $("[data-vb-url-modal]").hidden = true; });

  return () => {
  destroyed = true;
  cleanups.forEach((cleanup) => { try { cleanup(); } catch {} });
  cleanups.length = 0;

  driveObjectUrls.forEach(url => URL.revokeObjectURL(url));
  driveObjectUrls.clear();
};
}
