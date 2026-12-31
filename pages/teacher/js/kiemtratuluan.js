import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { esc, cleanHTML, plainText, makeId, formatDateTime } from "./kiemtra/kiemtra-utils.js";
import { uploadGoogleDriveFile, getGoogleDriveFileBlob, deleteGoogleDriveFile} from "../../../scripts/googleDriveService.js";
import { loadTeacherExams, loadTeacherExam, saveTeacherExam, isExamLocked, formatExamLockTime, formatExamUnlockTime, setExamOpen, deleteTeacherExam, setAllExamsOpen} from "./kiemtra/kiemtra-data.js";
import { createExamStatus } from "./kiemtra/kiemtra-status.js";
import { createExamEditorHelpers } from "./kiemtra/exam-editor-shared.js";

export async function initKiemTraTuLuan(container) {
  const root = container.matches?.("[data-teacher-kiemtratuluan]")
    ? container
    : container.querySelector("[data-teacher-kiemtratuluan]");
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
  let essayExams = {};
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
  const essayWrap = $("#ktEssayList");
  let essays = [];
let activeEditor = null;
let savedRange = null;
const { waitForUser, loadCatalogs, rememberSelection, restoreSelection, updateEndTime } = createExamEditorHelpers({
  auth, db, ref, get, esc, catalogs, $,
  getSavedRange: () => savedRange,
  setSavedRange: value => { savedRange = value; }
});
const essayDriveObjectUrls = new Map();
let selectedDriveImage = null;

function cleanEssayContent(html = "") {
  const box = document.createElement("div");
  box.innerHTML = String(html || "");

  // Loại bỏ nút xóa chỉ dùng trong giao diện; giữ lại media bên trong.
  box.querySelectorAll(".ktl-media-delete").forEach(button => button.remove());
  box.querySelectorAll(".ktl-media-ui-wrap").forEach(wrapper => {
    wrapper.replaceWith(...wrapper.childNodes);
  });

  // Không lưu blob URL tạm thời vào Firebase.
  box.querySelectorAll('[src^="blob:"]').forEach(el => {
    el.removeAttribute("src");
  });

  return cleanHTML(box.innerHTML, {
  preserveDriveMedia: true
});

}

async function resolveEssayDriveImages(container) {
  if (!container) return;

  const mediaElements = container.querySelectorAll(
    "img[data-drive-file-id], audio[data-drive-file-id], video[data-drive-file-id]"
  );

  for (const media of mediaElements) {
    const fileId = media.dataset.driveFileId;
    const role = media.dataset.driveRole;
    const category = media.dataset.driveCategory;

    if (!fileId || !role || !category) {
      console.warn("Media thiếu metadata Google Drive:", media);
      continue;
    }

    const key = `${role}/${category}/${fileId}`;

    try {
      let objectUrl = essayDriveObjectUrls.get(key);

      if (!objectUrl) {
        const blob = await getGoogleDriveFileBlob({ role, category, fileId });
        objectUrl = URL.createObjectURL(blob);
        essayDriveObjectUrls.set(key, objectUrl);
      }

      if (media.isConnected) {
        media.setAttribute("src", objectUrl);
        if (media.tagName === "AUDIO" || media.tagName === "VIDEO") {
          media.load();
        }
      }
    } catch (error) {
      console.error("Không tải được media câu tự luận từ Google Drive:", fileId, error);
      if (media.isConnected) {
        media.removeAttribute("src");
        if (media.tagName === "IMG") media.alt = "Không tải được ảnh từ Google Drive";
      }
    }
  }
}

function decorateEssayMedia(editor) {
  if (!editor) return;

  editor.querySelectorAll("audio[data-drive-file-id], video[data-drive-file-id]").forEach(media => {
    if (media.closest(".ktl-media-ui-wrap")) return;

    const wrapper = document.createElement("span");
    wrapper.className = "ktl-media-ui-wrap";
    wrapper.setAttribute("contenteditable", "false");
    media.parentNode.insertBefore(wrapper, media);
    wrapper.appendChild(media);

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "ktl-media-delete";
    removeButton.textContent = "×";
    removeButton.title = "Xóa media này khỏi Google Drive";
    removeButton.setAttribute("aria-label", "Xóa media");
    wrapper.appendChild(removeButton);
  });
}

function syncEssayEditor(editor) {
  const item = essays.find(x => x.id === editor?.dataset?.id);
  if (item && editor) item.content = cleanEssayContent(editor.innerHTML);
}

function revokeEssayDriveObjectUrl(role, category, fileId) {
  const key = `${role}/${category}/${fileId}`;
  const objectUrl = essayDriveObjectUrls.get(key);
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    essayDriveObjectUrls.delete(key);
  }
}

