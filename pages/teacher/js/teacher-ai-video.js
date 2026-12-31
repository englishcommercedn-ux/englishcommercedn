import { auth } from "../../../scripts/firebaseConfig.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

const WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const MAX_IMAGES = 20;
const MAX_IMAGE_SIZE = 8 * 1024 * 1024;
const MAX_AUDIO_SIZE = 50 * 1024 * 1024;
const FFMPEG_VERSION = "0.12.10";
const FFMPEG_CORE_VERSION = "0.12.10";

function waitForUser() {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  return new Promise((resolve, reject) => {
    let off = () => {};
    off = onAuthStateChanged(auth, user => { off(); user ? resolve(user) : reject(new Error("Vui lòng đăng nhập tài khoản giáo viên.")); }, error => { off(); reject(error); });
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
  let data = {};
  if (options.rawResponse) {
    if (!response.ok) {
      try { data = await response.json(); } catch {}
      throw new Error(data.message || data.error || `Worker báo lỗi HTTP ${response.status}.`);
    }
    return response;
  }
  try { data = await response.json(); } catch {}
  if (!response.ok || data.success === false) throw new Error(data.message || data.error || `Worker báo lỗi HTTP ${response.status}.`);
  return data;
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function safeFileName(value) {
  let name = String(value || "").trim().replace(/[\\/:*?"<>|]/g, "-");
  if (!name) name = `VIDEO-${new Date().toISOString().replace(/[:.]/g, "-")}.mp4`;
  if (!name.toLowerCase().endsWith(".mp4")) name += ".mp4";
  return name;
}

function getProjectId(root) { return root.querySelector("[data-project-select]")?.value || ""; }



async function loadFFmpeg(onLog) {
  const [{ FFmpeg }, { toBlobURL }] = await Promise.all([
    import(`https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@${FFMPEG_VERSION}/dist/esm/index.js`),
    import(`https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.1/dist/esm/index.js`)
  ]);

  const ffmpeg = new FFmpeg();

  ffmpeg.on("log", ({ message }) => onLog?.(message));

  const coreBase = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/esm`;

  // Worker chính được phục vụ trực tiếp từ hosting cùng origin.
  // Không chuyển worker.js thành Blob URL vì nó cần import module tương đối.
  const classWorkerURL = new URL(
    "/vendor/ffmpeg/0.12.10/worker.js",
    window.location.origin
  ).href;

  // Core và WASM vẫn tải từ CDN như cấu hình hiện tại.
  const coreURL = await toBlobURL(
    `${coreBase}/ffmpeg-core.js`,
    "text/javascript"
  );

  const wasmURL = await toBlobURL(
    `${coreBase}/ffmpeg-core.wasm`,
    "application/wasm"
  );

  await ffmpeg.load({
    classWorkerURL,
    coreURL,
    wasmURL
  });

  return ffmpeg;
}



export async function initTeacherAIVideo(root) {
  if (!root) return () => {};

  const page = root.matches("[data-teacher-video-maker]")
    ? root
    : root.querySelector("[data-teacher-video-maker]");

  if (!page) return () => {};

  const imageInput = page.querySelector("[data-tvm-images]");
  const audioInput = page.querySelector("[data-tvm-audio]");
  const ratioSelect = page.querySelector("[data-tvm-ratio]");
  const nameInput = page.querySelector("[data-tvm-name]");
  const imageInfo = page.querySelector("[data-tvm-image-info]");
  const audioInfo = page.querySelector("[data-tvm-audio-info]");
  const imageList = page.querySelector("[data-tvm-image-list]");
  const audioPreview = page.querySelector("[data-tvm-audio-preview]");
  const createButton = page.querySelector("[data-tvm-create]");
  const saveButton = page.querySelector("[data-tvm-save]");
  const status = page.querySelector("[data-tvm-status]");
  const videoPreview = page.querySelector("[data-tvm-preview]");
  const libraryList = page.querySelector("[data-tvm-library-list]");
  const libraryStatus = page.querySelector("[data-tvm-library-status]");
  const libraryRefresh = page.querySelector("[data-tvm-library-refresh]");
  const projectSelect = root.querySelector("[data-project-select]");

  let images = [];
  let audioFile = null;
  let audioDuration = 0;
  let ffmpeg = null;
  let busy = false;
  let destroyed = false;
  let outputBlob = null;
  let outputProjectId = "";
  let outputUrl = "";
  let audioUrl = "";
  let savedVideos = [];
  let libraryBusy = false;
  let libraryPreviewUrl = "";

  const setStatus = (message, type = "") => { status.textContent = message; status.className = `tvm-status ${type}`.trim(); };
  const setBusy = value => {
    busy = value;
    createButton.disabled = value;
    imageInput.disabled = value;
    audioInput.disabled = value;
    ratioSelect.disabled = value;
    saveButton.disabled = value || !outputBlob || !getProjectId(root);
  };

  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);

  const formatDate = value => {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("vi-VN");
  };

  const renderSavedVideos = () => {
    if (!savedVideos.length) {
      libraryList.innerHTML = '<tr><td colspan="5" class="tvm-muted">Dự án chưa có video MP4 nào.</td></tr>';
      return;
    }
    libraryList.innerHTML = savedVideos.map((file, index) => `
      <tr>
        <td>${index + 1}</td>
        <td><div class="tvm-library-name">${escapeHtml(file.name || "Video không tên")}</div></td>
        <td>${formatSize(Number(file.size || 0))}</td>
        <td>${escapeHtml(formatDate(file.createdTime || file.modifiedTime))}</td>
        <td><div class="tvm-library-actions">
          <button type="button" data-tvm-file-download="${escapeHtml(file.id)}">Tải về</button>
          <button type="button" data-tvm-file-view="${escapeHtml(file.id)}">Xem</button>
          <button type="button" data-tvm-file-delete="${escapeHtml(file.id)}">Xóa</button>
        </div></td>
      </tr>`).join("");
  };

  const loadSavedVideos = async () => {
    const projectId = getProjectId(root);
    if (!projectId) {
      savedVideos = [];
      renderSavedVideos();
      libraryStatus.textContent = "Chọn dự án để xem danh sách MP4.";
      return;
    }
    if (libraryBusy) return;
    libraryBusy = true;
    libraryRefresh.disabled = true;
    libraryStatus.className = "tvm-status";
    libraryStatus.textContent = "Đang tải danh sách video từ Google Drive...";
    try {
      const result = await api(`/google-drive/projects/files?projectId=${encodeURIComponent(projectId)}`);
      if (projectId !== getProjectId(root)) return;
      savedVideos = (Array.isArray(result.files) ? result.files : [])
        .filter(file => file.category === "video" && /\.(mp4)$/i.test(file.name || ""));
      renderSavedVideos();
      libraryStatus.textContent = `Đã tải ${savedVideos.length} video MP4 trong dự án.`;
    } catch (error) {
      savedVideos = [];
      renderSavedVideos();
      libraryStatus.className = "tvm-status error";
      libraryStatus.textContent = error.message || "Không tải được danh sách MP4.";
    } finally {
      libraryBusy = false;
      libraryRefresh.disabled = false;
    }
  };

  const onLibraryClick = async event => {
    const downloadButton = event.target.closest("[data-tvm-file-download]");
    const viewButton = event.target.closest("[data-tvm-file-view]");
    const deleteButton = event.target.closest("[data-tvm-file-delete]");
    const projectId = getProjectId(root);
    if (viewButton) {
      const fileId = viewButton.dataset.tvmFileView;
      const file = savedVideos.find(item => item.id === fileId);
      if (!fileId) return;
      viewButton.disabled = true;
      libraryStatus.className = "tvm-status";
      libraryStatus.textContent = `Đang tải video “${file?.name || "MP4"}” để xem trong tab...`;
      try {
        const response = await api(`/google-drive/projects/files/download?projectId=${encodeURIComponent(projectId)}&fileId=${encodeURIComponent(fileId)}`, { rawResponse: true });
        const blob = await response.blob();
        if (!blob.size) throw new Error("File video tải về rỗng.");
        if (libraryPreviewUrl) URL.revokeObjectURL(libraryPreviewUrl);
        libraryPreviewUrl = URL.createObjectURL(blob);
        videoPreview.pause();
        videoPreview.src = libraryPreviewUrl;
        videoPreview.hidden = false;
        videoPreview.load();
        libraryStatus.className = "tvm-status success";
        libraryStatus.textContent = `Đang xem: ${file?.name || "Video MP4"} — video được phát ngay tại khung Preview phía trên.`;
        videoPreview.scrollIntoView({ behavior: "smooth", block: "center" });
      } catch (error) {
        libraryStatus.className = "tvm-status error";
        libraryStatus.textContent = error.message || "Không tải được video để xem.";
      } finally {
        viewButton.disabled = false;
      }
      return;
    }
    if (downloadButton) {
      const fileId = downloadButton.dataset.tvmFileDownload;
      downloadButton.disabled = true;
      try {
        const response = await api(`/google-drive/projects/files/download?projectId=${encodeURIComponent(projectId)}&fileId=${encodeURIComponent(fileId)}`, { rawResponse: true });
        const blob = await response.blob();
        const file = savedVideos.find(item => item.id === fileId);
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = file?.name || "video.mp4";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      } catch (error) {
        libraryStatus.className = "tvm-status error";
        libraryStatus.textContent = error.message || "Không tải được video.";
      } finally { downloadButton.disabled = false; }
      return;
    }
    if (deleteButton) {
      const fileId = deleteButton.dataset.tvmFileDelete;
      const file = savedVideos.find(item => item.id === fileId);
      if (!window.confirm(`Anh có chắc muốn xóa video “${file?.name || "này"}” khỏi Google Drive không?`)) return;
      deleteButton.disabled = true;
      try {
        const result = await api("/google-drive/projects/files/delete", {
          method: "POST",
          body: JSON.stringify({ projectId, fileId })
        });
        libraryStatus.className = "tvm-status success";
        libraryStatus.textContent = result.message || "Đã xóa video khỏi Google Drive.";
        await loadSavedVideos();
      } catch (error) {
        deleteButton.disabled = false;
        libraryStatus.className = "tvm-status error";
        libraryStatus.textContent = error.message || "Không xóa được video.";
      }
    }
  };

  const renderImages = () => {
    imageList.innerHTML = images.map((file, index) => {
      const url = URL.createObjectURL(file);
      file.__previewUrl && URL.revokeObjectURL(file.__previewUrl);
      file.__previewUrl = url;
      return `<div class="tvm-image"><img src="${url}" alt=""><div class="tvm-image-name">${index + 1}. ${file.name.replace(/[&<>"']/g, "")}</div><div class="tvm-image-controls"><button type="button" data-tvm-move="up" data-index="${index}" ${index === 0 ? "disabled" : ""}>↑</button><button type="button" data-tvm-move="down" data-index="${index}" ${index === images.length - 1 ? "disabled" : ""}>↓</button><button type="button" data-tvm-remove="${index}">×</button></div></div>`;
    }).join("");
    imageInfo.textContent = images.length ? `Đã chọn ${images.length}/${MAX_IMAGES} ảnh · ${formatSize(images.reduce((sum, file) => sum + file.size, 0))}` : "Chưa chọn hình ảnh.";
  };

  const onImagesChange = () => {
    const selected = Array.from(imageInput.files || []);
    if (selected.length > MAX_IMAGES) { setStatus(`Chỉ chọn tối đa ${MAX_IMAGES} ảnh cho một video.`, "error"); imageInput.value = ""; return; }
    const invalid = selected.find(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > MAX_IMAGE_SIZE || !file.size);
    if (invalid) { setStatus(`${invalid.name}: chỉ nhận JPG, PNG, WebP; tối đa 8 MB/ảnh.`, "error"); imageInput.value = ""; return; }
    images.forEach(file => file.__previewUrl && URL.revokeObjectURL(file.__previewUrl));
    images = selected;
    renderImages();
    outputBlob = null;
    saveButton.disabled = true;
    setStatus(images.length ? "Đã nhận hình ảnh. Tiếp tục chọn MP3." : "Chưa chọn hình ảnh.");
  };

  const onImageListClick = event => {
    const remove = event.target.closest("[data-tvm-remove]");
    const move = event.target.closest("[data-tvm-move]");
    if (remove) images.splice(Number(remove.dataset.tvmRemove), 1);
    if (move) {
      const index = Number(move.dataset.index);
      const target = move.dataset.tvmMove === "up" ? index - 1 : index + 1;
      if (target >= 0 && target < images.length) [images[index], images[target]] = [images[target], images[index]];
    }
    if (remove || move) { renderImages(); outputBlob = null; saveButton.disabled = true; }
  };

  const onAudioChange = async () => {
    const file = audioInput.files?.[0] || null;
    audioFile = null;
    audioDuration = 0;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = "";
    audioPreview.hidden = true;
    if (!file) { audioInfo.textContent = "Chưa chọn MP3."; return; }
    if (file.type !== "audio/mpeg" && !file.name.toLowerCase().endsWith(".mp3")) { setStatus("Chỉ nhận file MP3.", "error"); audioInput.value = ""; return; }
    if (!file.size || file.size > MAX_AUDIO_SIZE) { setStatus("MP3 phải có dung lượng tối đa 50 MB.", "error"); audioInput.value = ""; return; }
    const url = URL.createObjectURL(file);
    audioPreview.src = url;
    audioPreview.hidden = false;
    audioUrl = url;
    try {
      await new Promise((resolve, reject) => {
        audioPreview.onloadedmetadata = resolve;
        audioPreview.onerror = () => reject(new Error("Không đọc được thời lượng MP3."));
        audioPreview.load();
      });
      audioDuration = audioPreview.duration;
      if (!Number.isFinite(audioDuration) || audioDuration <= 0) throw new Error("Thời lượng MP3 không hợp lệ.");
      audioFile = file;
      audioInfo.textContent = `${file.name} · ${Math.floor(audioDuration / 60)}:${String(Math.floor(audioDuration % 60)).padStart(2, "0")} · ${formatSize(file.size)}`;
      outputBlob = null;
      saveButton.disabled = true;
      setStatus("Đã nhận MP3. Có thể tạo video.");
    } catch (error) {
      audioInput.value = "";
      audioInfo.textContent = "Không đọc được MP3.";
      setStatus(error.message, "error");
    }
  };

  const createVideo = async () => {
    if (!getProjectId(root)) return setStatus("Anh cần chọn dự án môn học trước.", "error");
    if (!images.length) return setStatus("Anh hãy chọn ít nhất một hình ảnh.", "error");
    if (!audioFile || !audioDuration) return setStatus("Anh hãy chọn file MP3 hợp lệ.", "error");
    if (audioDuration > 600) return setStatus("Bản đầu giới hạn video tối đa 10 phút để tránh quá tải trình duyệt.", "error");
    setBusy(true);
    outputBlob = null;
    outputProjectId = getProjectId(root);
    saveButton.disabled = true;
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = "";
    videoPreview.hidden = true;
    setStatus("Đang tải bộ xử lý FFmpeg lần đầu. Vui lòng giữ trang mở...");
    try {
      if (!ffmpeg) {
  setStatus("Đang khởi tạo FFmpeg 0.12.10...");

  ffmpeg = await loadFFmpeg(message => {
    if (!destroyed && /frame=|time=|video:|audio:/.test(message)) {
      setStatus(`Đang xử lý video...\n${message.slice(0, 240)}`);
    }
  });
}
      const [width, height] = ratioSelect.value === "9:16" ? [720, 1280] : [1280, 720];
      const framesPerSecond = 25;
      const inputNames = [];
      const sceneDuration = audioDuration / images.length;
      for (let i = 0; i < images.length; i++) {
        const extension = images[i].type === "image/png" ? "png" : images[i].type === "image/webp" ? "webp" : "jpg";
        const inputName = `scene_${i}.${extension}`;
        await ffmpeg.writeFile(inputName, new Uint8Array(await images[i].arrayBuffer()));
        inputNames.push(inputName);
      }
      await ffmpeg.writeFile("voice.mp3", new Uint8Array(await audioFile.arrayBuffer()));
      const args = [];
      inputNames.forEach((name, index) => {
        const duration = index === images.length - 1
          ? audioDuration - sceneDuration * index
          : sceneDuration;
        args.push("-loop", "1", "-framerate", String(framesPerSecond), "-t", duration.toFixed(3), "-i", name);
      });
      args.push("-i", "voice.mp3");
      const filters = images.map((_, i) =>
        `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},zoompan=z='min(zoom+0.00045,1.07)':d=1:s=${width}x${height}:fps=${framesPerSecond},setsar=1,format=yuv420p[v${i}]`
      );
      filters.push(`${images.map((_, i) => `[v${i}]`).join("")}concat=n=${images.length}:v=1:a=0[vout]`);
      args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-map", `${images.length}:a:0`, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "27", "-pix_fmt", "yuv420p", "-r", String(framesPerSecond), "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", "video-output.mp4");
      setStatus("Đang ghép hình ảnh và âm thanh. Không đóng trang trong lúc xử lý...");
      const exitCode = await ffmpeg.exec(args);
      if (exitCode !== 0) throw new Error(`FFmpeg kết thúc với mã ${exitCode}. Anh thử giảm số lượng hoặc dung lượng ảnh.`);
      const data = await ffmpeg.readFile("video-output.mp4");
      outputBlob = new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)], { type: "video/mp4" });
      if (!outputBlob.size) throw new Error("Video xuất ra bị rỗng.");
      outputUrl = URL.createObjectURL(outputBlob);
      videoPreview.src = outputUrl;
      videoPreview.hidden = false;
      saveButton.disabled = false;
      setStatus(`Đã tạo video MP4 thành công · ${formatSize(outputBlob.size)}. Anh xem thử trước khi lưu Google Drive.`, "success");
    } catch (error) {
      outputBlob = null;
      saveButton.disabled = true;
console.error("AI VIDEO ERROR:", error);
setStatus(
  `${error.name || "Error"}: ${error.message || String(error)}`,
  "error"
);
    } finally { setBusy(false); }
  };

  const saveVideo = async () => {
    const projectId = getProjectId(root);
    if (!projectId || !outputBlob) return;
    if (projectId !== outputProjectId) return setStatus("Dự án đã thay đổi. Hãy tạo lại video cho dự án đang chọn trước khi lưu.", "error");
    if (outputBlob.size > 80 * 1024 * 1024) return setStatus("Video vượt giới hạn upload 80 MB của kho học liệu.", "error");
    setBusy(true);
    setStatus("Đang lưu video vào Google Drive/video...");
    try {
      const form = new FormData();
      form.append("projectId", projectId);
      form.append("category", "video");
      form.append("file", outputBlob, safeFileName(nameInput.value));
      const result = await api("/google-drive/projects/files/upload", { method: "POST", body: form });
      setStatus(result.message || "Đã lưu video vào Google Drive/video.", "success");
      await loadSavedVideos();
    } catch (error) { setStatus(error.message || "Không thể lưu video.", "error"); }
    finally { setBusy(false); }
  };

  const onProjectChanged = () => {
    saveButton.disabled = busy || !outputBlob || !getProjectId(root) || getProjectId(root) !== outputProjectId;
    if (outputBlob && getProjectId(root) !== outputProjectId) setStatus("Đã đổi dự án. Video hiện tại chỉ được lưu vào dự án đã chọn khi tạo video.");
    loadSavedVideos();
  };
  imageInput.addEventListener("change", onImagesChange);
  imageList.addEventListener("click", onImageListClick);
  audioInput.addEventListener("change", onAudioChange);
  createButton.addEventListener("click", createVideo);
  saveButton.addEventListener("click", saveVideo);
  libraryRefresh.addEventListener("click", loadSavedVideos);
  libraryList.addEventListener("click", onLibraryClick);
  projectSelect?.addEventListener("change", onProjectChanged);
  document.addEventListener("teacher-ai-projects-changed", onProjectChanged);
  loadSavedVideos();

  return () => {
    destroyed = true;
    images.forEach(file => file.__previewUrl && URL.revokeObjectURL(file.__previewUrl));
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    if (libraryPreviewUrl) URL.revokeObjectURL(libraryPreviewUrl);
    if (ffmpeg) { try { ffmpeg.terminate(); } catch {} }
    imageInput.removeEventListener("change", onImagesChange);
    imageList.removeEventListener("click", onImageListClick);
    audioInput.removeEventListener("change", onAudioChange);
    createButton.removeEventListener("click", createVideo);
    saveButton.removeEventListener("click", saveVideo);
    libraryRefresh.removeEventListener("click", loadSavedVideos);
    libraryList.removeEventListener("click", onLibraryClick);
    projectSelect?.removeEventListener("change", onProjectChanged);
    document.removeEventListener("teacher-ai-projects-changed", onProjectChanged);
  };
}
