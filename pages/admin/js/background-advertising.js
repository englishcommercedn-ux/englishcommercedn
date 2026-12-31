import { auth, db } from "../../../scripts/firebaseConfig.js";
import { uploadMedia } from "../../../scripts/mediaService.js";
import { deleteGoogleDriveFile, getGoogleDriveFileBlob } from "../../../scripts/googleDriveService.js";
import { ref, get, update, remove, push, runTransaction } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const WORKER_URL = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const ROOT_PATH = "siteMedia/items";
const IMAGE_CATEGORY = "Imagesadmin";
const VIDEO_CATEGORY = "Clipadmin";

export function initSiteMediaAdmin(root) {
  const form = root.querySelector("[data-media-form]");
  const list = root.querySelector("[data-media-list]");
  const message = root.querySelector("[data-media-message]");
  const submit = root.querySelector("[data-media-submit]");
  const typeSelect = form?.elements.namedItem("type");
  const fileInput = root.querySelector("[data-media-file]");
  const refreshButton = root.querySelector("[data-media-refresh]");
  const previewDialog = root.querySelector("[data-media-preview]");
  const previewBody = root.querySelector("[data-media-preview-body]");
  let previewObjectUrl = "";
  let items = {};
  let busy = false;

  function say(text, isError = false) {
    if (!message) return;
    message.textContent = text;
    message.classList.toggle("is-error", isError);
  }

  // Làm mới danh sách quảng cáo công khai trong Workers KV sau khi RTDB đã ghi thành công.
  // Nếu Worker/KV tạm lỗi, Admin có thể nhấn nút Làm mới để đồng bộ lại.
  async function refreshPublicCache() {
    try {
      const user = auth.currentUser;
      if (!user) throw new Error("Phiên Admin đã hết hạn.");

      const token = await user.getIdToken();
      const response = await fetch(`${WORKER_URL}/site-media/cache/refresh`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`
        }
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.success !== true) {
        throw new Error(result.message || `HTTP ${response.status}`);
      }

      return true;
    } catch (error) {
      console.warn("Không thể làm mới cache quảng cáo:", error);
      return false;
    }
  }

  function cacheRefreshNote(refreshed) {
    return refreshed
      ? ""
      : " Cache công khai chưa làm mới được; anh có thể nhấn nút Làm mới để đồng bộ lại.";
  }

  function orderedItems(source = items) {
    return Object.entries(source || {})
      .filter(([id, item]) => item && typeof item === "object" && item.fileId && ["image", "video"].includes(item.type))
      .sort((a, b) => Number(a[1].order || 0) - Number(b[1].order || 0) || Number(a[1].createdAt || 0) - Number(b[1].createdAt || 0) || a[0].localeCompare(b[0]));
  }

  function setBusy(value) {
    busy = value;
    if (submit) submit.disabled = value;
    if (refreshButton) refreshButton.disabled = value;
    root.querySelectorAll(".site-media-actions button").forEach(button => button.disabled = value);
  }

  function render() {
    const rows = orderedItems();
    if (!list) return;
    if (!rows.length) {
      list.innerHTML = '<tr><td colspan="5">Chưa có nội dung trình chiếu. Anh có thể thêm ảnh hoặc video ở biểu mẫu phía trên.</td></tr>';
      return;
    }

    list.replaceChildren();
    rows.forEach(([id, item], index) => {
      const tr = document.createElement("tr");
      const stt = document.createElement("td");
      stt.textContent = String(index + 1);
      const name = document.createElement("td");
      name.className = "site-media-name";
      name.textContent = item.name || "(Chưa đặt tên)";
      const meta = document.createElement("small");
      meta.className = "site-media-meta";
      meta.textContent = item.fileName || item.fileId;
      name.append(meta);
      const type = document.createElement("td");
      type.textContent = item.type === "image" ? "Ảnh nền" : "Video MP4";
      const state = document.createElement("td");
      const stateBadge = document.createElement("span");
      stateBadge.className = `site-media-state ${item.active === true ? "on" : "off"}`;
      stateBadge.textContent = item.active === true ? "Đang bật / Public" : "Đang tắt";
      state.append(stateBadge);
      const actions = document.createElement("td");
      actions.className = "site-media-actions";

      const makeAction = (label, handler, danger = false) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        if (danger) button.classList.add("danger");
        button.addEventListener("click", async () => {
          if (busy) return;
          try { setBusy(true); await handler(); }
          catch (error) { console.error("Site media admin:", error); say(error.message || "Thao tác thất bại.", true); }
          finally { setBusy(false); }
        });
        actions.append(button);
      };

      makeAction("Xem", () => previewItem(id));
      makeAction("↑", () => moveItem(id, -1), false);
      makeAction("↓", () => moveItem(id, 1), false);
      makeAction(item.active === true ? "Tắt" : "Bật", () => toggleItem(id));
      makeAction("Đổi tên", () => renameItem(id));
      makeAction("Thay file", () => replaceItem(id));
      makeAction("Xóa", () => deleteItem(id), true);
      tr.append(stt, name, type, state, actions);
      list.append(tr);
    });
  }

  async function verifyAdmin() {
    const user = auth.currentUser;
    if (!user) throw new Error("Phiên Admin chưa đăng nhập. Vui lòng tải lại trang Admin.");
    const snapshot = await get(ref(db, `users/admin/${user.uid}`));
    const account = snapshot.val();
    if (!account || account.role !== "admin" || account.status !== "active") {
      throw new Error("Tài khoản hiện tại không có quyền quản lý nội dung Index.");
    }
    return user;
  }

  async function reindex(rows) {
  const patch = {};

  rows.forEach(([id], index) => {
    patch[`${id}/order`] = index + 1;
  });

  if (Object.keys(patch).length) {
    await update(ref(db, ROOT_PATH), patch);

    // Chỉ cập nhật dữ liệu giao diện sau khi Firebase ghi thành công.
    rows.forEach(([id], index) => {
      if (items[id]) {
        items[id] = {
          ...items[id],
          order: index + 1
        };
      }
    });

    render();
  }

  return await refreshPublicCache();
}

  async function previewItem(id) {
    const item = items[id];
    if (!item) return;
    const blob = await getGoogleDriveFileBlob({ role: "Admin", category: item.category, fileId: item.fileId, disposition: "inline" });
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = URL.createObjectURL(blob);
    previewBody.replaceChildren();
    const media = document.createElement(item.type === "image" ? "img" : "video");
    media.src = previewObjectUrl;
    media.style.maxWidth = "min(86vw, 1000px)";
    media.style.maxHeight = "72vh";
    media.style.display = "block";
    media.style.margin = "0 auto";
    if (item.type === "video") {
      media.controls = true;
      media.playsInline = true;
    }
    previewBody.append(media);
    if (typeof previewDialog.showModal === "function") previewDialog.showModal();
    else window.open(previewObjectUrl, "_blank", "noopener");
  }

  async function moveItem(id, direction) {
    const rows = orderedItems();
    const index = rows.findIndex(([key]) => key === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= rows.length) return;
    [rows[index], rows[target]] = [rows[target], rows[index]];
    const refreshed = await reindex(rows);
    say(`Đã cập nhật thứ tự trình chiếu.${cacheRefreshNote(refreshed)}`, !refreshed);
  }

  async function toggleItem(id) {
  const item = items[id];
  if (!item) return;

  const active = item.active !== true;
  const updatedAt = Date.now();

  await update(ref(db, `${ROOT_PATH}/${id}`), {
    active,
    updatedAt
  });

  items[id] = {
    ...item,
    active,
    updatedAt
  };
  render();

  const refreshed = await refreshPublicCache();

  const statusText = active
    ? "Đã bật nội dung; mục này được công khai trên Index."
    : "Đã tắt nội dung; Index sẽ bỏ qua mục này.";

  say(`${statusText}${cacheRefreshNote(refreshed)}`, !refreshed);
}

  async function renameItem(id) {
  const item = items[id];
  if (!item) return;

  const nextName = prompt("Tên nội dung:", item.name || "");
  if (nextName === null) return;

  const name = nextName.trim();

  if (!name || name.length > 120) {
    throw new Error("Tên nội dung phải từ 1 đến 120 ký tự.");
  }

  const updatedAt = Date.now();

  await update(ref(db, `${ROOT_PATH}/${id}`), {
    name,
    updatedAt
  });

  items[id] = {
    ...item,
    name,
    updatedAt
  };
  render();

  const refreshed = await refreshPublicCache();
  say(`Đã cập nhật tên nội dung.${cacheRefreshNote(refreshed)}`, !refreshed);
}

  function expectedFile(type, file) {
    if (!(file instanceof File) || !file.size) throw new Error("Vui lòng chọn tệp hợp lệ.");
    const extension = String(file.name || "").split(".").pop().toLowerCase();
    if (type === "image") {
      const allowedImageMimes = ["image/jpeg", "image/png", "image/webp"];
      const imageMime = allowedImageMimes.includes(file.type)
        ? file.type
        : ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" }[extension] || "");
      if (!["image/jpeg", "image/png", "image/webp"].includes(imageMime)) throw new Error("Ảnh chỉ nhận JPG, PNG hoặc WEBP.");
      if (file.size > 15 * 1024 * 1024) throw new Error("Ảnh vượt giới hạn 15 MB.");
      return imageMime;
    }
    const isMp4 = file.type === "video/mp4" || extension === "mp4";
    if (!isMp4) throw new Error("Video quảng cáo chỉ nhận file MP4.");
    if (file.size > 80 * 1024 * 1024) throw new Error("Video vượt giới hạn 80 MB.");
    return "video/mp4";
  }

  async function uploadForItem(type, file) {
    const mimeType = expectedFile(type, file);
    const category = type === "image" ? IMAGE_CATEGORY : VIDEO_CATEGORY;
    const uploadFile = file.type === mimeType ? file : new File([file], file.name, { type: mimeType, lastModified: file.lastModified });
    const uploaded = await uploadMedia(uploadFile, { role: "Admin", category });
    if (!uploaded?.assetId) throw new Error("Google Drive không trả về File ID.");
    return {
      fileId: uploaded.assetId,
      fileName: uploaded.fileName || file.name,
      mimeType: uploaded.mimeType || file.type,
      size: Number(uploaded.size || file.size),
      category
    };
  }

  async function replaceItem(id) {
    const old = items[id];
    if (!old) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = old.type === "image" ? "image/jpeg,image/png,image/webp" : "video/mp4,.mp4";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        setBusy(true);
        say("Đang tải file thay thế lên Google Drive...");
        const uploaded = await uploadForItem(old.type, file);
        let cacheRefreshed = false;
const updatedAt = Date.now();

try {
  await update(ref(db, `${ROOT_PATH}/${id}`), {
    ...uploaded,
    updatedAt
  });

  items[id] = {
    ...old,
    ...uploaded,
    updatedAt
  };
  render();

  cacheRefreshed = await refreshPublicCache();
} catch (dbError) {
  await deleteGoogleDriveFile({
    role: "Admin",
    category: uploaded.category,
    fileId: uploaded.fileId
  }).catch(() => {});

  throw dbError;
}
        try {
          await deleteGoogleDriveFile({ role: "Admin", category: old.category, fileId: old.fileId });
          say(`Đã thay file và xóa file cũ trên Google Drive.${cacheRefreshNote(cacheRefreshed)}`, !cacheRefreshed);
        } catch (deleteError) {
          say(`Đã cập nhật file mới, nhưng chưa xóa được file cũ trên Drive: ${deleteError.message}.${cacheRefreshNote(cacheRefreshed)}`, true);
        }
      } catch (error) {
        say(error.message || "Không thể thay file.", true);
      } finally { setBusy(false); }
    }, { once: true });
    input.click();
  }

  async function deleteItem(id) {
    const item = items[id];
    if (!item) return;
    if (!confirm(`Xóa nội dung "${item.name}" và file tương ứng trên Google Drive?`)) return;
    const original = { ...item };
    await update(ref(db, `${ROOT_PATH}/${id}`), { active: false, deleting: true, updatedAt: Date.now() });
    try {
      await deleteGoogleDriveFile({ role: "Admin", category: item.category, fileId: item.fileId });
    } catch (error) {
      await update(ref(db, `${ROOT_PATH}/${id}`), { active: original.active === true, deleting: false, updatedAt: Date.now() }).catch(() => {});
      const refreshed = await refreshPublicCache();
      throw new Error(`Không xóa được file trên Google Drive; bản ghi vẫn được giữ lại. ${error.message}${cacheRefreshNote(refreshed)}`);
    }
    await remove(ref(db, `${ROOT_PATH}/${id}`));

delete items[id];
render();

const refreshed = await reindex(orderedItems());

say(
  `Đã xóa nội dung và file trên Google Drive.${cacheRefreshNote(refreshed)}`,
  !refreshed
);
  }

  form?.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    try {
      setBusy(true);
      await verifyAdmin();
      const name = String(form.elements.namedItem("name").value || "").trim();
      const type = String(typeSelect.value || "");
      const file = fileInput.files?.[0];
      if (!name || name.length > 120) throw new Error("Tên nội dung phải từ 1 đến 120 ký tự.");
      if (!["image", "video"].includes(type)) throw new Error("Loại nội dung không hợp lệ.");
      expectedFile(type, file);
      say("Đang tải nội dung lên Google Drive...");
      const uploaded = await uploadForItem(type, file);
      const itemRef = ref(db, ROOT_PATH);
      const newRef = push(itemRef);
      const item = {
        name, type, ...uploaded,
        active: true,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      let createdOrder = 0;
      try {
        const transaction = await runTransaction(itemRef, current => {
          const next = current && typeof current === "object" ? { ...current } : {};
          const maxOrder = Object.values(next).reduce((max, entry) => Math.max(max, Number(entry?.order || 0)), 0);
          createdOrder = maxOrder + 1;
          next[newRef.key] = { ...item, order: createdOrder };
          return next;
        });
	if (!transaction.committed) {
  throw new Error("Firebase không ghi nhận được nội dung mới.");
}

// Cập nhật danh sách theo kết quả transaction thực tế.
items = transaction.snapshot.val() || {};
render();
      } catch (dbError) {
        await deleteGoogleDriveFile({ role: "Admin", category: uploaded.category, fileId: uploaded.fileId }).catch(() => {});
        throw dbError;
      }
      const refreshed = await refreshPublicCache();
      form.reset();
      updateFilePicker();
      say(`Đã thêm nội dung ở STT ${createdOrder}. Nội dung đang bật và được công khai trên Index.${cacheRefreshNote(refreshed)}`, !refreshed);
    } catch (error) {
      console.error("Site media upload:", error);
      say(error.message || "Không thể thêm nội dung.", true);
    } finally { setBusy(false); }
  });

  function updateFilePicker() {
    if (!fileInput || !typeSelect) return;
    const type = typeSelect.value;
    fileInput.accept = type === "image" ? "image/jpeg,image/png,image/webp" : "video/mp4,.mp4";
    const hint = root.querySelector("[data-media-file-hint]");
    if (hint) hint.textContent = type === "image" ? "Ảnh JPG, PNG hoặc WEBP. Tối đa 15 MB." : "Video MP4. Tối đa 80 MB. Video sẽ phát hết clip.";
  }
  typeSelect?.addEventListener("change", updateFilePicker);
  previewDialog?.querySelector("[data-media-preview-close]")?.addEventListener("click", () => previewDialog.close());
  previewDialog?.addEventListener("close", () => {
    previewBody?.replaceChildren();
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = "";
  });
  refreshButton?.addEventListener("click", async () => {
    try {
      await verifyAdmin();
      const refreshed = await refreshPublicCache();
      say(
        refreshed
          ? "Đã làm mới cache quảng cáo công khai từ Firebase."
          : "Không làm mới được cache; vui lòng kiểm tra Worker/KV rồi nhấn Làm mới lại.",
        !refreshed
      );
      render();
    } catch (error) {
      say(error.message, true);
    }
  });

  (async () => {
  try {
    await verifyAdmin();

    const snapshot = await get(ref(db, ROOT_PATH));
    items = snapshot.val() || {};

    render();

    const activeCount = orderedItems()
      .filter(([, item]) => item.active === true).length;

    say(
      `Đã tải ${orderedItems().length} nội dung; ${activeCount} nội dung đang bật và công khai.`
    );

    updateFilePicker();
  } catch (error) {
    say(error.message || "Không thể khởi tạo quản lý quảng cáo.", true);
  }
})();

return () => {
  if (previewObjectUrl) {
    URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = "";
  }
};
}