async function deleteEssayDriveMedia(media) {
  const fileId = media?.dataset?.driveFileId;
  const role = media?.dataset?.driveRole;
  const category = media?.dataset?.driveCategory;

  if (!fileId || !role || !category) {
    throw new Error("Media thiếu thông tin định danh Google Drive.");
  }

  await deleteGoogleDriveFile({ role, category, fileId });
  revokeEssayDriveObjectUrl(role, category, fileId);
  return fileId;
}

async function uploadEssayMedia(file, target, kind) {
  if (!file || !target) return;
  const isAudio = kind === "audio";
  const allowed = isAudio
    ? file.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg)$/i.test(file.name)
    : file.type.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(file.name);

  if (!allowed) {
    toast(isAudio ? "Vui lòng chọn tệp âm thanh." : "Vui lòng chọn tệp video.", true);
    return;
  }

  const insertionRange = savedRange?.cloneRange() || null;
  let uploaded = null;

  try {
    toast(`Đang tải ${isAudio ? "MP3" : "MP4"} lên Google Drive...`);
    uploaded = await uploadGoogleDriveFile(file, {
      role: "Teacher",
      category: "Exam"
    });

    const media = document.createElement(isAudio ? "audio" : "video");
    media.controls = true;
    media.preload = "metadata";
    media.dataset.driveFileId = uploaded.id;
    media.dataset.driveRole = "Teacher";
    media.dataset.driveCategory = "Exam";
    media.dataset.driveKind = kind;
    media.dataset.driveName = uploaded.name || file.name;
    media.dataset.driveMime = uploaded.mimeType || file.type;

    const wrapper = document.createElement("span");
    wrapper.className = "ktl-media-ui-wrap";
    wrapper.setAttribute("contenteditable", "false");
    wrapper.appendChild(media);

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "ktl-media-delete";
    removeButton.textContent = "×";
    removeButton.title = "Xóa media này khỏi Google Drive";
    removeButton.setAttribute("aria-label", "Xóa media");
    wrapper.appendChild(removeButton);

    let range = insertionRange;
    if (!range || !target.contains(range.commonAncestorContainer)) {
      range = document.createRange();
      range.selectNodeContents(target);
      range.collapse(false);
    }

    range.deleteContents();
    range.insertNode(wrapper);

    // Tạo điểm nhập liệu ngay sau media để Enter tiếp tục xuống dòng.
    const lineBreak = document.createElement("br");
    wrapper.parentNode.insertBefore(lineBreak, wrapper.nextSibling);
    const selection = window.getSelection();
    const caret = document.createRange();
    caret.setStartAfter(lineBreak);
    caret.collapse(true);
    selection.removeAllRanges();
    selection.addRange(caret);
    savedRange = caret.cloneRange();

    syncEssayEditor(target);
    await resolveEssayDriveImages(target);
    toast(`Đã tải ${isAudio ? "MP3" : "MP4"} lên Google Drive và chèn vào câu hỏi.`);
  } catch (error) {
    if (uploaded?.id) {
      try {
        await deleteGoogleDriveFile({
          role: "Teacher",
          category: "Exam",
          fileId: uploaded.id
        });
      } catch (cleanupError) {
        console.error("Không dọn được file upload lỗi:", cleanupError);
      }
    }
    console.error("Upload media câu tự luận lỗi:", error);
    toast(error.message || "Không thể tải media lên Google Drive.", true);
  }
}

  function insertHTML(target, html) {
    restoreSelection(target);
    document.execCommand("insertHTML", false, html);
    const item = essays.find(x => x.id === target.dataset.id);
    if (item) item.content = target.innerHTML;
  }
  function paste(event, target) {
    event.preventDefault();
    const html = event.clipboardData?.getData("text/html");
    const text = event.clipboardData?.getData("text/plain") || "";
    document.execCommand("insertHTML", false, html ? cleanHTML(html) : esc(text).replace(/\r?\n/g, "<br>"));
    const item = essays.find(x => x.id === target.dataset.id);
    if (item) item.content = target.innerHTML;
  }


