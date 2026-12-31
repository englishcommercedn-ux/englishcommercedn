import { auth } from "../../../scripts/firebaseConfig.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

const WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const MAX_DOC_SIZE = 30 * 1024 * 1024;
const MAX_MEDIA_SIZE = 80 * 1024 * 1024;
const DOC_CATEGORIES = ["lesson", "exercise", "fourskill"];
const VOICES = {
  "vh-s3-engb-richard": "UK Male — Richard",
  "vh-s3-engb-sophia": "UK Female — Sophia",
  "vh-s3-en-sarah": "US Female — Sarah",
  "vh-s3-en-ethan": "US Male — Ethan"
};

function waitForUser() {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    unsubscribe = onAuthStateChanged(auth, user => {
      unsubscribe();
      if (user) resolve(user);
      else reject(new Error("Vui lòng đăng nhập tài khoản giáo viên."));
    }, error => { unsubscribe(); reject(error); });
  });
}

async function api(path, options = {}) {
  const user = await waitForUser();
  const token = await user.getIdToken();
  const response = await fetch(`${WORKER_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body && !(options.body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  if (options.rawResponse) {
    if (!response.ok) {
      let message = `Worker báo lỗi HTTP ${response.status}.`;
      try { const data = await response.json(); message = data.message || data.error || message; } catch {}
      throw new Error(message);
    }
    return response;
  }
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok || data.success === false) {
    throw new Error(data.message || data.error || `Worker báo lỗi HTTP ${response.status}.`);
  }
  return data;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}

function setStatus(node, message, type = "") {
  if (!node) return;
  node.textContent = message;
  node.className = `tam-status ${type}`.trim();
}

function getProjectId(root) {
  return root.querySelector("[data-project-select]")?.value || "";
}

function getFileCategory(file, documentCategory) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (["mp3", "m4a", "wav"].includes(ext)) return "audio";
  if (["mp4", "mov", "webm"].includes(ext)) return "video";
  if (["doc", "docx", "pdf"].includes(ext)) return documentCategory;
  throw new Error(`Định dạng ${file.name} chưa được hỗ trợ. Chỉ nhận Word, PDF, MP3, M4A, WAV, MP4, MOV, WEBM.`);
}

function validateFile(file, category) {
  const ext = file.name.split(".").pop().toLowerCase();
  const limit = category === "audio" || category === "video" ? MAX_MEDIA_SIZE : MAX_DOC_SIZE;
  if (!file.size || file.size > limit) {
    throw new Error(`${file.name}: dung lượng tối đa ${Math.round(limit / 1024 / 1024)} MB.`);
  }
  if (category === "audio" && !["mp3", "m4a", "wav"].includes(ext)) throw new Error(`Tệp ${file.name} không đúng định dạng audio.`);
  if (category === "video" && !["mp4", "mov", "webm"].includes(ext)) throw new Error(`Tệp ${file.name} không đúng định dạng video.`);
  if (DOC_CATEGORIES.includes(category) && !["doc", "docx", "pdf"].includes(ext)) throw new Error(`Tệp ${file.name} không đúng định dạng Word/PDF.`);
}

function formatSize(bytes) {
  const size = Number(bytes || 0);
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(2)} MB`;
  if (size >= 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${size} B`;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("vi-VN");
}

function categoryName(value) {
  return ({ lesson: "Bài giảng", exercise: "Bài tập", fourskill: "4 kỹ năng", audio: "MP3/Audio", video: "MP4/Video" })[value] || value || "—";
}

function renderFiles(files) {
  if (!files.length) return `<tr><td colspan="6" class="tam-empty">Chưa có file trong dự án này.</td></tr>`;
  return files.map((file, index) => {
    const ext = String(file.name || "").split(".").pop().toLowerCase();
    const isAudio = ["mp3", "m4a", "wav"].includes(ext);
    const isVideo = ["mp4", "mov", "webm"].includes(ext);
    const isWord = ["doc", "docx"].includes(ext);
    const isPdf = ext === "pdf";
    const openUrl = isWord ? file.docsUrl : (isPdf ? file.viewUrl : file.webViewLink);
    const openLabel = isWord ? "Mở Docs" : isPdf ? "Xem PDF" : "Mở Drive";
    return `<tr>
      <td>${index + 1}</td>
      <td>${esc(file.projectName || "")}</td>
      <td class="tam-file-name">${esc(file.name)}</td>
      <td>${esc(categoryName(file.category))} · ${formatSize(file.size)}</td>
      <td>${openUrl ? `<a href="${esc(openUrl)}" target="_blank" rel="noopener">Mở link GG</a>` : "—"}</td>
      <td class="tam-actions">
        ${(isAudio || isVideo) ? `<button type="button" data-media-action="preview" data-file-id="${esc(file.id)}" data-file-name="${esc(file.name)}" data-file-kind="${isAudio ? "audio" : "video"}"> ${isAudio ? "Nghe" : "Xem"}</button>` : ""}
        ${(isWord || isPdf) && openUrl ? `<a href="${esc(openUrl)}" target="_blank" rel="noopener">${openLabel}</a>` : ""}
        <button type="button" data-media-action="download" data-file-id="${esc(file.id)}" data-file-name="${esc(file.name)}">Tải về</button>
        <button type="button" class="tam-delete" data-media-action="delete" data-file-id="${esc(file.id)}" data-file-name="${esc(file.name)}">Xóa</button>
      </td>
    </tr>`;
  }).join("");
}

export async function initTeacherAIMedia(root) {
  if (!root) return () => {};
  const page = root.querySelector("[data-ai-media-root]");
  if (!page) return () => {};

  let destroyed = false;
  let busy = false;
  let generatedBlob = null;
  let generatedUrl = "";
  let previewUrl = "";
  let previewDialog = null;

  const textInput = page.querySelector("[data-media-text]");
  const fileNameInput = page.querySelector("[data-media-filename]");
  const quotaInfo = page.querySelector("[data-media-quota]");
  let currentFiles = [];
  const voiceSelect = page.querySelector("[data-media-voice]");
  const speedInput = page.querySelector("[data-media-speed]");
  const speedValue = page.querySelector("[data-media-speed-value]");
  const createButton = page.querySelector("[data-media-create-mp3]");
  const saveButton = page.querySelector("[data-media-save-mp3]");
  const audioPreview = page.querySelector("[data-media-audio-preview]");
  const uploadPickButton = page.querySelector("[data-media-upload-pick]");
  const uploadInput = page.querySelector("[data-media-files]");
  const docCategory = page.querySelector("[data-media-doc-category]");
  const fileInfo = page.querySelector("[data-media-file-info]");
  const status = page.querySelector("[data-media-status]");
  const listBody = page.querySelector("[data-media-file-list]");
  const refreshButton = page.querySelector("[data-media-refresh]");

  const setBusy = value => {
    busy = value;
    createButton.disabled = busy;
    uploadPickButton.disabled = busy;
    saveButton.disabled = busy || !generatedBlob || !getProjectId(root);
    refreshButton.disabled = busy || !getProjectId(root);
  };

  const loadFiles = async () => {
    const projectId = getProjectId(root);
    if (!projectId) {
      listBody.innerHTML = `<tr><td colspan="6" class="tam-empty">Chọn dự án để xem file.</td></tr>`;
      refreshButton.disabled = true;
      return;
    }
    refreshButton.disabled = true;
    try {
      const result = await api(`/google-drive/projects/files?projectId=${encodeURIComponent(projectId)}`);
      if (destroyed || projectId !== getProjectId(root)) return;
      currentFiles = Array.isArray(result.files) ? result.files : [];
      listBody.innerHTML = renderFiles(currentFiles);
      suggestMp3Name();
      setStatus(status, `Đã tải ${result.files?.length || 0} file trong dự án.`, "success");
    } catch (error) {
      listBody.innerHTML = `<tr><td colspan="6" class="tam-empty">Không tải được danh sách file.</td></tr>`;
      setStatus(status, error.message || "Không thể tải danh sách file.", "error");
    } finally {
      refreshButton.disabled = !getProjectId(root) || busy;
    }
  };

  const onProjectChanged = () => {
    saveButton.disabled = busy || !generatedBlob || !getProjectId(root);
    loadFiles();
  };

const suggestMp3Name = () => {
  const projectSelect = root.querySelector("[data-project-select]");
  const projectName = String(
    projectSelect?.selectedOptions?.[0]?.textContent || ""
  ).trim();

  if (!projectName) {
    fileNameInput.value = "AI-MP3.mp3";
    return;
  }

  const escaped = projectName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `^${escaped}\\s+-\\s+AUDIO\\s+(\\d+)\\.mp3$`,
    "i"
  );

  let highest = 0;

  currentFiles.forEach(file => {
    if (String(file.category || "") !== "audio") return;

    const match = String(file.name || "").match(pattern);
    if (match) highest = Math.max(highest, Number(match[1]));
  });

  fileNameInput.value = `${projectName} - AUDIO ${highest + 1}.mp3`;
};

const loadVoiceHueQuota = async () => {
  try {
    const result = await api("/media/quota");

    quotaInfo.textContent =
      `Hôm nay: ${Number(result.dailyUsed || 0).toLocaleString("vi-VN")}` +
      ` / 2.000 ký tự · ` +
      `Tháng này: ${Number(result.monthlyUsed || 0).toLocaleString("vi-VN")}` +
      ` / 10.000 ký tự`;

    quotaInfo.classList.remove("error");
    quotaInfo.classList.add("success");
  } catch (error) {
    quotaInfo.textContent = error.message || "Không tải được quota VoiceHue.";
    quotaInfo.classList.add("error");
  }
};

  const onCreateMp3 = async () => {
    const text = String(textInput.value || "").trim();
    if (!getProjectId(root)) return setStatus(status, "Anh cần chọn dự án môn học trước.", "error");
    if (!text) return setStatus(status, "Anh hãy nhập nội dung cần chuyển thành MP3.", "error");
    if (text.length > 5000) return setStatus(status, "VoiceHue miễn phí giới hạn 5.000 ký tự cho mỗi lần tạo.", "error");
    setBusy(true);
    setStatus(status, "Đang tạo MP3 bằng VoiceHue...", "");
    try {
      const response = await api("/media/tts", {
        method: "POST",
        body: JSON.stringify({ text, voice: voiceSelect.value, speed: Number(speedInput.value || 0.95) }),
        rawResponse: true
      });
      generatedBlob = await response.blob();
      if (!generatedBlob.size) throw new Error("VoiceHue trả về tệp MP3 rỗng.");
      if (generatedUrl) URL.revokeObjectURL(generatedUrl);
      generatedUrl = URL.createObjectURL(generatedBlob);
      audioPreview.src = generatedUrl;
      audioPreview.hidden = false;
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,"0")}${String(now.getDate()).padStart(2,"0")}-${String(now.getHours()).padStart(2,"0")}${String(now.getMinutes()).padStart(2,"0")}${String(now.getSeconds()).padStart(2,"0")}`;
      page.dataset.generatedName = fileNameInput.value.trim();

if (!page.dataset.generatedName) {
  page.dataset.generatedName = `AI-MP3-${stamp}.mp3`;
  fileNameInput.value = page.dataset.generatedName;
}

// Chỉ xóa nội dung sau khi VoiceHue tạo MP3 thành công.
textInput.value = "";
saveButton.disabled = false;
await loadVoiceHueQuota();
setStatus(
  status,
  `Đã tạo MP3 (${formatSize(generatedBlob.size)}). Nội dung đã được xóa để anh nhập bài mới. Anh nghe thử trước khi lưu.`,
  "success"
);
    } catch (error) {
      generatedBlob = null;
      saveButton.disabled = true;
      setStatus(status, error.message || "Không thể tạo MP3.", "error");
    } finally { setBusy(false); }
  };

  const saveGeneratedMp3 = async () => {
    const projectId = getProjectId(root);
    if (!projectId || !generatedBlob) return;
    setBusy(true);
    setStatus(status, "Đang lưu MP3 vào Google Drive/audio...", "");
    try {
      const form = new FormData();
      form.append("projectId", projectId);
      form.append("category", "audio");
      let fileName = String(fileNameInput.value || "").trim();

if (!fileName) {
  fileName = page.dataset.generatedName || "AI-MP3.mp3";
}

fileName = fileName.replace(/[\\/:*?"<>|]/g, "-");

if (!fileName.toLowerCase().endsWith(".mp3")) {
  fileName += ".mp3";
}

form.append("file", generatedBlob, fileName);
      const result = await api("/google-drive/projects/files/upload", { method: "POST", body: form });
      setStatus(status, result.message || "Đã lưu MP3 vào Google Drive.", "success");
      await loadFiles();
    } catch (error) { setStatus(status, error.message || "Không thể lưu MP3.", "error"); }
    finally { setBusy(false); }
  };

  const uploadSelectedFiles = async () => {
    const projectId = getProjectId(root);
    const files = Array.from(uploadInput.files || []);
    if (!projectId) return setStatus(status, "Anh cần chọn dự án môn học trước.", "error");
    if (!files.length) return;
    const prepared = [];
    try {
      for (const file of files) {
        const category = getFileCategory(file, docCategory.value);
        validateFile(file, category);
        prepared.push({ file, category });
      }
    } catch (error) {
      uploadInput.value = "";
      fileInfo.textContent = "Chưa chọn tệp.";
      return setStatus(status, error.message, "error");
    }
    setBusy(true);
    let done = 0;
    try {
      for (const item of prepared) {
        if (destroyed) return;
        setStatus(status, `Đang tải ${done + 1}/${prepared.length}: ${item.file.name} vào ${item.category}...`, "");
        const form = new FormData();
        form.append("projectId", projectId);
        form.append("category", item.category);
        form.append("file", item.file, item.file.name);
        await api("/google-drive/projects/files/upload", { method: "POST", body: form });
        done++;
      }
      uploadInput.value = "";
      fileInfo.textContent = "Chưa chọn tệp.";
      setStatus(status, `Đã tải ${done} file lên Google Drive.`, "success");
      await loadFiles();
    } catch (error) {
      setStatus(status, `Đã tải ${done}/${prepared.length} file. ${error.message || "Upload thất bại."}`, "error");
      await loadFiles();
    } finally { setBusy(false); }
  };

  const getFileResponse = async fileId => api(
    `/google-drive/projects/files/download?projectId=${encodeURIComponent(getProjectId(root))}&fileId=${encodeURIComponent(fileId)}`,
    { rawResponse: true }
  );

  const downloadFile = async (fileId, fileName, button) => {
    button.disabled = true;
    try {
      const response = await getFileResponse(fileId);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName || "hoc-lieu";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setStatus(status, error.message || "Không thể tải file.", "error"); }
    finally { button.disabled = false; }
  };

  const closePreview = () => {
    if (previewDialog?.open) previewDialog.close();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
    previewDialog?.remove();
    previewDialog = null;
  };

  const previewFile = async (fileId, fileName, kind, button) => {
    button.disabled = true;
    try {
      const response = await getFileResponse(fileId);
      const blob = await response.blob();
      previewUrl = URL.createObjectURL(blob);
      previewDialog = document.createElement("dialog");
      previewDialog.className = "tam-preview-dialog";
      const media = kind === "audio"
        ? `<audio controls autoplay src="${previewUrl}"></audio>`
        : `<video controls autoplay playsinline src="${previewUrl}"></video>`;
      previewDialog.innerHTML = `<div class="tam-preview-head"><strong>${esc(fileName)}</strong><button type="button" data-preview-close>Đóng</button></div><div class="tam-preview-body">${media}</div>`;
      page.appendChild(previewDialog);
      previewDialog.querySelector("[data-preview-close]").addEventListener("click", closePreview);
      previewDialog.addEventListener("click", event => { if (event.target === previewDialog) closePreview(); });
      previewDialog.addEventListener("close", () => { if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = ""; previewDialog?.remove(); previewDialog = null; }, { once: true });
      previewDialog.showModal();
    } catch (error) { setStatus(status, error.message || "Không thể mở file xem trước.", "error"); }
    finally { button.disabled = false; }
  };

  const onListClick = async event => {
    const button = event.target.closest("[data-media-action]");
    if (!button) return;
    const action = button.dataset.mediaAction;
    const fileId = button.dataset.fileId;
    const fileName = button.dataset.fileName || "";
    if (action === "download") return downloadFile(fileId, fileName, button);
    if (action === "preview") return previewFile(fileId, fileName, button.dataset.fileKind, button);
    if (action === "delete") {
      if (!window.confirm(`Xóa file “${fileName}” khỏi Google Drive?`)) return;
      button.disabled = true;
      try {
        await api("/google-drive/projects/files/delete", { method: "POST", body: JSON.stringify({ projectId: getProjectId(root), fileId }) });
        setStatus(status, `Đã xóa ${fileName}.`, "success");
        await loadFiles();
      } catch (error) { setStatus(status, error.message || "Không thể xóa file.", "error"); }
      finally { button.disabled = false; }
    }
  };

  const onUploadPick = () => uploadInput.click();
  const onSpeedChange = () => { speedValue.textContent = Number(speedInput.value).toFixed(2); };

  const onUploadInputChange = () => {
    const files = Array.from(uploadInput.files || []);
    fileInfo.textContent = files.length ? `Đã chọn ${files.length} file: ${files.map(file => file.name).join("; ")}` : "Chưa chọn tệp.";
    if (files.length) uploadSelectedFiles();
  };

  createButton.addEventListener("click", onCreateMp3);
  saveButton.addEventListener("click", saveGeneratedMp3);
  uploadPickButton.addEventListener("click", onUploadPick);
  uploadInput.addEventListener("change", onUploadInputChange);
  refreshButton.addEventListener("click", loadFiles);
  listBody.addEventListener("click", onListClick);
  speedInput.addEventListener("input", onSpeedChange);
  document.addEventListener("teacher-ai-projects-changed", onProjectChanged);

  Object.entries(VOICES).forEach(([id, label]) => {
    if (![...voiceSelect.options].some(option => option.value === id)) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      voiceSelect.appendChild(option);
    }
  });
  voiceSelect.value = "vh-s3-engb-richard";
  speedValue.textContent = Number(speedInput.value || 0.95).toFixed(2);
  saveButton.disabled = true;
  refreshButton.disabled = !getProjectId(root);
  await loadVoiceHueQuota();

if (getProjectId(root)) {
  await loadFiles();
} else {
  suggestMp3Name();
}

  return () => {
    destroyed = true;
    closePreview();
    if (generatedUrl) URL.revokeObjectURL(generatedUrl);
    createButton.removeEventListener("click", onCreateMp3);
    saveButton.removeEventListener("click", saveGeneratedMp3);
    uploadPickButton.removeEventListener("click", onUploadPick);
    uploadInput.removeEventListener("change", onUploadInputChange);
    refreshButton.removeEventListener("click", loadFiles);
    listBody.removeEventListener("click", onListClick);
    speedInput.removeEventListener("input", onSpeedChange);
    document.removeEventListener("teacher-ai-projects-changed", onProjectChanged);
  };
}
