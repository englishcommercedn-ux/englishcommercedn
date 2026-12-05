import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { esc, cleanHTML, plainText, makeId, formatDateTime } from "./kiemtra/kiemtra-utils.js";
import { uploadGoogleDriveFile, getGoogleDriveFileBlob, deleteGoogleDriveFile} from "../../../scripts/googleDriveService.js";
import { loadTeacherExams, loadTeacherExam, saveTeacherExam, isExamLocked, formatExamLockTime, formatExamUnlockTime, setExamOpen, deleteTeacherExam, setAllExamsOpen} from "./kiemtra/kiemtra-data.js";
import { createExamStatus } from "./kiemtra/kiemtra-status.js";
import { createExamAIImporter } from "./kiemtra/kiemtra-ai.js";
import { createExamEditorHelpers } from "./kiemtra/exam-editor-shared.js";

export async function initKiemTraVanDap(container) {
  const root = container.matches?.("[data-teacher-kiemtravandap]")
    ? container
    : container.querySelector("[data-teacher-kiemtravandap]");
  if (!root) return;

  const $ = selector => root.querySelector(selector);
  const cleanups = [];
  const listen = (el, event, fn) => {
    if (!el) return;
    el.addEventListener(event, fn);
    cleanups.push(() => el.removeEventListener(event, fn));
  };
  let uid = null;
  let destroyed = false;
  let toastTimer = null;
  let editingId = null;
  let allExams = {};
  let oralExams = {};
  const catalogs = { subjects: {}, classes: {}, terms: {} };

  const toast = (message, error = false) => {
    const node = $("#ktToast");
    if (!node) return;
    node.textContent = message;
    node.classList.toggle("error", error);
    node.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove("show"), 3500);
  };

  

  

  

  // Bộ soạn thảo riêng cho từng câu tự luận.
  const oralWrap = $("#ktEssayList");
  let oralQuestions = [];
  let activeEditor = null;
  let savedRange = null;
  const { waitForUser, loadCatalogs, rememberSelection, restoreSelection, updateEndTime } = createExamEditorHelpers({
    auth, db, ref, get, esc, catalogs, $,
    getSavedRange: () => savedRange,
    setSavedRange: value => { savedRange = value; }
  });
  // Làm sạch HTML nhưng giữ metadata ảnh/media Google Drive.
  function cleanOralHTML(html = "") {
    return cleanHTML(html, {
      preserveDriveMedia: true
    });
  }

  
  
  function insertHTML(target, html) {
    restoreSelection(target);
    document.execCommand("insertHTML", false, html);
    const item = oralQuestions.find(x => x.id === target.dataset.id);
    if (item) item.content = target.innerHTML;
  }
  function paste(event, target) {
    event.preventDefault();
    const html = event.clipboardData?.getData("text/html");
    const text = event.clipboardData?.getData("text/plain") || "";
    document.execCommand("insertHTML", false, html ? cleanOralHTML(html) : esc(text).replace(/\r?\n/g, "<br>"));
    const item = oralQuestions.find(x => x.id === target.dataset.id);
    if (item) item.content = target.innerHTML;
  }
  function renderOralQuestions() {
    oralWrap.innerHTML = oralQuestions.map((item, index) => `
      <article class="kto-oral-item" data-essay-card="${esc(item.id)}">
        <div class="bg-panel-heading">
	<strong>Câu hỏi vấn đáp ${index + 1}</strong>
          <label class="bg-field kto-oral-score"><span>Điểm câu này</span><input type="number" min="0" max="100" step="0.25" value="${Number(item.score || 0)}" data-score-id="${esc(item.id)}"></label>
          <button type="button" class="bg-btn kto-remove" data-remove-id="${esc(item.id)}">Xóa câu</button>
        </div>
        <div class="kto-editor-panel">
          <div class="kto-toolbar">
            <button type="button" class="bg-btn" data-command="bold" data-editor-id="${esc(item.id)}"><b>B</b></button>
            <button type="button" class="bg-btn" data-command="italic" data-editor-id="${esc(item.id)}"><i>I</i></button>
            <button type="button" class="bg-btn" data-command="underline" data-editor-id="${esc(item.id)}"><u>U</u></button>
            <button type="button" class="bg-btn" data-image-id="${esc(item.id)}">Chèn ảnh</button>
            <button type="button" class="bg-btn" data-link-id="${esc(item.id)}">Chèn liên kết / YouTube</button>
          </div>
          <div class="kto-content" contenteditable="true" spellcheck="true" data-id="${esc(item.id)}">${cleanOralHTML(item.content || "")}</div>
        </div>
      </article>`).join("") || "<p>Chưa có câu hỏi vấn đáp. Nhấn “Thêm câu hỏi” để bắt đầu.</p>";
    updateOralTotal();
    resolveDriveMedia(oralWrap);
  }
  function addOralQuestion(item = {}) {
    const id = item.id || makeId("essay");
    oralQuestions.push({ id, content: item.content || "", score: Number(item.score || 0) });
    renderOralQuestions();
    requestAnimationFrame(() => {
      const editor = oralWrap.querySelector(`[data-id="${CSS.escape(id)}"]`);
      editor?.focus();
      editor?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
  function setOralQuestions(items = []) {
    oralQuestions = items.map(item => typeof item === "string"
      ? { id: makeId("essay"), content: item, score: 0 }
      : { id: item.id || makeId("essay"), content: item.content || "", score: Number(item.score || 0) });
    renderOralQuestions();
  }
    function getOralQuestions() {
    return oralQuestions.map(item => ({
      ...item,
      content: cleanOralHTML(item.content),
      score: Number(item.score || 0)
    }));
  }
  function updateOralTotal() {
    const total = oralQuestions.reduce((sum, item) => sum + Number(item.score || 0), 0);
    $("#ktEssayTotal").textContent = total.toFixed(2).replace(/\.00$/, "");
  }

  listen(oralWrap, "input", event => {
    const editor = event.target.closest(".kto-content");
    if (!editor) return;
    const item = oralQuestions.find(x => x.id === editor.dataset.id);
    if (item) item.content = editor.innerHTML;
    rememberSelection(editor);
  });
  listen(oralWrap, "paste", event => {
    const editor = event.target.closest(".kto-content");
    if (editor) paste(event, editor);
  });
  listen(oralWrap, "keyup", event => {
    const editor = event.target.closest(".kto-content");
    if (editor) rememberSelection(editor);
  });
  listen(oralWrap, "mouseup", event => {
    const editor = event.target.closest(".kto-content");
    if (editor) rememberSelection(editor);
  });
  listen(oralWrap, "change", event => {
    const input = event.target.closest("[data-score-id]");
    if (!input) return;
    const item = oralQuestions.find(x => x.id === input.dataset.scoreId);
    if (item) item.score = Number(input.value || 0);
    updateOralTotal();
  });
  listen(oralWrap, "click", event => {
    const remove = event.target.closest("[data-remove-id]");
    if (remove) {
      oralQuestions = oralQuestions.filter(x => x.id !== remove.dataset.removeId);
      renderOralQuestions();
      return;
    }
    const command = event.target.closest("[data-command]");
    if (command) {
      const target = oralWrap.querySelector(`[data-id="${CSS.escape(command.dataset.editorId)}"]`);
      if (target) { restoreSelection(target); document.execCommand(command.dataset.command, false, null); const item = oralQuestions.find(x => x.id === target.dataset.id); if (item) item.content = target.innerHTML; }
      return;
    }
    const image = event.target.closest("[data-image-id]");
    if (image) {
      activeEditor = oralWrap.querySelector(`[data-id="${CSS.escape(image.dataset.imageId)}"]`);
      if (activeEditor) rememberSelection(activeEditor);
      $("#ktlImageFile").click();
      return;
    }
    const link = event.target.closest("[data-link-id]");
    if (link) {
      const target = oralWrap.querySelector(`[data-id="${CSS.escape(link.dataset.linkId)}"]`);
      if (!target) return;
      activeEditor = target;
      rememberSelection(target);
      const raw = prompt("Nhập URL HTTPS hoặc liên kết YouTube:");
      if (!raw) return;
      try {
        const url = new URL(raw.trim());
        if (url.protocol !== "https:") throw new Error("Chỉ hỗ trợ HTTPS.");
        const host = url.hostname.toLowerCase();
        let html;
        if (host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com")) {
          const videoId = host === "youtu.be" ? url.pathname.slice(1).split("/")[0] : (url.searchParams.get("v") || url.pathname.match(/\/(?:embed|shorts)\/([\w-]{11})/)?.[1]);
          if (!/^[\w-]{11}$/.test(videoId || "")) throw new Error("Không nhận diện được mã video YouTube.");
          html = `<iframe src="https://www.youtube-nocookie.com/embed/${videoId}" title="Video YouTube" width="560" height="315" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`;
        } else {
          html = `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(url.href)}</a>`;
        }
        insertHTML(target, html);
      } catch (error) { toast(error.message || "Liên kết không hợp lệ.", true); }
    }
  });
  listen($("#ktAddEssay"), "click", () => addOralQuestion());
  listen($("#ktlImageFile"), "change", () => {
    const file = $("#ktlImageFile").files?.[0];
    if (!file || !activeEditor) return;
    if (!file.type.startsWith("image/")) { toast("Vui lòng chọn tệp ảnh.", true); return; }
    if (file.size > 3 * 1024 * 1024) { toast("Ảnh chèn trực tiếp tối đa 3 MB.", true); return; }
    const reader = new FileReader();
    reader.onload = () => {
      insertHTML(activeEditor, `<img src="${reader.result}" alt="Ảnh câu hỏi" style="max-width:100%;height:auto">`);
      $("#ktlImageFile").value = "";
    };
    reader.onerror = () => toast("Không đọc được tệp ảnh.", true);
    reader.readAsDataURL(file);
  });

  const editorApi = {
  setEssays: setOralQuestions,
  getEssays: getOralQuestions,
  updateEssayTotal: updateOralTotal
};

const oralContentEditor = $("#ktOralContent");

let oralContentRange = null;
const oralContentObjectUrls = new Map();
// =====================================================
// CHỌN VÀ XÓA MEDIA GOOGLE DRIVE
// =====================================================

let selectedDriveMedia = null;

const driveMediaDeleteButton = document.createElement("button");

driveMediaDeleteButton.type = "button";
driveMediaDeleteButton.className = "bg-btn";
driveMediaDeleteButton.textContent = "Xóa ảnh/clip đã chọn";
driveMediaDeleteButton.disabled = true;
driveMediaDeleteButton.title =
  "Chọn ảnh, audio hoặc video Google Drive rồi nhấn để xóa";

$("#ktOralInsertImage")?.insertAdjacentElement(
  "afterend",
  driveMediaDeleteButton
);

function clearDriveMediaSelection() {
  if (selectedDriveMedia) {
    selectedDriveMedia.style.outline = "";
  }

  selectedDriveMedia = null;
  driveMediaDeleteButton.disabled = true;
}

function rememberOralContentRange() {
  const selection = window.getSelection();

  if (
    selection?.rangeCount &&
    oralContentEditor.contains(selection.anchorNode)
  ) {
    oralContentRange = selection.getRangeAt(0).cloneRange();
  }
}

function restoreOralContentRange() {
  oralContentEditor.focus();

  if (!oralContentRange) return;

  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(oralContentRange);
}

function saveOralContentHTML() {
  const clone = oralContentEditor.cloneNode(true);

  // Không lưu URL blob tạm thời vào Firebase.
  clone.querySelectorAll("[src^='blob:']").forEach(el => {
    el.removeAttribute("src");
  });

    return cleanOralHTML(clone.innerHTML);
}

function insertOralContentHTML(html) {
  restoreOralContentRange();
  document.execCommand("insertHTML", false, html);
  rememberOralContentRange();
}

async function resolveDriveMedia(container) {
    if (!container) return;

  const elements = container.querySelectorAll(
    "[data-drive-file-id]"
  );

  for (const el of elements) {
    const fileId = el.dataset.driveFileId;
    const role = el.dataset.driveRole;
    const category = el.dataset.driveCategory;

    if (!fileId || !role || !category) continue;

    const cacheKey = `${role}/${category}/${fileId}`;

    try {
      let objectUrl = oralContentObjectUrls.get(cacheKey);

      if (!objectUrl) {
        const blob = await getGoogleDriveFileBlob({
          role,
          category,
          fileId
        });

        objectUrl = URL.createObjectURL(blob);
        oralContentObjectUrls.set(cacheKey, objectUrl);
      }

      el.setAttribute("src", objectUrl);
    } catch (error) {
      console.error("Không tải được media Google Drive:", fileId, error);
      el.setAttribute("title", "Không tải được tệp từ Google Drive");
    }
  }
}

async function uploadOralMedia(file, kind) {
  if (!file || !oralContentEditor) return;

  const isImage = kind === "image";
  const allowed = isImage
    ? file.type.startsWith("image/")
    : [
        "application/pdf",
        "audio/mpeg",
        "audio/mp3",
        "video/mp4"
      ].includes(file.type);

  if (!allowed) {
    toast(isImage
      ? "Vui lòng chọn tệp ảnh."
      : "Chỉ hỗ trợ PDF, MP3 và MP4.", true);
    return;
  }

  const category = isImage ? "Imageslession" : "Fileinterview";

  try {
    toast("Đang tải tệp lên Google Drive...");

    const uploaded = await uploadGoogleDriveFile(file, {
      role: "Teacher",
      category
    });

    const attrs = [
      `data-drive-file-id="${esc(uploaded.id)}"`,
      `data-drive-role="Teacher"`,
      `data-drive-category="${category}"`,
      `data-drive-name="${esc(uploaded.name || file.name)}"`,
      `data-drive-mime="${esc(uploaded.mimeType || file.type)}"`,
      `data-drive-kind="${kind}"`
    ].join(" ");

    let html = "";

    if (isImage) {
      html = `<img ${attrs} alt="${esc(file.name)}"
        style="max-width:100%;height:auto">`;
    } else if (file.type === "application/pdf") {
      html = `<iframe ${attrs} title="${esc(file.name)}"
        width="100%" height="600"></iframe>`;
    } else if (file.type.startsWith("audio/")) {
      html = `<audio ${attrs} controls></audio>`;
    } else {
      html = `<video ${attrs} controls playsinline></video>`;
    }

    insertOralContentHTML(html);
    await resolveDriveMedia(oralContentEditor);

    toast("Đã tải tệp và chèn vào nội dung vấn đáp.");
  } catch (error) {
    console.error("Tải media vấn đáp lỗi:", error);
    toast(error.message || "Không thể tải tệp lên Google Drive.", true);
  }
}

listen(oralContentEditor, "mouseup", () => {
  const selection = window.getSelection();

  if (
    selection?.rangeCount &&
    oralContentEditor.contains(selection.anchorNode)
  ) {
    oralContentRange = selection.getRangeAt(0).cloneRange();
  }
});

listen(oralContentEditor, "keyup", () => {
  const selection = window.getSelection();

  if (
    selection?.rangeCount &&
    oralContentEditor.contains(selection.anchorNode)
  ) {
    oralContentRange = selection.getRangeAt(0).cloneRange();
  }
});


listen(oralContentEditor, "paste", async event => {
  event.preventDefault();

  const clipboard = event.clipboardData;
  const html = clipboard?.getData("text/html") || "";
  const text = clipboard?.getData("text/plain") || "";

  // Lưu chính xác vị trí con trỏ trước khi upload.
  const selection = window.getSelection();

  if (
    selection?.rangeCount &&
    oralContentEditor.contains(selection.anchorNode)
  ) {
    oralContentRange = selection.getRangeAt(0).cloneRange();
  }

  let imageFile = null;

  // Trường hợp clipboard chứa ảnh dưới dạng file.
  const imageItem = Array.from(clipboard?.items || []).find(
    item => item.kind === "file" && item.type.startsWith("image/")
  );

  if (imageItem) {
    imageFile = imageItem.getAsFile();
  }

  // Dự phòng: một số ứng dụng đưa ảnh vào HTML dưới dạng Data URL.
  if (!imageFile) {
    const clipboardFile = Array.from(clipboard?.files || []).find(
      file => file.type.startsWith("image/")
    );

    if (clipboardFile) {
      imageFile = clipboardFile;
    }
  }

  if (!imageFile && html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const image = doc.querySelector("img");
    const src = image?.getAttribute("src") || "";

    if (src.startsWith("data:image/")) {
      try {
        const response = await fetch(src);
        const blob = await response.blob();

        if (blob.type.startsWith("image/")) {
          const extension =
            blob.type.split("/")[1]?.replace("jpeg", "jpg") || "png";

          imageFile = new File(
            [blob],
            `anh-dan-tu-clipboard-${Date.now()}.${extension}`,
            { type: blob.type }
          );
        }
      } catch (error) {
        console.error("Không đọc được ảnh từ clipboard HTML:", error);
      }
    }
  }

  // Có ảnh: upload lên Google Drive rồi chèn vào nội dung.
  if (imageFile) {
    if (!imageFile.name) {
      const extension =
        imageFile.type.split("/")[1]?.replace("jpeg", "jpg") || "png";

      imageFile = new File(
        [imageFile],
        `anh-dan-tu-clipboard-${Date.now()}.${extension}`,
        { type: imageFile.type || "image/png" }
      );
    }

    await uploadOralMedia(imageFile, "image");
    return;
  }

  // Không phải ảnh: giữ cơ chế dán văn bản/HTML hiện tại.
    const content = html
    ? cleanOralHTML(html)
    : esc(text).replace(/\r?\n/g, "<br>");

  restoreOralContentRange();
  document.execCommand("insertHTML", false, content);
  rememberOralContentRange();
});


// =====================================================
// KÉO THẢ DI CHUYỂN ẢNH TRONG Ô NỘI DUNG
// =====================================================

let draggedOralImage = null;

// Bắt đầu kéo ảnh.
listen(oralContentEditor, "dragstart", event => {
  const image = event.target.closest?.("img");

  if (!image || !oralContentEditor.contains(image)) return;

  draggedOralImage = image;

  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", "oral-content-image");
  }

image.style.display = "inline-block";
image.style.verticalAlign = "middle";
image.style.opacity = "0.5";
image.style.cursor = "grabbing";
});

// Cho phép thả ảnh vào vị trí mới.
listen(oralContentEditor, "dragover", event => {
  if (!draggedOralImage) return;

  event.preventDefault();

  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = "move";
  }
});

// Thả ảnh và di chuyển chính phần tử ảnh đến vị trí mới.

listen(oralContentEditor, "drop", event => {
  if (!draggedOralImage) return;

  event.preventDefault();

  const draggedImage = draggedOralImage;

  // Xác định ảnh khác tại vị trí thả.
  const target = document.elementFromPoint(
    event.clientX,
    event.clientY
  );

  const targetImage = target?.closest?.(
    "img"
  );

  let range = document.createRange();

  if (
    targetImage &&
    targetImage !== draggedImage &&
    oralContentEditor.contains(targetImage)
  ) {
    // Thả bên trái hoặc bên phải ảnh đích.
    const rect = targetImage.getBoundingClientRect();

    if (event.clientX < rect.left + rect.width / 2) {
      range.setStartBefore(targetImage);
    } else {
      range.setStartAfter(targetImage);
    }

    range.collapse(true);

  } else {
    // Thả vào vùng văn bản hoặc khoảng trống.
    range = document.caretRangeFromPoint?.(
      event.clientX,
      event.clientY
    );

    if (!range && document.caretPositionFromPoint) {
      const position = document.caretPositionFromPoint(
        event.clientX,
        event.clientY
      );

      if (position) {
        range.setStart(position.offsetNode, position.offset);
        range.collapse(true);
      }
    }

    if (!range) return;
  }

  // Không cho ảnh tự chèn vào chính nó.
  if (
    range.startContainer === draggedImage ||
    draggedImage.contains(range.startContainer)
  ) {
    return;
  }

  // Tạo điểm đánh dấu tại vị trí thả.
  const marker = document.createElement("span");
  marker.textContent = "\u200b";

  range.insertNode(marker);

  // Di chuyển phần tử ảnh gốc, giữ nguyên metadata Drive.
  draggedImage.remove();
  marker.replaceWith(draggedImage);

  draggedImage.style.display = "inline-block";
  draggedImage.style.verticalAlign = "middle";
  draggedImage.style.opacity = "";
  draggedImage.style.cursor = "";

  const selection = window.getSelection();
  const newRange = document.createRange();

  newRange.setStartAfter(draggedImage);
  newRange.collapse(true);

  selection.removeAllRanges();
  selection.addRange(newRange);

  oralContentRange = newRange.cloneRange();

  oralContentEditor.dispatchEvent(
    new Event("input", { bubbles: true })
  );

  draggedOralImage = null;
});


// Kết thúc thao tác kéo.
listen(oralContentEditor, "dragend", () => {
  if (draggedOralImage) {
    draggedOralImage.style.opacity = "";
    draggedOralImage.style.cursor = "";
  }

  draggedOralImage = null;
});

listen(oralContentEditor, "mouseup", rememberOralContentRange);
listen(oralContentEditor, "keyup", rememberOralContentRange);
// Chọn ảnh, audio hoặc video Google Drive.
listen(oralContentEditor, "click", event => {
  const media = event.target.closest?.(
    'img[data-drive-file-id], ' +
    'video[data-drive-file-id], ' +
    'audio[data-drive-file-id], ' +
    'iframe[data-drive-file-id]'
  );

  clearDriveMediaSelection();

  if (!media || !oralContentEditor.contains(media)) return;

  selectedDriveMedia = media;
  selectedDriveMedia.style.outline = "2px solid #dc2626";

  driveMediaDeleteButton.disabled = false;
});

// =====================================================
// XÓA MEDIA GOOGLE DRIVE
// =====================================================

listen(driveMediaDeleteButton, "click", async () => {
  const media = selectedDriveMedia;

  if (!media || !oralContentEditor.contains(media)) {
    clearDriveMediaSelection();
    return;
  }

  const fileId = media.dataset.driveFileId;
  const role = media.dataset.driveRole;
  const category = media.dataset.driveCategory;
  const fileName = media.dataset.driveName || "media đã chọn";

  if (!fileId || !role || !category) {
    toast("Thiếu thông tin nhận diện file Google Drive.", true);
    return;
  }

  if (!confirm(
    `Anh có chắc muốn xóa "${fileName}" khỏi nội dung và Google Drive không?`
  )) {
    return;
  }

  driveMediaDeleteButton.disabled = true;

  try {
    // Yêu cầu Worker xóa file thật trên Google Drive.
    await deleteGoogleDriveFile({
      role,
      category,
      fileId
    });

    // Xóa mọi vị trí đang sử dụng cùng file trong ô nội dung.
    const elements = [
      ...oralContentEditor.querySelectorAll("[data-drive-file-id]")
    ];

    elements.forEach(el => {
      if (
        el.dataset.driveFileId === fileId &&
        el.dataset.driveRole === role &&
        el.dataset.driveCategory === category
      ) {
        el.remove();
      }
    });

    // Thu hồi URL blob tạm.
    const cacheKey = `${role}/${category}/${fileId}`;
    const objectUrl = oralContentObjectUrls.get(cacheKey);

    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      oralContentObjectUrls.delete(cacheKey);
    }

    clearDriveMediaSelection();

    oralContentRange = null;

    toast("Đã xóa media khỏi nội dung và Google Drive.");

  } catch (error) {
    console.error("Xóa media Google Drive lỗi:", error);

    toast(
      error.message || "Không thể xóa file trên Google Drive.",
      true
    );

  } finally {
    if (selectedDriveMedia) {
      driveMediaDeleteButton.disabled = false;
    }
  }
});

