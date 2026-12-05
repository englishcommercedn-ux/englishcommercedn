import { cleanHTML, esc, makeId, plainText } from "./kiemtra-utils.js";
import { uploadGoogleDriveFile, getGoogleDriveFileBlob, deleteGoogleDriveFile} from "../../../../scripts/googleDriveService.js";

export function createExamEditor({ root, $, listen, toast }) {
  let essays = [];
  const editor = $("#ktNoiDung");
  const essayWrap = $("#ktEssayList");

  const driveObjectUrls = new Map();
  const editorRanges = new WeakMap();

  let activeTarget = editor;
  let selectedDriveImage = null;
  let selectedDeleteButton = null;

  const cleanExamHTML = html => cleanHTML(html, {
    preserveDriveMedia: true
  });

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

    const images = container.querySelectorAll(
      "img[data-drive-file-id]"
    );

    for (const img of images) {
      const fileId = img.dataset.driveFileId;
      const role = img.dataset.driveRole;
      const category = img.dataset.driveCategory;

      if (!fileId || !role || !category) continue;

      const key = `${role}/${category}/${fileId}`;

      try {
        let url = driveObjectUrls.get(key);

        if (!url) {
          const blob = await getGoogleDriveFileBlob({
            role,
            category,
            fileId
          });

          url = URL.createObjectURL(blob);
          driveObjectUrls.set(key, url);
        }

        if (img.isConnected) img.src = url;
      } catch (error) {
        console.error("Không tải được ảnh Google Drive:", fileId, error);

        if (img.isConnected) {
          img.alt = "Không tải được ảnh từ Google Drive";
        }
      }
    }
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
        category: "Imageslession"
      });

      const html = `
        <img
          data-drive-file-id="${esc(uploaded.id)}"
          data-drive-role="Teacher"
          data-drive-category="Imageslession"
          data-drive-name="${esc(uploaded.name || file.name)}"
          data-drive-mime="${esc(uploaded.mimeType || file.type)}"
          alt="${esc(file.name)}"
          style="max-width:100%;height:auto"
        >
      `;

      restoreRange(target);
      document.execCommand("insertHTML", false, html);

      rememberRange(target);

      await resolveDriveImages(target);

      toast("Đã tải và chèn ảnh vào đề thi.");
    } catch (error) {
      console.error("Upload ảnh đề thi lỗi:", error);
      toast(error.message || "Không thể tải ảnh lên Google Drive.", true);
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

    function insertHTML(target, html) {
    restoreRange(target);
    document.execCommand("insertHTML", false, html);
    rememberRange(target);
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
    return essays
      .filter(x => plainText(x.content).length || /<img\b/i.test(x.content))
      .map(x => ({
        ...x,
        content: cleanExamHTML(x.content),
        score: Number(x.score || 0)
      }));
  }

  function bind() {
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

    listen(deleteImageButton, "click", deleteSelectedDriveImage);

    listen($("#ktInsertLink"), "click", () => {
      const raw = prompt("Nhập liên kết HTTPS hoặc đường dẫn YouTube:");
      if (!raw) return;
      try {
        const url = new URL(raw.trim());
        if (url.protocol !== "https:") throw new Error();
        const host = url.hostname.toLowerCase();
        let html;
        if (host === "youtu.be" || host.endsWith("youtube.com")) {
          const id = host === "youtu.be" ? url.pathname.slice(1) : (url.searchParams.get("v") || url.pathname.split("/embed/")[1]?.split("/")[0]);
          if (!/^[\w-]{11}$/.test(id || "")) throw new Error();
          html = `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">Video YouTube</a>`;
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
    cleanExamHTML,
    destroy() {
      driveObjectUrls.forEach(url => URL.revokeObjectURL(url));
      driveObjectUrls.clear();
    }
  };
}
