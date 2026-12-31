import { cleanHTML, esc, makeId, plainText } from "./kiemtra-utils.js";
import { uploadGoogleDriveFile, getGoogleDriveFileBlob, deleteGoogleDriveFile, deleteTeacherExamMedia } from "../../../../scripts/googleDriveService.js";

export function createExamEditor({ root, $, listen, toast }) {
  let essays = [];
  const editor = $("#ktNoiDung");
  const essayWrap = $("#ktEssayList");

  const driveObjectUrls = new Map();
  const editorRanges = new WeakMap();

  let activeTarget = editor;
  let selectedDriveImage = null;
  let selectedDeleteButton = null;

  const cleanExamHTML = html => {
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    // Nút X và trạng thái contenteditable chỉ tồn tại trong giao diện soạn thảo.
    doc.querySelectorAll("[data-kt-media-delete]").forEach(button => button.remove());
    doc.querySelectorAll(".kt-exam-media-wrap").forEach(wrapper => {
      wrapper.removeAttribute("contenteditable");
      wrapper.classList.remove("kt-exam-media-wrap");
    });
    doc.querySelectorAll("[data-kt-media-caret]").forEach(node => node.removeAttribute("data-kt-media-caret"));
    return cleanHTML(doc.body.innerHTML, { preserveDriveMedia: true });
  };

  function enhanceMediaControls(container) {
    if (!container) return;
    const media = container.querySelectorAll(
      "audio[data-drive-file-id],video[data-drive-file-id],iframe[src*='youtube-nocookie.com/embed/'],iframe[src*='youtube.com/embed/']"
    );

    media.forEach(element => {
      let wrapper = element.closest(".kt-exam-media-wrap");
      if (!wrapper) {
        const parent = element.parentElement;
        if (parent?.tagName === "DIV" && parent.childElementCount === 1 && parent.firstElementChild === element) {
          wrapper = parent;
        } else {
          wrapper = document.createElement("div");
          element.before(wrapper);
          wrapper.append(element);
        }
      }
      wrapper.classList.add("kt-exam-media-wrap");
      wrapper.setAttribute("contenteditable", "false");
      if (element.tagName === "VIDEO" || element.tagName === "IFRAME") {
        wrapper.style.width = "50%";
        wrapper.style.maxWidth = "100%";
        wrapper.style.margin = "10px 0";
        if (element.tagName === "VIDEO") {
          element.style.width = "100%";
          element.style.maxWidth = "100%";
          element.style.height = "auto";
        } else {
          element.style.width = "100%";
          element.style.maxWidth = "100%";
          element.style.aspectRatio = "16 / 9";
        }
      }
      if (!wrapper.querySelector("[data-kt-media-delete]")) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "kt-exam-media-delete";
        button.dataset.ktMediaDelete = "1";
        button.textContent = "✕";
        button.title = "Xóa media này khỏi đề thi và Google Drive";
        wrapper.append(button);
      }
    });
  }

  function placeCaretAfterInsertedMedia(target) {
    const paragraph = target.querySelector("p[data-kt-media-caret]");
    if (!paragraph) return;
    paragraph.removeAttribute("data-kt-media-caret");
    target.focus();
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    rememberRange(target);
  }

  function insertMediaBlock(target, mediaHTML, isWide = false) {
    const widthStyle = isWide ? ' style="width:50%;max-width:100%;margin:10px 0"' : "";
    const html = `<div${widthStyle}>${mediaHTML}</div><p data-kt-media-caret="1"><br></p>`;
    restoreRange(target);
    document.execCommand("insertHTML", false, html);
    enhanceMediaControls(target);
    placeCaretAfterInsertedMedia(target);
    syncEssayContent(target);
  }

  async function deleteExamMedia(button) {
    const wrapper = button.closest(".kt-exam-media-wrap");
    if (!wrapper) return;
    const media = wrapper.querySelector("audio[data-drive-file-id],video[data-drive-file-id],iframe");
    if (!media) return;
    const fileId = media.dataset?.driveFileId || "";
    const fileName = media.dataset?.driveName || (media.tagName === "IFRAME" ? "video YouTube" : "media");

    if (!confirm(`Anh có chắc muốn xóa ${fileName} khỏi nội dung đề thi${fileId ? " và Google Drive" : ""} không?`)) return;
    button.disabled = true;

    try {
      if (fileId) {
        await deleteTeacherExamMedia({ examId: $("#ktId")?.value?.trim() || "", fileId });
      }

      if (fileId) {
        [editor, essayWrap].filter(Boolean).forEach(container => {
          container.querySelectorAll("audio[data-drive-file-id],video[data-drive-file-id]").forEach(node => {
            if (node.dataset.driveFileId === fileId) {
              const nodeWrap = node.closest(".kt-exam-media-wrap");
              (nodeWrap || node).remove();
            }
          });
        });
        const role = media.dataset.driveRole || "Teacher";
        const category = media.dataset.driveCategory || "Exam";
        const key = `${role}/${category}/${fileId}`;
        const objectUrl = driveObjectUrls.get(key);
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          driveObjectUrls.delete(key);
        }
      } else {
        wrapper.remove();
      }

      essayWrap?.querySelectorAll(".kt-essay-content").forEach(syncEssayContent);
      toast(fileId ? "Đã xóa media khỏi đề thi và Google Drive." : "Đã xóa video YouTube khỏi đề thi.");
    } catch (error) {
      console.error("Xóa media đề thi lỗi:", error);
      button.disabled = false;
      toast(error.message || "Không thể xóa media. Nội dung vẫn được giữ nguyên.", true);
    }
  }

  function rememberRange(target) {
    const selection = window.getSelection();

    if (
      target &&
      selection?.rangeCount &&
      target.contains(selection.anchorNode)
    ) {
      editorRanges.set(target, selection.getRangeAt(0).cloneRange());
    }
  }

  function restoreRange(target) {
    target.focus();

    const range = editorRanges.get(target);
    if (!range) return;

    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  async function resolveDriveImages(container) {
    if (!container) return;

    const mediaElements = container.querySelectorAll(
      "img[data-drive-file-id],audio[data-drive-file-id],video[data-drive-file-id]"
    );

    for (const mediaElement of mediaElements) {
      const fileId = mediaElement.dataset.driveFileId;
      const role = mediaElement.dataset.driveRole;
      const category = mediaElement.dataset.driveCategory;
      if (!fileId || !role || !category) continue;

      const key = `${role}/${category}/${fileId}`;

      try {
        let url = driveObjectUrls.get(key);
        if (!url) {
          const blob = await getGoogleDriveFileBlob({ role, category, fileId });
          const kind = mediaElement.dataset.driveKind ||
            (mediaElement.tagName === "IMG" ? "image" :
              mediaElement.tagName === "AUDIO" ? "audio" : "video");

          if (
            (kind === "image" && !blob.type.startsWith("image/")) ||
            (kind === "audio" && !blob.type.startsWith("audio/")) ||
            (kind === "video" && !blob.type.startsWith("video/"))
          ) {
            throw new Error("Loại tệp Google Drive không khớp với nội dung media.");
          }

          url = URL.createObjectURL(blob);
          driveObjectUrls.set(key, url);
        }

        if (mediaElement.isConnected) {
          mediaElement.src = url;
          if (mediaElement.tagName === "AUDIO" || mediaElement.tagName === "VIDEO") {
            mediaElement.load();
          }
        }
      } catch (error) {
        console.error("Không tải được media Google Drive:", fileId, error);
        if (mediaElement.isConnected && mediaElement.tagName === "IMG") {
          mediaElement.alt = "Không tải được ảnh từ Google Drive";
        }
      }
    }
    enhanceMediaControls(container);
  }

  function clearDriveSelection() {
  if (selectedDriveImage) {
    selectedDriveImage.style.outline = "";
  }

  selectedDriveImage = null;
  selectedDeleteButton = null;

  root.querySelectorAll(".kt-delete-drive-image").forEach(button => {
    button.disabled = true;
  });
}

  const deleteImageButton = document.createElement("button");
  deleteImageButton.type = "button";
  deleteImageButton.className = "bg-btn kt-delete-drive-image";
  deleteImageButton.textContent = "Xóa ảnh đã chọn";
  deleteImageButton.disabled = true;
  deleteImageButton.title = "Chọn ảnh Google Drive rồi nhấn để xóa";

  $("#ktInsertImage")?.insertAdjacentElement(
    "afterend",
    deleteImageButton
  );

  async function uploadDriveImage(file, target) {
    if (!file || !target) return;

    if (!file.type.startsWith("image/")) {
      toast("Vui lòng chọn tệp ảnh.", true);
      return;
    }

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
          alt="${esc(file.name)}"
          style="max-width:100%;height:auto"
        >
      `;

      restoreRange(target);
      document.execCommand("insertHTML", false, html);
      rememberRange(target);
      syncEssayContent(target);

      await resolveDriveImages(target);

      toast("Đã tải và chèn ảnh vào đề thi.");
    } catch (error) {
      console.error("Upload ảnh đề thi lỗi:", error);
      toast(error.message || "Không thể tải ảnh lên Google Drive.", true);
    }
  }

  async function uploadExamMedia(file, target, kind) {
    if (!file || !target) return;

    const allowed = kind === "audio"
      ? ["audio/mpeg", "audio/mp3"].includes(file.type) || /\.mp3$/i.test(file.name)
      : file.type === "video/mp4" || /\.mp4$/i.test(file.name);

    if (!allowed) {
      toast(kind === "audio"
        ? "Vui lòng chọn file âm thanh MP3/M4A/WAV/OGG."
        : "Vui lòng chọn file video MP4/WEBM/MOV.", true);
      return;
    }

    if (file.size <= 0 || file.size > 80 * 1024 * 1024) {
      toast("File âm thanh/video phải có dung lượng tối đa 80 MB.", true);
      return;
    }

    try {
      toast(`Đang tải ${kind === "audio" ? "MP3" : "MP4"} lên Google Drive...`);
      const uploaded = await uploadGoogleDriveFile(file, {
        role: "Teacher",
        category: "Exam"
      });

      const attrs = `
        data-drive-file-id="${esc(uploaded.id)}"
        data-drive-role="Teacher"
        data-drive-category="Exam"
        data-drive-kind="${kind}"
        data-drive-name="${esc(uploaded.name || file.name)}"
        data-drive-mime="${esc(uploaded.mimeType || file.type)}"
      `;

      const html = kind === "audio"
        ? `<audio controls preload="metadata" ${attrs}></audio>`
        : `<video controls playsinline preload="metadata" width="100%" ${attrs}></video>`;

      insertMediaBlock(target, html, kind === "video");
      await resolveDriveImages(target);
      toast(`Đã tải và chèn ${kind === "audio" ? "MP3" : "MP4"} vào đề thi.`);
    } catch (error) {
      console.error("Upload media đề thi lỗi:", error);
      toast(error.message || "Không thể tải media lên Google Drive.", true);
    }
  }

  function insertYouTube(target) {
    const raw = prompt("Dán liên kết YouTube:");
    if (!raw || !target) return;

    try {
      const url = new URL(raw.trim());
      if (url.protocol !== "https:") throw new Error();

      const host = url.hostname.toLowerCase();
      let videoId = "";

      if (host === "youtu.be") {
        videoId = url.pathname.split("/").filter(Boolean)[0] || "";
      } else if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)) {
        videoId = url.searchParams.get("v") ||
          url.pathname.match(/^\/(?:embed|shorts)\/([\w-]{11})/)?.[1] || "";
      }

      if (!/^[\w-]{11}$/.test(videoId)) throw new Error();

      const html = `<iframe src="https://www.youtube-nocookie.com/embed/${videoId}" title="Video YouTube" width="100%" height="315" style="max-width:100%;aspect-ratio:16/9" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen loading="lazy"></iframe>`;
      insertMediaBlock(target, html, true);
    } catch {
      toast("Liên kết YouTube không hợp lệ.", true);
    }
  }

  async function deleteSelectedDriveImage() {
    const image = selectedDriveImage;

    if (!image || !image.isConnected) {
      clearDriveSelection();
      return;
    }

    const fileId = image.dataset.driveFileId;
    const role = image.dataset.driveRole;
    const category = image.dataset.driveCategory;
    const fileName = image.dataset.driveName || "ảnh đã chọn";

    if (!fileId || !role || !category) {
      toast("Ảnh không có thông tin nhận diện Google Drive.", true);
      return;
    }

    if (!confirm(`Anh có chắc muốn xóa "${fileName}" khỏi đề thi và Google Drive không?`)) {
      return;
    }

	if (selectedDeleteButton) {
	selectedDeleteButton.disabled = true;
	}

    try {
      await deleteGoogleDriveFile({ role, category, fileId });

      const containers = [editor, essayWrap].filter(Boolean);

      containers.forEach(container => {
        container.querySelectorAll("img[data-drive-file-id]").forEach(img => {
          if (
            img.dataset.driveFileId === fileId &&
            img.dataset.driveRole === role &&
            img.dataset.driveCategory === category
          ) {
            img.remove();
          }
        });
      });

      const key = `${role}/${category}/${fileId}`;
      const url = driveObjectUrls.get(key);

      if (url) {
        URL.revokeObjectURL(url);
        driveObjectUrls.delete(key);
      }

      clearDriveSelection();
      toast("Đã xóa ảnh khỏi đề thi và Google Drive.");
    } catch (error) {
      console.error("Xóa ảnh Google Drive lỗi:", error);
      toast(error.message || "Không thể xóa ảnh.", true);
    }
  }

    function syncEssayContent(target) {
    const item = essays.find(x => x.id === target?.dataset?.id);
    if (item) item.content = target.innerHTML;
  }

  function insertHTML(target, html) {
    restoreRange(target);
    document.execCommand("insertHTML", false, html);
    rememberRange(target);
    syncEssayContent(target);
  }

  async function pasteHandler(event, target) {
    event.preventDefault();

    const clipboard = event.clipboardData;
    const html = clipboard?.getData("text/html") || "";
    const text = clipboard?.getData("text/plain") || "";

    rememberRange(target);
    activeTarget = target;

    // Ảnh được copy dưới dạng file từ clipboard.
    let imageFile = Array.from(clipboard?.items || [])
      .find(item => item.kind === "file" && item.type.startsWith("image/"))
      ?.getAsFile();

    // Dự phòng ảnh dạng Data URL trong HTML.
    if (!imageFile && html) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const src = doc.querySelector("img")?.getAttribute("src") || "";

      if (src.startsWith("data:image/")) {
        try {
          const response = await fetch(src);
          const blob = await response.blob();

          imageFile = new File(
            [blob],
            `anh-dan-clipboard-${Date.now()}.png`,
            { type: blob.type || "image/png" }
          );
        } catch (error) {
          console.error("Không đọc được ảnh clipboard:", error);
        }
      }
    }

    if (imageFile) {
      await uploadDriveImage(imageFile, target);
      return;
    }

    // Dán HTML có ảnh Drive: giữ nguyên metadata.
    insertHTML(
      target,
      html
        ? cleanExamHTML(html)
        : esc(text).replace(/\r?\n/g, "<br>")
    );

    await resolveDriveImages(target);
  }

  function renderEssays() {
    if (!essayWrap) return;
    essayWrap.innerHTML = essays.map((item, index) => `
      <article class="bg-media-group kt-essay-item" data-essay-id="${esc(item.id)}">
        <div class="bg-panel-heading">
          <strong>Câu tự luận ${index + 1}</strong>
          <label class="bg-field kt-essay-score"><span>Điểm câu này</span>
            <input type="number" min="0" max="100" step="0.25" value="${Number(item.score || 0)}" data-essay-score="${esc(item.id)}">
          </label>
          <button type="button" class="bg-btn kt-remove-essay" data-id="${esc(item.id)}">Xóa câu</button>
        </div>
        <div class="bg-editor-panel">
          <div class="bg-editor-toolbar">
            <button type="button" class="bg-btn" data-essay-cmd="bold" data-id="${esc(item.id)}"><b>B</b></button>
            <button type="button" class="bg-btn" data-essay-cmd="italic" data-id="${esc(item.id)}"><i>I</i></button>
            <button type="button" class="bg-btn" data-essay-cmd="underline" data-id="${esc(item.id)}"><u>U</u></button>
	    <button type="button" class="bg-btn" data-essay-image="${esc(item.id)}">Chèn ảnh</button>
            <button type="button" class="bg-btn" data-essay-media="audio" data-id="${esc(item.id)}">Chèn MP3</button>
            <button type="button" class="bg-btn" data-essay-media="video" data-id="${esc(item.id)}">Chèn MP4</button>
            <button type="button" class="bg-btn" data-essay-media="youtube" data-id="${esc(item.id)}">Chèn YouTube</button>
	    <button type="button" class="bg-btn kt-delete-drive-image" data-essay-delete-image="${esc(item.id)}" disabled>Xóa ảnh đã chọn</button>
          </div>
	<div class="bg-editor-content kt-essay-content" contenteditable="true" data-id="${esc(item.id)}">${cleanExamHTML(item.content || "")}</div>
        </div>
      </article>`).join("") || `<p>Chưa có câu tự luận nào.</p>`;
    resolveDriveImages(essayWrap);
  }

  function addEssay(item = {}) {
    const id = item.id || makeId("essay");
    essays.push({ id, content: item.content || "", score: Number(item.score || 0) });
    renderEssays();
    requestAnimationFrame(() => {
      const card = essayWrap.querySelector(`.kt-essay-item[data-essay-id="${CSS.escape(id)}"]`);
      const content = card?.querySelector(".kt-essay-content");
      card?.scrollIntoView({ behavior: "smooth", block: "center" });
      content?.focus({ preventScroll: true });
    });
  }

  function setEssays(items = []) {
    essays = items.map(item => ({ id: typeof item === "string" ? makeId("essay") : (item.id || makeId("essay")), content: typeof item === "string" ? item : (item.content || ""), score: Number(typeof item === "string" ? 0 : (item.score || 0)) }));
    renderEssays();
  }

  function getEssays() {
    // Đồng bộ nội dung đang hiển thị trong contenteditable trước khi tạo payload lưu đề.
    // Tránh trường hợp DOM đã có media nhưng mảng essays vẫn giữ HTML cũ.
    essayWrap?.querySelectorAll(".kt-essay-content").forEach(target => {
      const item = essays.find(x => x.id === target.dataset.id);
      if (item) item.content = target.innerHTML;
    });

    return essays
      .filter(x => plainText(x.content).length || /<(?:img|audio|video|iframe)\b/i.test(x.content))
      .map(x => ({
        ...x,
        content: cleanExamHTML(x.content),
        score: Number(x.score || 0)
      }));
  }

  function bind() {
    listen(root, "click", event => {
      const button = event.target.closest("[data-kt-media-delete]");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      deleteExamMedia(button);
    });

    listen(root, "mousedown", event => {
      if (event.target.closest("[data-insert-media],[data-essay-media],[data-essay-image],#ktInsertImage,#ktInsertLink")) {
        event.preventDefault();
      }
    });

    [editor, essayWrap].forEach(container => {
      listen(container, "paste", event => {
        const target = event.target.closest('[contenteditable="true"]');
        if (target) pasteHandler(event, target);
      });

      listen(container, "mouseup", event => {
        const target = event.target.closest('[contenteditable="true"]');
        if (target) {
          activeTarget = target;
          rememberRange(target);
        }
      });

      listen(container, "keyup", event => {
        const target = event.target.closest('[contenteditable="true"]');
        if (target) {
          activeTarget = target;
          rememberRange(target);
        }
      });

      listen(container, "click", event => {
  // Không xóa trạng thái ảnh đang chọn khi nhấn nút xóa ảnh.
  
if (event.target.closest(".kt-delete-drive-image")) return;
  const image = event.target.closest("img[data-drive-file-id]");
  clearDriveSelection();
  if (!image || !container.contains(image)) return;
        selectedDriveImage = image;
	image.style.outline = "2px solid #dc2626";
	const essayItem = image.closest(".kt-essay-item");
	selectedDeleteButton = essayItem
  	? essayItem.querySelector(".kt-delete-drive-image")
  	: deleteImageButton;

	if (selectedDeleteButton) {
  	selectedDeleteButton.disabled = false;
	}
      });
    });
    
    listen(essayWrap, "input", event => {
      const target = event.target.closest(".kt-essay-content");
      if (!target) return;
      const item = essays.find(x => x.id === target.dataset.id);
      if (item) item.content = target.innerHTML;
    });
    listen(essayWrap, "change", event => {
      const input = event.target.closest("[data-essay-score]");
      if (!input) return;
      const item = essays.find(x => x.id === input.dataset.essayScore);
      const score = Number(input.value);
      if (item) item.score = Number.isFinite(score) && score >= 0 ? score : 0;
      updateEssayTotal();
    });
    listen(essayWrap, "click", event => {
      const remove = event.target.closest(".kt-remove-essay");
      if (remove) {
        essays = essays.filter(x => x.id !== remove.dataset.id);
        renderEssays(); updateEssayTotal(); return;
      }
      	const deleteButton = event.target.closest("[data-essay-delete-image]");
	if (deleteButton) {
  	deleteSelectedDriveImage();
  	return;
	}
	      const imageButton = event.target.closest("[data-essay-image]");

      if (imageButton) {
        const target = essayWrap.querySelector(
          `.kt-essay-content[data-id="${CSS.escape(imageButton.dataset.essayImage)}"]`
        );

        if (target) {
          activeTarget = target;
          rememberRange(target);
          $("#ktImageFile").click();
        }

        return;
      }
	const mediaButton = event.target.closest("[data-essay-media]");
      if (mediaButton) {
        const target = essayWrap.querySelector(
          `.kt-essay-content[data-id="${CSS.escape(mediaButton.dataset.id)}"]`
        );
        if (!target) return;

        activeTarget = target;
        rememberRange(target);

        if (mediaButton.dataset.essayMedia === "youtube") {
          insertYouTube(target);
        } else {
          const input = mediaButton.dataset.essayMedia === "audio"
            ? $("#ktAudioFile")
            : $("#ktVideoFile");
          input?.click();
        }
        return;
      }

      const cmd = event.target.closest("[data-essay-cmd]");
      if (cmd) {
        const target = essayWrap.querySelector(`.kt-essay-content[data-id="${CSS.escape(cmd.dataset.id)}"]`);
        if (target) { target.focus(); document.execCommand(cmd.dataset.essayCmd, false, null); }
      }
    });
    listen($("#ktAddEssay"), "click", () => { addEssay(); updateEssayTotal(); });

    root.querySelectorAll("[data-cmd]").forEach(btn => listen(btn, "click", () => {
      editor.focus(); document.execCommand(btn.dataset.cmd, false, null);
    }));

        listen(root, "click", event => {
      const button = event.target.closest("[data-insert-media]");
      if (!button) return;

      activeTarget = editor;
      rememberRange(editor);

      const kind = button.dataset.insertMedia;
      if (kind === "youtube") {
        insertYouTube(editor);
      } else {
        const input = kind === "audio" ? $("#ktAudioFile") : $("#ktVideoFile");
        input?.click();
      }
    });

    listen($("#ktInsertImage"), "click", () => {
      activeTarget = editor;
      rememberRange(editor);
      $("#ktImageFile").click();
    });
    
	    listen($("#ktImageFile"), "change", async () => {
      const input = $("#ktImageFile");

      try {
        if (input.files?.[0]) {
          await uploadDriveImage(input.files[0], activeTarget || editor);
        }
      } finally {
        input.value = "";
      }
    });

    ["audio", "video"].forEach(kind => {
      const input = kind === "audio" ? $("#ktAudioFile") : $("#ktVideoFile");
      listen(input, "change", async () => {
        try {
          if (input.files?.[0]) {
            await uploadExamMedia(input.files[0], activeTarget || editor, kind);
          }
        } finally {
          input.value = "";
        }
      });
    });

    listen(deleteImageButton, "click", deleteSelectedDriveImage);

    listen($("#ktInsertLink"), "click", () => {
      const raw = prompt("Nhập liên kết HTTPS hoặc đường dẫn YouTube:");
      if (!raw) return;
      try {
        const url = new URL(raw.trim());
        if (url.protocol !== "https:") throw new Error();
        const host = url.hostname.toLowerCase();
        let html;
        if (host === "youtu.be" || ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)) {
          const id = host === "youtu.be"
            ? url.pathname.split("/").filter(Boolean)[0]
            : (url.searchParams.get("v") || url.pathname.match(/^\/(?:embed|shorts)\/([\w-]{11})/)?.[1]);
          if (!/^[\w-]{11}$/.test(id || "")) throw new Error();
          const iframeHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${id}" title="Video YouTube" width="100%" height="315" style="max-width:100%;aspect-ratio:16/9" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen loading="lazy"></iframe>`;
          insertMediaBlock(editor, iframeHTML, true);
          return;
        } else html = `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(url.href)}</a>`;
        insertHTML(editor, html);
      } catch { toast("Liên kết không hợp lệ. Chỉ hỗ trợ HTTPS và YouTube.", true); }
    });
  }

  function updateEssayTotal() {
    const total = essays.reduce((sum, x) => sum + Number(x.score || 0), 0);
    const el = $("#ktEssayTotal");
    if (el) el.textContent = total.toFixed(2).replace(/\.00$/, "");
  }

    bind();

  return {
    addEssay,
    setEssays,
    getEssays,
    updateEssayTotal,
    renderEssays,
    resolveDriveImages,
    enhanceMediaControls,
    cleanExamHTML,
    destroy() {
      driveObjectUrls.forEach(url => URL.revokeObjectURL(url));
      driveObjectUrls.clear();
    }
  };
}