listen($("#ktOralInsertImage"), "click", () => {
  rememberOralContentRange();
  $("#ktOralImageFile").click();
});

listen($("#ktOralInsertLink"), "click", () => {
  rememberOralContentRange();

  const raw = prompt(
    "Nhập liên kết HTTPS: PDF, FlipHTML5, MP3, MP4 hoặc YouTube."
  );

  if (!raw) return;

  try {
    const url = new URL(raw.trim());

    if (url.protocol !== "https:") {
      throw new Error("Chỉ hỗ trợ liên kết HTTPS.");
    }

    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();
    let html = "";

    
    const youtubeHost =
      host === "youtu.be" ||
      host === "youtube.com" ||
      host.endsWith(".youtube.com");

    const driveHost = host === "drive.google.com";

    if (youtubeHost) {
      const videoId = host === "youtu.be"
        ? url.pathname.slice(1).split("/")[0]
        : (
            url.searchParams.get("v") ||
            url.pathname.match(/\/(?:embed|shorts)\/([\w-]{11})/)?.[1]
          );

      if (!/^[\w-]{11}$/.test(videoId || "")) {
        throw new Error("Không nhận diện được mã video YouTube.");
      }

      html = `<iframe
        src="https://www.youtube-nocookie.com/embed/${videoId}"
        title="Video YouTube"
        width="560" height="315"
        allowfullscreen></iframe>`;

    } else if (driveHost) {
      const fileId =
        url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/)?.[1] ||
        url.searchParams.get("id");

      if (!fileId || !/^[a-zA-Z0-9_-]+$/.test(fileId)) {
        throw new Error("Không nhận diện được mã file Google Drive.");
      }

      const previewUrl =
        `https://drive.google.com/file/d/${fileId}/preview`;

      html = `<iframe
        src="${previewUrl}"
        title="Tài liệu Google Drive"
        width="100%"
        height="600"
        frameborder="0"
        allow="autoplay"
        allowfullscreen></iframe>`;

    } else if (host.includes("fliphtml5.com")) {
      html = `<iframe src="${esc(url.href)}"
        title="FlipHTML5" width="100%" height="600"></iframe>`;

    } else if (/\.(mp3)(?:$|[?#])/i.test(url.href)) {
      html = `<audio src="${esc(url.href)}" controls></audio>`;

    } else if (/\.(mp4)(?:$|[?#])/i.test(url.href)) {
      html = `<video src="${esc(url.href)}" controls playsinline></video>`;

    } else {
      html = `<a href="${esc(url.href)}"
        target="_blank" rel="noopener noreferrer">${esc(url.href)}</a>`;
    }


    insertOralContentHTML(html);
  } catch (error) {
    toast(error.message || "Liên kết không hợp lệ.", true);
  }
});

listen($("#ktOralImageFile"), "change", async () => {
  const input = $("#ktOralImageFile");
  const file = input.files?.[0];

  try {
    if (file) await uploadOralMedia(file, "image");
  } finally {
    input.value = "";
  }
});

listen($("#ktOralMediaFile"), "change", async () => {
  const input = $("#ktOralMediaFile");
  const file = input.files?.[0];

  try {
    if (file) await uploadOralMedia(file, "file");
  } finally {
    input.value = "";
  }
});

listen(root, "click", event => {
  const button = event.target.closest("[data-oral-command]");
  if (!button) return;

  oralContentEditor.focus();

  if (oralContentRange) {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(oralContentRange);
  }

  document.execCommand(button.dataset.oralCommand, false, null);
});

  function readForm() {
    const monhoc = $("#ktMonHoc").value;
    const lop = $("#ktLop").value;
    const kythi = $("#ktKyThi").value;
    const maDe = $("#ktMaDe").value.trim();
    const ngayRaDe = $("#ktNgayRaDe").value;
    const ngayThi = $("#ktNgayThi").value;
    const thoiLuong = Number($("#ktThoiLuong").value || 0);
    const essayItems = getOralQuestions();
    if (!monhoc || !lop) throw new Error("Vui lòng chọn môn học và lớp.");
    if (!maDe) throw new Error("Vui lòng nhập mã đề.");
    if (!ngayRaDe || !ngayThi) throw new Error("Vui lòng nhập ngày ra đề và ngày/giờ thi.");
    if (!Number.isFinite(thoiLuong) || thoiLuong <= 0) throw new Error("Thời lượng thi phải lớn hơn 0 phút.");
    const oralContent = saveOralContentHTML();

if (!plainText(oralContent).length &&
    !/<(?:img|table|iframe|video)\b/i.test(oralContent)) {
  throw new Error("Vui lòng nhập nội dung câu hỏi vấn đáp chung.");
}

if (!oralQuestions.length) {
  throw new Error("Đề vấn đáp cần có ít nhất một câu hỏi giáo viên.");
}

if (oralQuestions.some(x =>
  !plainText(x.content).length &&
  !/<(?:img|table|iframe|video)\b/i.test(x.content)
)) {
  throw new Error("Có câu hỏi giáo viên chưa nhập nội dung.");
}

if (oralQuestions.some(x =>
  !Number.isFinite(x.score) || x.score <= 0
)) {
  throw new Error("Mỗi câu hỏi vấn đáp phải có điểm tối đa lớn hơn 0.");
}

const diemTL = oralQuestions.reduce((sum, x) => sum + x.score, 0);
    const endDate = new Date(ngayThi);
    endDate.setMinutes(endDate.getMinutes() + thoiLuong);
    const ngayKetThuc = `${endDate.getFullYear()}-${String(endDate.getMonth()+1).padStart(2,"0")}-${String(endDate.getDate()).padStart(2,"0")}T${String(endDate.getHours()).padStart(2,"0")}:${String(endDate.getMinutes()).padStart(2,"0")}`;
    return {
      exam: {
	examForm: "oral",
        examType: "mixed",
        monhoc, monhoc_name: catalogs.subjects[monhoc] || "",
        lop, lop_name: catalogs.classes[lop] || "",
        kythi, kythi_name: catalogs.terms[kythi] || "",
        maDe, ngayRaDe, ngayThi, ngayKetThuc, ngay: ngayThi,
        thoiLuong,
        diemTN: 0, soCauTN: 0, diemMoiCauTN: 0,
        diemTL,
        noidung: "",
        noidungNguon: "",
        oralContent,
        media: { mp3: [], mp4: [], youtube: [] },
        oralQuestions: essayItems,
        updated_at: Date.now()
      },
      answerKey: {}
    };
  }

    async function fillForm(item) {
    $("#ktId").value = item.id || "";
    $("#ktMonHoc").value = item.monhoc || "";
    $("#ktLop").value = item.lop || "";
    $("#ktKyThi").value = item.kythi || "";
    $("#ktMaDe").value = item.maDe || "";
    $("#ktNgayRaDe").value = item.ngayRaDe || "";
    $("#ktNgayThi").value = item.ngayThi || item.ngay || "";
    $("#ktThoiLuong").value = item.thoiLuong || "";
    clearDriveMediaSelection();
    $("#ktOralContent").innerHTML = cleanOralHTML(item.oralContent || "");
    setOralQuestions(item.oralQuestions || []);

    await resolveDriveMedia($("#ktOralContent"));
    await resolveDriveMedia(oralWrap);
    updateEndTime();
  }
  
  function resetForm() {
    editingId = null;
    $("#ktId").value = "";

    [
      "#ktMonHoc",
      "#ktLop",
      "#ktKyThi",
      "#ktMaDe",
      "#ktNgayRaDe",
      "#ktNgayThi",
      "#ktThoiLuong"
    ].forEach(selector => $(selector).value = "");

    clearDriveMediaSelection();
    $("#ktOralContent").innerHTML = "";
    oralContentRange = null;
    savedRange = null;
    activeEditor = null;

    setOralQuestions([]);
    updateEndTime();

    $("#ktSubmit").textContent = "+ Tạo đề vấn đáp";
  }

  
  listen($("#ktNgayThi"), "change", updateEndTime);
  listen($("#ktThoiLuong"), "input", updateEndTime);

  async function refresh() {
    if (destroyed || !uid) return;
    allExams = await loadTeacherExams(uid);
    oralExams = Object.fromEntries(
    Object.entries(allExams).filter(([, item]) => item?.examForm === "oral")
    );
    list?.render();
  }

  let status, list, preview;
  try {
    const user = await waitForUser();
    if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    await requireRole("teacher", new URL("logingv.html", window.location.href).href);
    uid = user.uid;
    await loadCatalogs();

    const aiImporter = createExamAIImporter({
  root,
  auth,
  mode: "oral",
  catalogs,
  getCatalogs: () => catalogs,
  getExams: () => oralExams,
  editor: editorApi,
  apiBaseUrl: root.dataset.aiApiUrl,
  toast
});
    cleanups.push(() => aiImporter.destroy());

    preview = {
      open: async id => {
        try {
          const exam = await loadTeacherExam(uid, id);
          if (!exam || exam.examForm !== "oral") throw new Error("Không tìm thấy đề vấn đáp.");
          $("#ktPreviewContent").innerHTML = `
  <div class="kt-preview-paper">
    <header>
      <h2>${esc(exam.kythi_name || "Đề thi vấn đáp")}</h2>
      <p>Môn: ${esc(exam.monhoc_name || "")} · Lớp: ${esc(exam.lop_name || "")}</p>
      <p>Mã đề: ${esc(exam.maDe || "")} · Thời lượng: ${Number(exam.thoiLuong || 0)} phút</p>
    </header>

    <section>
      <h3>Nội dung câu hỏi vấn đáp</h3>
      ${cleanOralHTML(exam.oralContent || "")}
    </section>

    ${(exam.oralQuestions || []).map((item, i) => `
      <section class="kt-preview-essay">
        <h3>Câu hỏi ${i + 1} <small>(${Number(item.score || 0)} điểm)</small></h3>
        ${cleanOralHTML(item.content || "")}
      </section>
    `).join("")}
  </div>
`;
        await resolveDriveMedia($("#ktPreviewContent"));  
	$("#ktPreviewModal").hidden = false;
        } catch (error) { toast(error.message || "Không thể xem trước đề.", true); }
      },
      close: () => { $("#ktPreviewModal").hidden = true; $("#ktPreviewContent").innerHTML = ""; }
    };
    listen($("#ktPreviewClose"), "click", preview.close);
    listen($("#ktPreviewModal"), "click", event => { if (event.target === $("#ktPreviewModal")) preview.close(); });

    status = createExamStatus({ uid, getExams: () => oralExams, refresh, toast });
    // Reuse list renderer/actions, but pass only essay-form records.
    const { createExamList } = await import("./kiemtra/kiemtra-list.js");
    list = createExamList({
      uid, $, listen, getExams: () => oralExams, catalogs,
      onEdit: editExam,
      onToggle: (id, opened) => status.setOne(id, opened),
      onPreview: id => preview.open(id),
      refresh, toast, examForm: "oral"
    });
    await refresh();
  } catch (error) {
    console.error("Khởi tạo Quản lý đề vấn đáp lỗi:", error);
    toast(error.message || "Không thể khởi tạo trang đề vấn đáp.", true);
    return () => { destroyed = true; clearTimeout(toastTimer); cleanups.forEach(fn => { try { fn(); } catch {} }); };
  }

  async function editExam(id) {
    try {
      const item = await loadTeacherExam(uid, id);
	if (!item || item.examForm !== "oral") {
  	throw new Error("Không tìm thấy đề vấn đáp.");
	}
      if (isExamLocked(item)) throw new Error(`Ngân hàng đề đang khóa từ ${formatExamLockTime(item)} đến ${formatExamUnlockTime(item)}.`);
      editingId = id;
      await fillForm({ ...item, id });
      $("#ktSubmit").textContent = "Cập nhật đề vấn đáp";
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) { toast(error.message || "Không tải được đề tự luận.", true); }
  }

  async function save() {
    const button = $("#ktSubmit");
    button.disabled = true;
    try {
      const { exam, answerKey } = readForm();
      await saveTeacherExam(uid, editingId, exam, answerKey);
      toast(editingId ? "Đã cập nhật đề vấn đáp." : "Đã tạo đề vấn đáp mới.");
      editingId = null;
      resetForm();
      button.textContent = "+ Tạo đề vấn đáp";
      await refresh();
    } catch (error) {
      console.error("Lưu đề tự luận lỗi:", error);
      toast(error.message || "Không thể lưu đề tự luận.", true);
    } finally { button.disabled = false; }
  }
  listen($("#ktSubmit"), "click", save);
  listen($("#ktOpenAll"), "click", () => status.setAll(true));
  listen($("#ktCloseAll"), "click", () => status.setAll(false));

  return () => {
    destroyed = true;
    clearTimeout(toastTimer);
    oralContentObjectUrls.forEach(url => URL.revokeObjectURL(url));
    oralContentObjectUrls.clear();
    cleanups.forEach(fn => { try { fn(); } catch {} });
  };
}