async function uploadEssayImage(file, target) {
  if (!file || !target) return;

  if (!file.type.startsWith("image/")) {
    toast("Vui lòng chọn tệp ảnh.", true);
    return;
  }

  // Lấy lại vị trí con trỏ đã lưu trước khi upload.
  const insertionRange = savedRange?.cloneRange() || null;

  try {
    toast("Đang tải ảnh lên Google Drive...");

    const uploaded = await uploadGoogleDriveFile(file, {
      role: "Teacher",
      category: "Exam"
    });

    const html = `
      <img
        data-drive-file-id="${esc(uploaded.id)}"
        data-drive-role="Teacher"
        data-drive-category="Exam"
        data-drive-kind="image"
        data-drive-name="${esc(uploaded.name || file.name)}"
        data-drive-mime="${esc(uploaded.mimeType || file.type)}"
        alt="Ảnh câu hỏi"
        style="max-width:50%;height:auto"
      >
    `;

    if (insertionRange && target.contains(insertionRange.commonAncestorContainer)) {
      savedRange = insertionRange;
    } else {
      savedRange = null;
    }

    insertHTML(target, html);

    const item = essays.find(x => x.id === target.dataset.id);
    if (item) {
      item.content = cleanEssayContent(target.innerHTML);
    }

    await resolveEssayDriveImages(target);

    toast("Đã tải ảnh lên Google Drive và chèn vào câu hỏi.");
  } catch (error) {
    console.error("Upload ảnh câu tự luận lỗi:", error);
    toast(error.message || "Không thể tải ảnh lên Google Drive.", true);
  }
}


  function renderEssays() {
    selectedDriveImage = null;
    essayWrap.innerHTML = essays.map((item, index) => `
      <article class="ktl-essay-item" data-essay-card="${esc(item.id)}">
        <div class="bg-panel-heading">
          <strong>Câu tự luận ${index + 1}</strong>
          <label class="bg-field ktl-essay-score"><span>Điểm câu này</span><input type="number" min="0" max="100" step="0.25" value="${Number(item.score || 0)}" data-score-id="${esc(item.id)}"></label>
          <button type="button" class="bg-btn ktl-remove" data-remove-id="${esc(item.id)}">Xóa câu</button>
        </div>
        <div class="ktl-editor-panel">
          <div class="ktl-toolbar">
            <button type="button" class="bg-btn" data-command="bold" data-editor-id="${esc(item.id)}"><b>B</b></button>
            <button type="button" class="bg-btn" data-command="italic" data-editor-id="${esc(item.id)}"><i>I</i></button>
            <button type="button" class="bg-btn" data-command="underline" data-editor-id="${esc(item.id)}"><u>U</u></button>
            <button type="button" class="bg-btn" data-image-id="${esc(item.id)}">Chèn ảnh</button>
            <button type="button" class="bg-btn" data-audio-id="${esc(item.id)}">Chèn MP3</button>
            <button type="button" class="bg-btn" data-video-id="${esc(item.id)}">Chèn MP4</button>
	    <button type="button" class="bg-btn" data-delete-image-id="${esc(item.id)}">Xóa ảnh đã chọn</button>
            <button type="button" class="bg-btn" data-link-id="${esc(item.id)}">Chèn liên kết / YouTube</button>
          </div>
	<div class="ktl-content" contenteditable="true" spellcheck="true" data-id="${esc(item.id)}">${cleanEssayContent(item.content || "")}</div>
        </div>
      </article>`).join("") || "<p>Chưa có câu tự luận. Nhấn “Thêm câu tự luận” để bắt đầu.</p>";
    	updateEssayTotal();
    essayWrap.querySelectorAll(".ktl-content").forEach(decorateEssayMedia);
	resolveEssayDriveImages(essayWrap);
  }
  function addEssay(item = {}) {
    const id = item.id || makeId("essay");
    essays.push({ id, content: item.content || "", score: Number(item.score || 0) });
    renderEssays();
    requestAnimationFrame(() => {
      const editor = essayWrap.querySelector(`[data-id="${CSS.escape(id)}"]`);
      editor?.focus();
      editor?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
  function setEssays(items = []) {
    essays = items.map(item => typeof item === "string"
      ? { id: makeId("essay"), content: item, score: 0 }
      : { id: item.id || makeId("essay"), content: item.content || "", score: Number(item.score || 0) });
    renderEssays();
  }
  
function getEssays() {
  // Đồng bộ DOM trực tiếp trước khi serialize, tránh mất media vừa chèn.
  essayWrap.querySelectorAll(".ktl-content").forEach(syncEssayEditor);
  return essays.map(item => ({
    ...item,
    content: cleanEssayContent(item.content),
    score: Number(item.score || 0)
  }));
}

  function updateEssayTotal() {
    const total = essays.reduce((sum, item) => sum + Number(item.score || 0), 0);
    $("#ktEssayTotal").textContent = total.toFixed(2).replace(/\.00$/, "");
  }

  listen(essayWrap, "input", event => {
    const editor = event.target.closest(".ktl-content");
    if (!editor) return;
    syncEssayEditor(editor);
    rememberSelection(editor);
  });

  listen(essayWrap, "paste", async event => {
  const editor = event.target.closest(".ktl-content");
  if (!editor) return;

  const clipboard = event.clipboardData;

  // Ưu tiên nhận ảnh chụp màn hình hoặc ảnh được sao chép.
  const imageItem = Array.from(clipboard?.items || [])
    .find(item => item.kind === "file" && item.type.startsWith("image/"));

  let imageFile = imageItem?.getAsFile() ||
    Array.from(clipboard?.files || [])
      .find(file => file.type.startsWith("image/"));

  if (imageFile) {
    event.preventDefault();

    // Lưu vị trí chèn trong đúng ô câu tự luận.
    rememberSelection(editor);

    // Đặt tên cho ảnh nếu clipboard không cung cấp tên.
    if (!imageFile.name) {
      const mimeType = imageFile.type || "image/png";
      const extension = mimeType.split("/")[1]
        ?.replace("jpeg", "jpg") || "png";

      imageFile = new File(
        [imageFile],
        `anh-dan-tu-clipboard-${Date.now()}.${extension}`,
        { type: mimeType }
      );
    }

    await uploadEssayImage(imageFile, editor);
    return;
  }

  // Không phải ảnh: giữ cách dán HTML/văn bản hiện tại.
  paste(event, editor);
});

  listen(essayWrap, "keyup", event => {
    const editor = event.target.closest(".ktl-content");
    if (editor) rememberSelection(editor);
  });

  listen(essayWrap, "mouseup", event => {
    const editor = event.target.closest(".ktl-content");
    if (editor) rememberSelection(editor);
  });

  listen(essayWrap, "change", event => {
    const input = event.target.closest("[data-score-id]");
    if (!input) return;
    const item = essays.find(x => x.id === input.dataset.scoreId);
    if (item) item.score = Number(input.value || 0);
    updateEssayTotal();
  });

   listen(essayWrap, "click", async event => {
    const mediaRemove = event.target.closest(".ktl-media-delete");
    if (mediaRemove) {
      const wrapper = mediaRemove.closest(".ktl-media-ui-wrap");
      const media = wrapper?.querySelector("audio[data-drive-file-id], video[data-drive-file-id]");
      const editor = wrapper?.closest(".ktl-content");
      if (!media || !editor) return;

      mediaRemove.disabled = true;
      try {
        await deleteEssayDriveMedia(media);
        wrapper.remove();
        syncEssayEditor(editor);
        toast("Đã xóa media khỏi Google Drive và nội dung câu hỏi.");
      } catch (error) {
        console.error("Xóa media câu tự luận lỗi:", error);
        toast(error.message || "Không thể xóa media khỏi Google Drive.", true);
      } finally {
        if (mediaRemove.isConnected) mediaRemove.disabled = false;
      }
      return;
    }

    const remove = event.target.closest("[data-remove-id]");
    if (remove) {
      const essayId = remove.dataset.removeId;
      const editor = essayWrap.querySelector(`[data-id="${CSS.escape(essayId)}"]`);
      const item = essays.find(x => x.id === essayId);
      if (!item || !editor) return;

      syncEssayEditor(editor);
      const mediaNodes = [
        ...editor.querySelectorAll("[data-drive-file-id]")
      ];
      const unique = new Map();
      mediaNodes.forEach(node => {
        const key = `${node.dataset.driveRole || "Teacher"}/${node.dataset.driveCategory || ""}/${node.dataset.driveFileId}`;
        if (!unique.has(key)) unique.set(key, node);
      });

      if (unique.size && !confirm(`Câu này có ${unique.size} tệp trên Google Drive. Xóa câu sẽ xóa các tệp này. Tiếp tục?`)) return;

      remove.disabled = true;
      try {
        for (const media of unique.values()) {
          try {
            await deleteEssayDriveMedia(media);
            // Xóa đúng các tham chiếu đến cùng một file trong câu hiện tại.
            editor.querySelectorAll("[data-drive-file-id]").forEach(node => {
              if (node.dataset.driveFileId === media.dataset.driveFileId) {
                const ui = node.closest(".ktl-media-ui-wrap");
                if (ui) ui.remove();
                else node.remove();
              }
            });
            syncEssayEditor(editor);
          } catch (error) {
            toast(`Chưa xóa câu: ${error.message || "Không thể xóa media trên Drive."}`, true);
            return;
          }
        }

        essays = essays.filter(x => x.id !== essayId);
        renderEssays();
        toast("Đã xóa câu tự luận và các media thuộc câu đó.");
      } finally {
        if (remove.isConnected) remove.disabled = false;
      }
      return;
    }

        const driveImage = event.target.closest(
      '.ktl-content img[data-drive-file-id]'
    );

    if (driveImage) {
      selectedDriveImage?.classList.remove("ktl-drive-selected");
      selectedDriveImage = driveImage;
      selectedDriveImage.classList.add("ktl-drive-selected");
      return;
    }

    const deleteImage = event.target.closest("[data-delete-image-id]");

    if (deleteImage) {
      const editor = essayWrap.querySelector(
        `[data-id="${CSS.escape(deleteImage.dataset.deleteImageId)}"]`
      );

      if (!selectedDriveImage || !editor?.contains(selectedDriveImage)) {
        toast("Anh hãy nhấn chọn ảnh cần xóa trước.", true);
        return;
      }

      const img = selectedDriveImage;
      const fileId = img.dataset.driveFileId;
      const role = img.dataset.driveRole;
      const category = img.dataset.driveCategory;

      if (!fileId || !role || !category) {
        toast("Không xác định được thông tin ảnh Google Drive.", true);
        return;
      }

      if (!confirm("Anh có chắc muốn xóa ảnh này khỏi Google Drive?")) {
        return;
      }

      deleteImage.disabled = true;

      try {
        await deleteGoogleDriveFile({
          role,
          category,
          fileId
        });

        revokeEssayDriveObjectUrl(role, category, fileId);

        const matchingImages = [
          ...essayWrap.querySelectorAll("img[data-drive-file-id]")
        ].filter(image => image.dataset.driveFileId === fileId);

        matchingImages.forEach(image => {
          const ownerEditor = image.closest(".ktl-content");
          image.remove();

          const item = essays.find(
            x => x.id === ownerEditor?.dataset.id
          );

          if (item && ownerEditor) {
            item.content = cleanEssayContent(ownerEditor.innerHTML);
          }
        });

        selectedDriveImage = null;
        toast("Đã xóa ảnh khỏi Google Drive.");
      } catch (error) {
        console.error("Xóa ảnh Google Drive lỗi:", error);
        toast(error.message || "Không thể xóa ảnh Google Drive.", true);
      } finally {
        deleteImage.disabled = false;
      }

      return;
    }
    const command = event.target.closest("[data-command]");
    if (command) {
      const target = essayWrap.querySelector(`[data-id="${CSS.escape(command.dataset.editorId)}"]`);
      if (target) { restoreSelection(target); document.execCommand(command.dataset.command, false, null); const item = essays.find(x => x.id === target.dataset.id); if (item) item.content = target.innerHTML; }
      return;
    }
    const image = event.target.closest("[data-image-id]");
    if (image) {
      activeEditor = essayWrap.querySelector(`[data-id="${CSS.escape(image.dataset.imageId)}"]`);
      if (activeEditor) rememberSelection(activeEditor);
      $("#ktlImageFile").click();
      return;
    }
    const audioButton = event.target.closest("[data-audio-id]");
    if (audioButton) {
      activeEditor = essayWrap.querySelector(`[data-id="${CSS.escape(audioButton.dataset.audioId)}"]`);
      if (activeEditor) rememberSelection(activeEditor);
      $("#ktlAudioFile").click();
      return;
    }

    const videoButton = event.target.closest("[data-video-id]");
    if (videoButton) {
      activeEditor = essayWrap.querySelector(`[data-id="${CSS.escape(videoButton.dataset.videoId)}"]`);
      if (activeEditor) rememberSelection(activeEditor);
      $("#ktlVideoFile").click();
      return;
    }

    const link = event.target.closest("[data-link-id]");
    if (link) {
      const target = essayWrap.querySelector(`[data-id="${CSS.escape(link.dataset.linkId)}"]`);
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
  listen($("#ktAddEssay"), "click", () => addEssay());
    listen($("#ktlImageFile"), "change", async () => {
  const input = $("#ktlImageFile");
  const file = input.files?.[0];
  const target = activeEditor;

  try {
    if (!file || !target) return;

    await uploadEssayImage(file, target);
  } finally {
    input.value = "";
  }
});

  ["audio", "video"].forEach(kind => {
    const input = kind === "audio" ? $("#ktlAudioFile") : $("#ktlVideoFile");
    listen(input, "change", async () => {
      const file = input.files?.[0];
      const target = activeEditor;
      try {
        if (file && target) await uploadEssayMedia(file, target, kind);
      } finally {
        input.value = "";
      }
    });
  });

  function readForm() {
    const monhoc = $("#ktMonHoc").value;
    const lop = $("#ktLop").value;
    const kythi = $("#ktKyThi").value;
    const maDe = $("#ktMaDe").value.trim();
    const ngayRaDe = $("#ktNgayRaDe").value;
    const ngayThi = $("#ktNgayThi").value;
    const thoiLuong = Number($("#ktThoiLuong").value || 0);
    const essayItems = getEssays();
    if (!monhoc || !lop) throw new Error("Vui lòng chọn môn học và lớp.");
    if (!maDe) throw new Error("Vui lòng nhập mã đề.");
    if (!ngayRaDe || !ngayThi) throw new Error("Vui lòng nhập ngày ra đề và ngày/giờ thi.");
    if (!Number.isFinite(thoiLuong) || thoiLuong <= 0) throw new Error("Thời lượng thi phải lớn hơn 0 phút.");
    if (!essayItems.length) throw new Error("Đề tự luận cần có ít nhất một câu hỏi.");
    if (essayItems.some(x => !plainText(x.content).length && !/<(?:img|table|iframe|audio|video)\b/i.test(x.content))) throw new Error("Có câu tự luận chưa nhập nội dung.");
    if (essayItems.some(x => !Number.isFinite(x.score) || x.score <= 0)) throw new Error("Mỗi câu tự luận phải có điểm tối đa lớn hơn 0.");
    const diemTL = essayItems.reduce((sum, x) => sum + x.score, 0);
    const endDate = new Date(ngayThi);
    endDate.setMinutes(endDate.getMinutes() + thoiLuong);
    const ngayKetThuc = `${endDate.getFullYear()}-${String(endDate.getMonth()+1).padStart(2,"0")}-${String(endDate.getDate()).padStart(2,"0")}T${String(endDate.getHours()).padStart(2,"0")}:${String(endDate.getMinutes()).padStart(2,"0")}`;
    return {
      exam: {
        examForm: "essay",
        examType: "mixed",
        monhoc, monhoc_name: catalogs.subjects[monhoc] || "",
        lop, lop_name: catalogs.classes[lop] || "",
        kythi, kythi_name: catalogs.terms[kythi] || "",
        maDe, ngayRaDe, ngayThi, ngayKetThuc, ngay: ngayThi,
        thoiLuong,
        diemTN: 0, soCauTN: 0, diemMoiCauTN: 0,
        diemTL,
        noidung: "", noidungNguon: "",
        media: { mp3: [], mp4: [], youtube: [] },
        essays: essayItems,
        updated_at: Date.now()
      },
      answerKey: {}
    };
  }

  function fillForm(item) {
    $("#ktId").value = item.id || "";
    $("#ktMonHoc").value = item.monhoc || "";
    $("#ktLop").value = item.lop || "";
    $("#ktKyThi").value = item.kythi || "";
    $("#ktMaDe").value = item.maDe || "";
    $("#ktNgayRaDe").value = item.ngayRaDe || "";
    $("#ktNgayThi").value = item.ngayThi || item.ngay || "";
    $("#ktThoiLuong").value = item.thoiLuong || "";
    setEssays(item.essays || []);
    updateEndTime();
  }
  function resetForm() {
    $("#ktId").value = "";
    ["#ktMonHoc", "#ktLop", "#ktKyThi", "#ktMaDe", "#ktNgayRaDe", "#ktNgayThi", "#ktThoiLuong"].forEach(selector => $(selector).value = "");
    setEssays([]);
    updateEndTime();
  }
  
  listen($("#ktNgayThi"), "change", updateEndTime);
  listen($("#ktThoiLuong"), "input", updateEndTime);

  async function refresh() {
    if (destroyed || !uid) return;
    allExams = await loadTeacherExams(uid);
    essayExams = Object.fromEntries(Object.entries(allExams).filter(([, item]) => item?.examForm === "essay"));
    list?.render();
  }

  let status, list, preview;
  try {
    const user = await waitForUser();
    if (!user) throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
    await requireRole("teacher", new URL("logingv.html", window.location.href).href);
    uid = user.uid;
    await loadCatalogs();

    preview = {
      open: async id => {
        try {
          const exam = await loadTeacherExam(uid, id);
          if (!exam || exam.examForm !== "essay") throw new Error("Không tìm thấy đề tự luận.");
                   $("#ktPreviewContent").innerHTML = `<div class="kt-preview-paper"><header><h2>${esc(exam.kythi_name || "Đề thi tự luận")}</h2><p>Môn: ${esc(exam.monhoc_name || "")} · Lớp: ${esc(exam.lop_name || "")}</p><p>Mã đề: ${esc(exam.maDe || "")} · Thời lượng: ${Number(exam.thoiLuong || 0)} phút</p></header>${(exam.essays || []).map((item, i) => `<section class="kt-preview-essay"><h3>Câu tự luận ${i+1} <small>(${Number(item.score || 0)} điểm)</small></h3>${cleanEssayContent(item.content || "")}</section>`).join("")}</div>`;

          // Tải ảnh Google Drive trong nội dung các câu tự luận.
          await resolveEssayDriveImages($("#ktPreviewContent"));

          $("#ktPreviewModal").hidden = false;
        } catch (error) { toast(error.message || "Không thể xem trước đề.", true); }
      },
      close: () => { $("#ktPreviewModal").hidden = true; $("#ktPreviewContent").innerHTML = ""; }
    };
    listen($("#ktPreviewClose"), "click", preview.close);
    listen($("#ktPreviewModal"), "click", event => { if (event.target === $("#ktPreviewModal")) preview.close(); });

    status = createExamStatus({ uid, getExams: () => essayExams, refresh, toast });
    // Reuse list renderer/actions, but pass only essay-form records.
    const { createExamList } = await import("./kiemtra/kiemtra-list.js");
    list = createExamList({
      uid, $, listen, getExams: () => essayExams, catalogs,
      onEdit: editExam,
      onToggle: (id, opened) => status.setOne(id, opened),
      onPreview: id => preview.open(id),
      refresh, toast, includeEssay: true
    });
    await refresh();
  } catch (error) {
    console.error("Khởi tạo Quản lý đề tự luận lỗi:", error);
    toast(error.message || "Không thể khởi tạo trang đề tự luận.", true);
    return () => { destroyed = true; clearTimeout(toastTimer); cleanups.forEach(fn => { try { fn(); } catch {} }); };
  }

  async function editExam(id) {
    try {
      const item = await loadTeacherExam(uid, id);
      if (!item || item.examForm !== "essay") throw new Error("Không tìm thấy đề tự luận.");
      if (isExamLocked(item)) throw new Error(`Ngân hàng đề đang khóa từ ${formatExamLockTime(item)} đến ${formatExamUnlockTime(item)}.`);
      editingId = id;
fillForm({ ...item, id });

// Chờ tải ảnh Google Drive vào các ô câu tự luận.
await resolveEssayDriveImages(essayWrap);

$("#ktSubmit").textContent = "Cập nhật đề tự luận";
      root.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) { toast(error.message || "Không tải được đề tự luận.", true); }
  }

  async function save() {
    const button = $("#ktSubmit");
    button.disabled = true;
    try {
      const { exam, answerKey } = readForm();
      await saveTeacherExam(uid, editingId, exam, answerKey);
      toast(editingId ? "Đã cập nhật đề tự luận." : "Đã tạo đề tự luận mới.");
      editingId = null;
      resetForm();
      button.textContent = "+ Tạo đề tự luận";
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
    cleanups.forEach(fn => { try { fn(); } catch {} });
  };
}
