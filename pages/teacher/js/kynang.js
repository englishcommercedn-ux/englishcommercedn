import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { uploadGoogleDriveFile, deleteGoogleDriveFile} from "../../../scripts/googleDriveService.js";
import { ref, get, push } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const SKILLS = { reading: "Reading", writing: "Writing", listening: "Listening", speaking: "Speaking" };
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeHTML = html => {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  doc.querySelectorAll("script,style,object,embed,form,iframe,meta,link").forEach(n => n.remove());
  doc.body.querySelectorAll("*").forEach(el => {
    [...el.attributes].forEach(attr => {
      const name = attr.name.toLowerCase(), value = attr.value.trim();
      if (name.startsWith("on") || ((name === "href" || name === "src") && /^\s*javascript:/i.test(value))) el.removeAttribute(attr.name);
    });
  });
  return doc.body.innerHTML;
};

export async function initKynang(root) {
  if (!root) return () => {};
  let destroyed = false, editingId = null, cache = {};
  const cleanups = [];
  const $ = id => root.querySelector(`#${id}`);
  const listen = (el, event, fn) => { if (!el) return; el.addEventListener(event, fn); cleanups.push(() => el.removeEventListener(event, fn)); };
  const msg = (text, error = false) => { const el = $("ksMessage"); el.textContent = text; el.className = `ks-message ${error ? "error" : "success"}`; };
  const read = async path => { const s = await get(ref(db, path)); return s.exists() ? s.val() : null; };
  const user = auth.currentUser || await new Promise(resolve => {
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js").then(({onAuthStateChanged}) => {
      const off = onAuthStateChanged(auth, u => { off(); resolve(u); }, () => resolve(null));
    }).catch(() => resolve(null));
  });
  if (!user || destroyed) { if (!destroyed) await requireRole("teacher", "logingv.html"); return () => {}; }
  const allowed = await requireRole("teacher", "logingv.html");
  if (allowed === false || destroyed) return () => {};
  const uid = user.uid;
  const base = `teacher/${uid}/fourskill`;
  const keyBase = `teacher/${uid}/fourskillKeys`;
  const publicBase = `teacher/${uid}/fourskillPublic`;
  const submissionBase = `teacher/${uid}/fourskillSubmissions`;
  const WORKER_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
  const DRIVE_ROLE = "Teacher";
  const DRIVE_CATEGORY = "Exercise";
  

  // Theo dõi file mới upload nhưng chưa lưu vào bài tập
  const pendingDriveFiles = new Map();

async function workerPost(endpoint, payload) {
    const currentUser = auth.currentUser;

    if (!currentUser || currentUser.uid !== uid) {
        throw new Error("Phiên đăng nhập giáo viên không hợp lệ.");
    }

    const token = await currentUser.getIdToken();

    const response = await fetch(`${WORKER_API}/${endpoint}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
    });

    let result;

    try {
        result = await response.json();
    } catch {
        throw new Error("Worker trả về dữ liệu không hợp lệ.");
    }

    if (!response.ok || !result?.success) {
        throw new Error(
            result?.message || `Yêu cầu thất bại (${response.status}).`
        );
    }

    return result;
}


  async function fillSelect(path, select, label) {
    const data = await read(path);
    select.innerHTML = `<option value="">-- Chọn ${label} --</option>`;
    Object.entries(data || {}).forEach(([id, item]) => {
      const opt = document.createElement("option"); opt.value = id; opt.textContent = item?.name || item?.ten || id; select.appendChild(opt);
    });
  }

  const linkTypes = ["mp3", "mp4", "youtube"];
  let savedContentRange = null;
  const linkRoots = { mp3: $("ksMp3"), mp4: $("ksMp4"), youtube: $("ksYoutube") };

function mediaEntryUrl(entry) {
    if (typeof entry === "string") {
        return entry.trim();
    }

    if (!entry || typeof entry !== "object") {
        return "";
    }

    return entry.url ||
        entry.webViewLink ||
        (
            entry.fileId
                ? `https://drive.google.com/file/d/${encodeURIComponent(entry.fileId)}/view`
                : ""
        );
}


function addLink(type, value = "") {

    const file = value && typeof value === "object"
        ? { ...value }
        : null;

    const group = document.createElement("div");
    group.className = "ks-link-group";

    const row = document.createElement("div");
    row.className = "ks-link-row";
    row.dataset.mediaType = type;

    // Giữ metadata file Drive trên chính dòng media
    row.__driveFile = file;

    const input = document.createElement("input");
    input.type = "url";
    input.placeholder = type === "youtube"
        ? "Dán đường dẫn YouTube"
        : "Đường dẫn media";

    input.value = mediaEntryUrl(value);

    if (file?.fileId) {
        input.readOnly = true;
    }

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.hidden = true;

    fileInput.accept = type === "mp3"
        ? ".mp3,.m4a,.wav,.ogg,.aac,audio/*"
        : type === "mp4"
            ? ".mp4,.mov,.webm,video/*"
            : "";

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.textContent = file?.fileId
        ? "Đã tải lên"
        : "↑ Tải file";

    uploadBtn.disabled =
        type === "youtube" || Boolean(file?.fileId);

    const previewBtn = document.createElement("button");
    previewBtn.type = "button";
    previewBtn.className = "ks-link-preview-btn";
    previewBtn.textContent = "▶ Xem";

    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "×";
    del.title = "Gỡ media";

    const previewBox = document.createElement("div");
    previewBox.className = "ks-link-preview-box";
    previewBox.hidden = true;


    // Upload MP3 / MP4
    uploadBtn.addEventListener("click", () => {
        fileInput.click();
    });


    fileInput.addEventListener("change", async () => {

        const selected = fileInput.files?.[0];

        if (!selected) return;

        const valid = type === "mp3"
            ? (
                /^audio\//i.test(selected.type) ||
                /\.(mp3|m4a|wav|ogg|aac)$/i.test(selected.name)
            )
            : (
                /^video\//i.test(selected.type) ||
                /\.(mp4|mov|webm)$/i.test(selected.name)
            );

        if (!valid) {
            msg(`File không đúng định dạng ${type.toUpperCase()}.`, true);
            fileInput.value = "";
            return;
        }

        uploadBtn.disabled = true;

        try {

            const uploaded = await uploadGoogleDriveFile(
                selected,
                {
                    role: DRIVE_ROLE,
                    category: DRIVE_CATEGORY
                }
            );

            if (!uploaded?.id) {
                throw new Error("Google Drive không trả về mã file.");
            }

            const entry = {
                fileId: uploaded.id,
                name: uploaded.name || selected.name,
                mimeType: uploaded.mimeType || selected.type || "",
                size: Number(uploaded.size || selected.size),
                category: DRIVE_CATEGORY,
                url: uploaded.webViewLink ||
                    `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`
            };

            pendingDriveFiles.set(entry.fileId, entry);

            row.__driveFile = entry;

            input.value = entry.url;
            input.readOnly = true;

            uploadBtn.textContent = "Đã tải lên";

            msg(`Đã tải ${entry.name} lên Google Drive.`);

        } catch (error) {

            console.error("Lỗi upload media kỹ năng:", error);

            msg(
                error.message || "Không thể tải file lên Google Drive.",
                true
            );

            uploadBtn.disabled = false;

        } finally {
            fileInput.value = "";
        }
    });


    // Preview media
    previewBtn.addEventListener("click", () => {

        const rawUrl =
            mediaEntryUrl(row.__driveFile) ||
            input.value.trim();

        if (!rawUrl) {
            msg("Vui lòng tải file hoặc nhập đường dẫn trước khi Preview.", true);
            return;
        }

        if (!previewBox.hidden) {
            previewBox.hidden = true;
            previewBox.replaceChildren();
            previewBtn.textContent = "▶ Xem";
            return;
        }

        previewBox.replaceChildren(
            buildMediaPreview(type, rawUrl)
        );

        previewBox.hidden = false;
        previewBtn.textContent = "✕ Đóng";
    });


    // Gỡ một dòng media
    del.addEventListener("click", async () => {

        const driveFile = row.__driveFile;

        // File mới upload nhưng chưa lưu bài:
        // xóa file Drive trước khi gỡ dòng.
        if (
            driveFile?.fileId &&
            pendingDriveFiles.has(driveFile.fileId)
        ) {

            try {

                await deleteGoogleDriveFile({
                    role: DRIVE_ROLE,
                    category: DRIVE_CATEGORY,
                    fileId: driveFile.fileId
                });

                pendingDriveFiles.delete(driveFile.fileId);

            } catch (error) {

                msg(
                    `Không thể xóa file trên Google Drive: ${error.message}`,
                    true
                );

                return;
            }
        }

        // File đã thuộc bài tập được lưu:
        // chỉ gỡ khỏi biểu mẫu, Worker sẽ xử lý khi lưu bài.
        group.remove();
    });


    // URL cũ vẫn được hỗ trợ
    input.addEventListener("input", () => {

        previewBox.hidden = true;
        previewBox.replaceChildren();

        previewBtn.textContent = "▶ Xem";
    });


    row.append(
        input,
        uploadBtn,
        previewBtn,
        del,
        fileInput
    );

    group.append(row, previewBox);

    linkRoots[type].appendChild(group);
}


function getLinks() {

    const out = {};

    linkTypes.forEach(type => {

        out[type] = [
            ...linkRoots[type].querySelectorAll(".ks-link-row")
        ]
            .map(row => {

                const file = row.__driveFile;

                const url =
                    row.querySelector('input[type="url"]')
                        ?.value.trim() || "";

                // File Drive mới hoặc cũ đã có metadata
                if (file?.fileId) {
                    return {
                        ...file,
                        url
                    };
                }

                // URL cũ
                return url;

            })
            .filter(item =>
                typeof item === "string"
                    ? Boolean(item)
                    : Boolean(item.url || item.fileId)
            );
    });

    return out;
}

// Thu thập mã Google Drive được tham chiếu trong HTML nội dung.
function getContentDriveFileIds(html) {
    const doc = new DOMParser().parseFromString(
        String(html || ""),
        "text/html"
    );

    const ids = new Set();

    doc.querySelectorAll("[data-drive-file-id]").forEach(element => {
        const fileId = element.getAttribute("data-drive-file-id") || "";
        const category = element.getAttribute("data-drive-category") || "";

        if (
            category === "Exercise" &&
            /^[A-Za-z0-9_-]+$/.test(fileId)
        ) {
            ids.add(fileId);
        }
    });

    return [...ids];
}


// Thu thập mã Google Drive từ media MP3/MP4.
function getMediaDriveFileIds(materials) {
    const ids = new Set();

    ["mp3", "mp4"].forEach(type => {
        (Array.isArray(materials?.[type]) ? materials[type] : [])
            .forEach(item => {
                if (
                    item &&
                    typeof item === "object" &&
                    item.fileId &&
                    item.category === "Exercise" &&
                    /^[A-Za-z0-9_-]+$/.test(item.fileId)
                ) {
                    ids.add(item.fileId);
                }
            });
    });

    return [...ids];
}

// ============================================
// MEDIA PREVIEW - MP3 / MP4 / YOUTUBE
// Dùng chung cho form và Preview toàn bộ bài tập
// ============================================

function getYouTubeEmbedUrl(rawUrl) {
    try {
        const url = new URL(rawUrl);
        const host = url.hostname.replace(/^www\./, "");
        let videoId = "";

        if (host === "youtu.be") {
            videoId = url.pathname.split("/").filter(Boolean)[0] || "";
        } else if (
            host === "youtube.com" ||
            host === "m.youtube.com" ||
            host === "music.youtube.com"
        ) {
            if (url.pathname === "/watch") {
                videoId = url.searchParams.get("v") || "";
            } else {
                const parts = url.pathname.split("/").filter(Boolean);
                if (["embed", "shorts", "live"].includes(parts[0])) {
                    videoId = parts[1] || "";
                }
            }
        }

        if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

        return `https://www.youtube-nocookie.com/embed/${videoId}`;
    } catch {
        return null;
    }
}

function buildMediaPreview(type, rawUrl) {
    rawUrl = mediaEntryUrl(rawUrl);
    const wrapper = document.createElement("div");
    wrapper.className = "ks-media-preview";

    let url;

    try {
        url = new URL(String(rawUrl).trim());

        if (!["http:", "https:"].includes(url.protocol)) {
            throw new Error("URL không hợp lệ");
        }
    } catch {
        wrapper.textContent = "Đường dẫn không hợp lệ.";
        return wrapper;
    }

    let player = null;

    // YOUTUBE
    if (type === "youtube") {
        const embedUrl = getYouTubeEmbedUrl(url.href);

        if (embedUrl) {
            player = document.createElement("iframe");
            player.src = embedUrl;
            player.title = "YouTube Preview";
            player.allow =
                "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
            player.allowFullscreen = true;
            player.referrerPolicy = "strict-origin-when-cross-origin";
        }
    }

    // XÁC ĐỊNH FILE MEDIA TRỰC TIẾP
    const pathname = url.pathname.toLowerCase();

    const isDrive =
        url.hostname === "drive.google.com" ||
        url.hostname === "docs.google.com";

    const isCloudinary =
        url.hostname === "res.cloudinary.com" &&
        pathname.includes("/video/upload/");

    const isDirectMp3 =
        type === "mp3" &&
        (pathname.endsWith(".mp3") || isCloudinary);

    const isDirectMp4 =
        type === "mp4" &&
        (pathname.endsWith(".mp4") || isCloudinary);

    // MP3
    if (!player && type === "mp3" && isDirectMp3) {
        player = document.createElement("audio");
        player.src = url.href;
        player.controls = true;
        player.preload = "metadata";
    }

    // MP4
    if (!player && type === "mp4" && isDirectMp4) {
        player = document.createElement("video");
        player.src = url.href;
        player.controls = true;
        player.preload = "metadata";
        player.playsInline = true;
    }

    // GOOGLE DRIVE PREVIEW
    if (!player && isDrive) {
        const fileId =
            url.pathname.match(/\/file\/d\/([^/]+)/)?.[1] ||
            url.searchParams.get("id");

        if (fileId && /^[a-zA-Z0-9_-]+$/.test(fileId)) {
            player = document.createElement("iframe");
            player.src =
                `https://drive.google.com/file/d/${fileId}/preview`;
            player.title = "Google Drive Preview";
            player.allow = "autoplay";
            player.allowFullscreen = true;
        }
    }

    // FALLBACK: LINK KHÔNG HỖ TRỢ PHÁT TRỰC TIẾP
    if (!player) {
        const link = document.createElement("a");
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Mở tài liệu trong tab mới ↗";
        wrapper.appendChild(link);

        const note = document.createElement("p");
        note.textContent =
            "Đường dẫn này không hỗ trợ phát trực tiếp trong Preview.";
        wrapper.appendChild(note);

        return wrapper;
    }

    wrapper.appendChild(player);
    return wrapper;
}

// RENDER TOÀN BỘ DANH SÁCH MEDIA
function renderMediaPreviewHTML(type, links, title) {
    const items = Array.isArray(links) ? links : [];

    return `
        <div class="ks-preview-media-group">
            <h4>${esc(title)}</h4>

            ${
                items.length
                    ? items.map((url, index) => `
                        <div class="ks-preview-media-item">
                            <b>${esc(title)} ${index + 1}</b>
                            ${buildMediaPreview(type, url).outerHTML}
                        </div>
                    `).join("")
                    : `<p>Không có tài liệu.</p>`
            }
        </div>
    `;
}

  function setLinks(media = {}) { linkTypes.forEach(type => { linkRoots[type].innerHTML = ""; (Array.isArray(media[type]) ? media[type] : []).forEach(v => addLink(type, v)); if (!linkRoots[type].children.length) addLink(type); }); }
  root.querySelectorAll("[data-add-link]").forEach(btn => listen(btn, "click", () => addLink(btn.dataset.addLink)));

// =====================================================
// CHÈN ẢNH / PDF / DOCX VÀO NỘI DUNG BÀI LUYỆN TẬP
// File được lưu trên Google Drive, Firebase chỉ lưu tham chiếu.
// =====================================================

function rememberContentSelection() {
    const selection = window.getSelection();

    if (!selection || !selection.rangeCount) return;

    const range = selection.getRangeAt(0);

    if ($("ksContent").contains(range.commonAncestorContainer)) {
        savedContentRange = range.cloneRange();
    }
}


function insertContentHTMLAtCursor(html) {
    const editor = $("ksContent");

    editor.focus();

    const selection = window.getSelection();

    if (savedContentRange) {
        selection.removeAllRanges();
        selection.addRange(savedContentRange);
    }

    if (!selection || !selection.rangeCount) {
        editor.insertAdjacentHTML("beforeend", html);
        return;
    }

    const range = selection.getRangeAt(0);

    if (!editor.contains(range.commonAncestorContainer)) {
        editor.insertAdjacentHTML("beforeend", html);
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

        savedContentRange = range.cloneRange();
    }
}


function getContentDriveFileType(file) {
    const name = String(file.name || "").toLowerCase();
    const mime = String(file.type || "").toLowerCase();

    if (
        /\.(jpg|jpeg|png|webp|gif)$/i.test(name) ||
        mime.startsWith("image/")
    ) {
        return "image";
    }

    if (
        name.endsWith(".pdf") ||
        mime === "application/pdf"
    ) {
        return "pdf";
    }

    if (
        name.endsWith(".docx") ||
        mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ) {
        return "docx";
    }

    return "";
}



function buildContentDriveBlock(file, type, convertedHTML = "") {
    if (!file?.id) {
        throw new Error("Google Drive không trả về mã file.");
    }

    const fileId = String(file.id);
    const fileName = file.name || "Tài liệu";
    const safeId = esc(fileId);
    const safeName = esc(fileName);

    const driveRef =
        `gdrive://Teacher/Exercise/${encodeURIComponent(fileId)}`;

    let resourceHTML = "";

    if (type === "image") {
        resourceHTML = `
            <p>
                <img
                    src="${esc(driveRef)}"
                    alt="${safeName}"
                    title="${safeName}"
                    style="max-width:100%;height:auto">
            </p>`;
    } else if (type === "pdf") {
        resourceHTML = `
            <div class="ks-pdf-viewer" data-pdf-viewer="pending">
                <p>Đang tải tài liệu PDF...</p>
            </div>`;
    } else if (type === "docx") {
        resourceHTML = `
            <div class="ks-docx-content">
                ${convertedHTML}
            </div>`;
    }

    return `
        <div class="ks-drive-resource"
             contenteditable="false"
             data-drive-file-id="${safeId}"
             data-drive-category="Exercise"
             data-drive-name="${safeName}"
             data-resource-type="${type}">

            ${resourceHTML}

            <div data-editor-only="true"
                 contenteditable="false"
                 class="ks-resource-editor-control">
                <button
                    type="button"
                    data-remove-drive-resource="true"
                    title="Gỡ tài liệu này">
                    × Xóa tài liệu
                </button>
            </div>
        </div>
        <p><br></p>`;
}


// =====================================================
// QUẢN LÝ FILE DRIVE PHÁT SINH
// =====================================================

function registerPendingDriveFile(file, fallbackName = "Tài liệu") {
    if (!file?.id) {
        throw new Error("Google Drive không trả về mã file.");
    }

    pendingDriveFiles.set(file.id, {
        fileId: file.id,
        name: file.name || fallbackName,
        mimeType: file.mimeType || "",
        size: Number(file.size || 0),
        category: "Exercise"
    });

    return file;
}


// =====================================================
// UPLOAD ẢNH NHÚNG TRONG DOCX LÊN GOOGLE DRIVE
// =====================================================

async function uploadDocxImage(image) {
    const base64 = await image.read("base64");
    const binary = atob(base64);

    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }

    const mime = String(
        image.contentType || "image/png"
    ).toLowerCase();

    const extension = ({
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/gif": "gif",
        "image/webp": "webp"
    })[mime] || "png";

    const imageFile = new File(
        [bytes],
        `word-image-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`,
        { type: mime }
    );

    const uploaded = await uploadGoogleDriveFile(imageFile, {
        role: DRIVE_ROLE,
        category: DRIVE_CATEGORY
    });

    registerPendingDriveFile(uploaded, imageFile.name);

    return {
        src: `gdrive://Teacher/Exercise/${encodeURIComponent(uploaded.id)}`,
        altText: "Hình ảnh trong tài liệu Word"
    };
}


// =====================================================
// CHUYỂN DOCX THÀNH HTML
// =====================================================

async function convertDocxToHTML(file) {
    if (!file || !/\.docx$/i.test(file.name)) {
        throw new Error("Chỉ hỗ trợ file Word .docx.");
    }

    const mammoth = await loadMammothBrowser();
    const arrayBuffer = await file.arrayBuffer();

    const result = await mammoth.convertToHtml({
        arrayBuffer,
        convertImage: mammoth.images.imgElement(uploadDocxImage)
    });

    if (!result.value || !result.value.trim()) {
        throw new Error("Không đọc được nội dung file Word.");
    }

    const doc = new DOMParser().parseFromString(
        result.value,
        "text/html"
    );

    doc.querySelectorAll('img[src^="gdrive://"]').forEach(img => {
        const match = img.src.match(
            /^gdrive:\/\/Teacher\/Exercise\/([^/?#]+)/i
        );

        if (match) {
            img.dataset.driveFileId = decodeURIComponent(match[1]);
            img.dataset.driveCategory = "Exercise";
            img.dataset.docxImage = "true";
        }

        img.style.maxWidth = "100%";
        img.style.height = "auto";
    });

    return safeHTML(doc.body.innerHTML);
}


function hydrateDriveContent(container) {
    if (!container) return;

    container.querySelectorAll(
        '.ks-drive-resource[data-resource-type="pdf"]'
    ).forEach(block => {
        const viewer = block.querySelector("[data-pdf-viewer]");
        const fileId = block.dataset.driveFileId;

        if (!viewer || !fileId) return;
        if (viewer.querySelector("iframe")) return;

        const frame = document.createElement("iframe");

        frame.src =
            `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;

        frame.title = block.dataset.driveName || "PDF";
        frame.width = "100%";
        frame.height = "650";
        frame.allow = "autoplay";
        frame.allowFullscreen = true;
        frame.style.border = "0";
        frame.style.maxWidth = "100%";

        viewer.replaceChildren(frame);
    });
}


async function insertContentDriveFile(file) {
    if (!file) return;

    const type = getContentDriveFileType(file);

    if (!type) {
        throw new Error(
            "Chỉ hỗ trợ JPG, JPEG, PNG, WEBP, GIF, PDF và DOCX."
        );
    }

    const maxSize = type === "image"
        ? 15 * 1024 * 1024
        : 20 * 1024 * 1024;

    if (file.size <= 0 || file.size > maxSize) {
        throw new Error(
            `File không hợp lệ hoặc vượt giới hạn ${Math.round(maxSize / 1024 / 1024)} MB.`
        );
    }

    // Ghi nhận các file đã tồn tại trước thao tác này.
    const pendingBeforeInsert = new Set(pendingDriveFiles.keys());

    let uploaded = null;

    try {
        
let convertedHTML = "";

// Upload file gốc lên Google Drive trước.
msg(`Đang tải ${file.name} lên Google Drive...`);

uploaded = await uploadGoogleDriveFile(file, {
    role: DRIVE_ROLE,
    category: DRIVE_CATEGORY
});

registerPendingDriveFile(uploaded, file.name);

// DOCX: dùng file đã chọn để chuyển nội dung sang HTML.
if (type === "docx") {
    msg("Đang chuyển nội dung Word thành HTML...");

    convertedHTML = await convertDocxToHTML(file);

    if (!convertedHTML.trim()) {
        throw new Error("Không đọc được nội dung file Word.");
    }
}


        // Tạo HTML tương ứng với loại file.
        const html = buildContentDriveBlock(
            uploaded,
            type,
            convertedHTML
        );

        // Chèn đúng vị trí con trỏ đã ghi nhớ.
        insertContentHTMLAtCursor(html);

        // Hiển thị PDF ngay sau khi chèn.
        if (type === "pdf") {
            await hydrateDriveContent($("ksContent"), "Teacher");
        }

        msg(`Đã chèn ${file.name} vào nội dung.`);

    } catch (error) {

        // Chỉ xóa các file phát sinh trong lần chèn hiện tại.
        // Không xóa các file đã tồn tại từ trước.
        const newEntries = [...pendingDriveFiles.values()].filter(
            entry => !pendingBeforeInsert.has(entry.fileId)
        );

        for (const entry of newEntries) {
            try {
                await deleteGoogleDriveFile({
                    role: DRIVE_ROLE,
                    category: DRIVE_CATEGORY,
                    fileId: entry.fileId
                });

                pendingDriveFiles.delete(entry.fileId);

            } catch (cleanupError) {
                console.error(
                    "Không thể dọn file Drive phát sinh:",
                    entry.fileId,
                    cleanupError
                );
            }
        }

        throw error;
    }
}



// Lưu vị trí con trỏ trước khi mở hộp chọn file.
listen($("ksInsertContentFile"), "mousedown", rememberContentSelection);

listen($("ksInsertContentFile"), "click", () => {
    rememberContentSelection();

    $("ksContentFileInput").value = "";
    $("ksContentFileInput").click();
});

listen($("ksContentFileInput"), "change", async () => {
    const file = $("ksContentFileInput").files?.[0];

    if (!file) return;

    try {
        await insertContentDriveFile(file);
    } catch (error) {
        console.error("Lỗi chèn file vào nội dung:", error);
        msg(error.message || "Không thể chèn tài liệu.", true);
    } finally {
        $("ksContentFileInput").value = "";
    }
});


// Ghi nhớ vị trí soạn thảo để chèn file đúng vị trí.
listen($("ksContent"), "keyup", rememberContentSelection);
listen($("ksContent"), "mouseup", rememberContentSelection);
listen($("ksContent"), "focus", rememberContentSelection);


// Nút X chỉ gỡ đúng tài liệu được chọn.
listen($("ksContent"), "click", async event => {
    const button = event.target.closest("[data-remove-drive-resource]");

    if (!button) return;

    const block = button.closest("[data-drive-file-id]");

    if (!block || !$("ksContent").contains(block)) return;

    const fileId = block.dataset.driveFileId;
    const fileName = block.dataset.driveName || "tài liệu";

    if (!confirm(`Gỡ "${fileName}" khỏi nội dung bài tập?`)) {
        return;
    }

    button.disabled = true;

    // Chỉ xóa Drive ngay nếu file mới upload trong phiên này,
    // chưa được lưu vào một bài tập đã tồn tại.
    if (pendingDriveFiles.has(fileId)) {
        try {
            await deleteGoogleDriveFile({
                role: "Teacher",
                category: "Exercise",
                fileId
            });

            pendingDriveFiles.delete(fileId);

        } catch (error) {
            button.disabled = false;

            console.error("Lỗi xóa file Drive chưa lưu:", error);

            msg(
                `Không thể xóa file trên Google Drive: ${error.message}`,
                true
            );

            return;
        }
    }

    // File đã lưu: chỉ gỡ khỏi nội dung đang chỉnh sửa.
    // Worker sẽ xử lý xóa file khi lưu bản cập nhật.
    block.remove();

    msg("Đã gỡ tài liệu khỏi nội dung. Nhấn Lưu để xác nhận thay đổi.");
});

  // ============================================
  
  let mammothLoadPromise = null;
  
  // Tải Mammoth dạng browser UMD
  async function loadMammothBrowser() {
    if (window.mammoth?.extractRawText) {
      return window.mammoth;
    }

    if (!mammothLoadPromise) {
      mammothLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");

        script.src =
          "https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js";

        script.async = true;

        script.onload = () => {
          if (window.mammoth?.extractRawText) {
            resolve(window.mammoth);
          } else {
            reject(new Error(
              "Thư viện đọc Word đã tải nhưng không khởi tạo được."
            ));
          }
        };

        script.onerror = () => {
          reject(new Error(
            "Không tải được thư viện đọc Word. Anh kiểm tra kết nối mạng/CDN rồi thử lại."
          ));
        };

        document.head.appendChild(script);
      }).catch(error => {
        mammothLoadPromise = null;
        throw error;
      });
    }

    return mammothLoadPromise;
  }

  function collect() {
    const subjectId = $("ksSubject").value;
    const classId = $("ksClass").value;
    const title = $("ksTitle").value.trim();

    const startAt = $("ksStart").value;
    const dueAt = $("ksDue").value;

    const rawContent = $("ksContent").innerHTML.trim();

    if (
        !subjectId ||
        !classId ||
        !title ||
        !startAt ||
        !dueAt ||
        !rawContent
    ) {
        msg(
            "Vui lòng nhập đủ môn học, lớp, tên bài, ngày giao, hạn nộp và nội dung.",
            true
        );
        return null;
    }

    const startMs = new Date(startAt).getTime();
    const dueMs = new Date(dueAt).getTime();

    if (
        !Number.isFinite(startMs) ||
        !Number.isFinite(dueMs) ||
        dueMs < startMs
    ) {
        msg("Hạn nộp phải bằng hoặc sau ngày giao bài.", true);
        return null;
    }

    let status = $("ksStatus").value || "draft";

    if (status === "published" && dueMs <= Date.now()) {
        status = "closed";
    }

    const now = Date.now();

    const materials = getLinks();

    // Lọc HTML trước khi gửi lên Worker.
    const contentHTML = safeHTML(rawContent);

    // Thu thập ID file để kiểm tra tính đầy đủ của dữ liệu.
    const contentFileIds = getContentDriveFileIds(contentHTML);
    const mediaFileIds = getMediaDriveFileIds(materials);

    const referencedIds = new Set([
        ...contentFileIds,
        ...mediaFileIds
    ]);

    // File mới upload nhưng không còn được tham chiếu:
    // không đưa vào dữ liệu lưu.
    const pendingIds = [...pendingDriveFiles.keys()];

    const unusedPendingIds = pendingIds.filter(
        id => !referencedIds.has(id)
    );

    if (unusedPendingIds.length) {
        msg(
            "Có file vừa upload nhưng không còn được gắn vào bài. Vui lòng kiểm tra lại trước khi lưu.",
            true
        );
        return null;
    }

    return {
        info: {
            subjectId,
            classId,
            title,
            skill: $("ksSkill").value,
            startAt,
            dueAt,
            startAtMs: startMs,
            dueAtMs: dueMs,
            status,
            teacherUid: uid,
            createdAt: editingId
                ? cache[editingId]?.info?.createdAt || now
                : now,
            updatedAt: now,
            schemaVersion: 1
        },

        materials,

        content: {
            html: contentHTML
        }
    };
}

async function cleanupPendingDriveFiles() {
    const entries = [...pendingDriveFiles.values()];
    const failed = [];

    for (const entry of entries) {
        try {
            await deleteGoogleDriveFile({
                role: "Teacher",
                category: "Exercise",
                fileId: entry.fileId
            });

            pendingDriveFiles.delete(entry.fileId);

        } catch (error) {
            console.error(
                "Không xóa được file Drive chưa lưu:",
                entry.fileId,
                error
            );

            failed.push({
                fileId: entry.fileId,
                name: entry.name || entry.fileId,
                error
            });
        }
    }

    if (failed.length) {
        throw new Error(
            `Không xóa được ${failed.length} file chưa lưu trên Google Drive. Biểu mẫu được giữ nguyên để anh xử lý tiếp.`
        );
    }
}

async function clearForm(options = {}) {
    const cleanupPending = options.cleanupPending !== false;

    // Nếu hủy biểu mẫu, xóa các file mới upload chưa được lưu.
    // Nếu xóa thất bại thì giữ nguyên biểu mẫu.
    if (cleanupPending && pendingDriveFiles.size) {
        try {
            await cleanupPendingDriveFiles();
        } catch (error) {
            console.error("Lỗi dọn file chưa lưu:", error);
            msg(error.message, true);
            return false;
        }
    }

    editingId = null;
    savedContentRange = null;

    $("ksId").textContent = "Tự động";
    $("ksSubject").value = "";
    $("ksClass").value = "";
    $("ksTitle").value = "";
    $("ksSkill").value = "reading";
    $("ksStart").value = "";
    $("ksDue").value = "";
    $("ksStatus").value = "draft";

    $("ksContent").innerHTML = "";
    $("ksAnswerKey").value = "";
    $("ksCriteria").value = "";
    $("ksMaxScore").value = "10";

    setLinks({});

    root.querySelectorAll(".ks-field-error").forEach(el => {
        el.classList.remove("ks-field-error");
    });

    $("ksCreate").hidden = false;
    $("ksSave").hidden = true;
    $("ksCancel").hidden = true;
    return true;
}

function resetPage() {
  if (!confirm(
    "Làm mới biểu mẫu? Các bài đã lưu không bị ảnh hưởng."
  )) {
    return;
  }

  clearForm();

  $("ksMessage").textContent = "";
  $("ksMessage").className = "ks-message";

  $("ksSkill").value = "reading";
}

  function parseAnswerKey(raw) {
    const out = {};
    String(raw || "").split(/\r?\n/).forEach(line => { const m = line.trim().match(/^(\d+)\s*[=:：]\s*(.+)$/); if (m) out[m[1]] = m[2].trim(); });
    return out;
  }
  async function save(isEdit) {
    const data = collect();
    if (!data) return;

    const maxScore = Number($("ksMaxScore").value);

    if (!Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 100) {
        msg("Tổng điểm phải lớn hơn 0 và không quá 100.", true);
        return;
    }

    const privateData = {
        answerKey: parseAnswerKey($("ksAnswerKey").value),
        gradingCriteria: $("ksCriteria").value.trim(),
        maxScore
    };

    try {
        let id = editingId;

        if (!isEdit) {
            id = push(ref(db, base)).key;
        }

        if (!id) {
            throw new Error("Không tạo được mã bài luyện tập.");
        }

        const result = await workerPost("teacher-fourskill-save", {
            assignmentId: id,
            isEdit: Boolean(isEdit),
            record: data,
            privateData
        });

        if (result.record) {
            cache[id] = result.record;
        }
	// Chỉ đánh dấu file mới đã được lưu sau khi Worker trả về thành công.
	pendingDriveFiles.clear();
        
	msg(
            isEdit
                ? "Đã cập nhật bài luyện tập."
                : "Đã thêm bài luyện tập."
        );

        await clearForm({ cleanupPending: false });
	await loadList();

    } catch (e) {
        console.error("Lỗi lưu bài luyện 4 kỹ năng:", e);
        msg(e.message || "Không thể lưu bài tập.", true);
    }
}

// TỰ ĐỘNG ĐÓNG BÀI KHI HẾT HẠN
async function syncExpiredAssignments() {
    const now = Date.now();

    for (const [id, item] of Object.entries(cache)) {
        const info = item.info || {};

        if (
            info.status !== "published" ||
            !info.dueAtMs ||
            now < info.dueAtMs
        ) {
            continue;
        }

        const result = await workerPost("teacher-fourskill-status", {
            assignmentId: id,
            status: "closed"
        });

        if (result.record) {
            cache[id] = result.record;
        }
    }
}

  async function loadList() {
    try {
          cache = await read(base) || {};
    await syncExpiredAssignments();
      const rows = Object.entries(cache).sort((a,b) => (b[1]?.info?.updatedAt || 0) - (a[1]?.info?.updatedAt || 0));
      $("ksCount").textContent = `${rows.length} bài tập`;
      $("ksList").innerHTML = "";
      if (!rows.length) { $("ksList").innerHTML = `<tr><td colspan="9">Chưa có bài luyện tập.</td></tr>`; return; }
      const subjects = [...$("ksSubject").options], classes = [...$("ksClass").options];
      rows.forEach(([id, item], i) => {
        const x = item.info || {};
        const subject = subjects.find(o => o.value === x.subjectId)?.textContent || x.subjectId || "";
        const cls = classes.find(o => o.value === x.classId)?.textContent || x.classId || "";
        const tr = document.createElement("tr");
    tr.innerHTML = `
<td>${i + 1}</td>
<td>${esc(cls)}</td>
<td>${esc(x.title)}</td>
<td>${esc(subject)}</td>
<td>${esc(SKILLS[x.skill] || x.skill)}</td>
<td>${esc(x.startAt?.replace("T", " ") || "")}</td>
<td>${esc(x.dueAt?.replace("T", " ") || "")}</td>

<td>
    <span class="ks-status ${esc(x.status)}">
        ${
            x.status === "published" ? "Đã giao" :
            x.status === "closed" ? "Đã đóng" :
            "Nháp"
        }
    </span>
</td>

<td>
    <button type="button" data-edit="${esc(id)}">
        ✏️ Sửa
    </button>

    <button type="button"
        data-toggle-publish="${esc(id)}"
        ${x.status === "closed" ? "disabled" : ""}>
        ${
            x.status === "published"
                ? "↩ Thu hồi"
                : x.status === "closed"
                    ? "Đã đóng"
                    : "📤 Giao bài"
        }
    </button>

    <button type="button" data-submissions="${esc(id)}">
        📥 Bài nộp
    </button>

    <button type="button" data-delete="${esc(id)}" class="ks-delete">
        🗑 Xóa
    </button>
</td>
`;
        $("ksList").appendChild(tr);
      });
    } catch (e) { console.error(e); msg("Không tải được danh sách bài tập.", true); }
  }
  async function edit(id) {
    const item = cache[id]; if (!item) return;
    const info = item.info || {}, priv = await read(`${keyBase}/${id}`) || {};
    editingId = id; $("ksId").textContent = id; $("ksSubject").value = info.subjectId || ""; $("ksClass").value = info.classId || "";
    $("ksTitle").value = info.title || ""; $("ksSkill").value = info.skill || "reading"; $("ksStart").value = info.startAt || ""; $("ksDue").value = info.dueAt || ""; $("ksStatus").value = info.status || "draft";
    $("ksContent").innerHTML = safeHTML(item.content?.html || "");
    savedContentRange = null;

    	// Hiển thị lại PDF từ link Google Drive.
    hydrateDriveContent($("ksContent"));
    setLinks(item.materials || {});
    $("ksAnswerKey").value = Object.entries(priv.answerKey || {}).map(([n,a]) => `${n}=${a}`).join("\n"); $("ksCriteria").value = priv.gradingCriteria || ""; $("ksMaxScore").value = priv.maxScore || 10;
    $("ksCreate").hidden = true; $("ksSave").hidden = false; $("ksCancel").hidden = false;
    root.querySelector(".ks-header")?.scrollIntoView({behavior:"smooth", block:"start"});
  }

async function removeAssignment(id) {
    const item = cache[id];
    if (!item) return;

    if (!confirm(`Xóa bài tập "${item.info?.title || ""}"?`)) return;

    try {
        await workerPost("teacher-fourskill-delete", {
            assignmentId: id
        });

        delete cache[id];

        msg("Đã xóa bài tập.");
        await loadList();

        if (editingId === id) clearForm();

    } catch (e) {
        console.error("Lỗi xóa bài luyện tập:", e);
        msg(e.message || "Không thể xóa bài tập.", true);
    }
}

// GIAO BÀI TẬP CHO SINH VIÊN
async function publishAssignment(id) {

    const item = cache[id];

    if (!item) {
        msg("Không tìm thấy bài tập.", true);
        return;
    }

    if (item.info?.status === "published") {
        msg("Bài tập này đã được giao rồi.");
        return;
    }

    const title = item.info?.title || "";

    if (!confirm(
        `Xác nhận giao bài "${title}" cho sinh viên?`
    )) return;

    try {
    const result = await workerPost("teacher-fourskill-status", {
        assignmentId: id,
        status: "published"
    });

    if (result.record) cache[id] = result.record;

    msg(
        result.status === "closed"
            ? "Bài đã quá hạn nên được chuyển sang Đã đóng."
            : "Đã giao bài thành công!"
    );

    await loadList();

} catch (error) {
    console.error("Lỗi giao bài:", error);
    msg(error.message || "Không thể giao bài.", true);
}
}

// CHUYỂN ĐỔI NHÁP / ĐÃ GIAO
async function togglePublish(id) {

    const item = cache[id];

    if (!item) {
        msg("Không tìm thấy bài tập.", true);
        return;
    }

    const current = item.info?.status || "draft";

    if (current === "closed") {
        msg("Bài tập đã đóng do hết hạn nộp.");
        return;
    }

    const next = current === "published"
        ? "draft"
        : "published";

    const action = next === "published"
        ? "giao bài"
        : "thu hồi bài";

    if (!confirm(
        `Anh có chắc muốn ${action}: "${item.info.title}"?`
    )) return;

    try {
    const result = await workerPost("teacher-fourskill-status", {
        assignmentId: id,
        status: next
    });

    if (result.record) cache[id] = result.record;

    msg(
        result.status === "closed"
            ? "Bài đã quá hạn nên chuyển sang Đã đóng."
            : result.status === "published"
                ? "Đã giao bài thành công."
                : "Đã thu hồi bài, chuyển về Nháp."
    );

    await loadList();

} catch (error) {
    console.error("Lỗi chuyển trạng thái bài:", error);
    msg(error.message || "Không thể chuyển trạng thái bài.", true);
}
}

  async function showSubmissions(id) {
    try {
      const data = await read(`${submissionBase}/${id}`);
      const entries = Object.entries(data || {});
      const detail = entries.length ? entries.map(([studentUid, s], i) => `${i+1}. ${studentUid} — ${s.submissionStatus || "Đã nộp"} — ${s.submittedAt ? new Date(s.submittedAt).toLocaleString("vi-VN") : "Chưa rõ ngày"}`).join("\n") : "Chưa có sinh viên nộp bài.";
      alert(detail);
    } catch(e) { console.error(e); msg("Không đọc được danh sách bài nộp.", true); }
  }
  listen($("ksCreate"), "click", () => save(false));
  listen($("ksSave"), "click", () => save(true));
  listen($("ksCancel"), "click", clearForm);
  listen($("ksReset"), "click", resetPage);
  listen($("ksList"), "click", e => {

    const b = e.target.closest("button");
    if (!b || b.disabled) return;

    if (b.dataset.edit) {
        edit(b.dataset.edit);
    }

    if (b.dataset.publish) {
        publishAssignment(b.dataset.publish);
    }

    if (b.dataset.togglePublish) {
    togglePublish(b.dataset.togglePublish);
    }

    if (b.dataset.delete) {
        removeAssignment(b.dataset.delete);
    }

    if (b.dataset.submissions) {
        showSubmissions(b.dataset.submissions);
    }

});
  // PREVIEW TOÀN BỘ BÀI LUYỆN TẬP
listen($("ksPreview"), "click", () => {

    const subject = $("ksSubject").selectedOptions[0]?.textContent || "";
    const className = $("ksClass").selectedOptions[0]?.textContent || "";

    const skill = SKILLS[$("ksSkill").value] || $("ksSkill").value;

    const status = {
        draft: "Bản nháp",
        published: "Đã giao",
        closed: "Đã đóng"
    }[$("ksStatus").value] || "";

    const formatDate = value => {
        if (!value) return "Chưa thiết lập";
        return esc(value.replace("T", " "));
    };

    const renderLinks = (type, title) => {

    const links = getLinks()[type] || [];

    return renderMediaPreviewHTML(
        type,
        links,
        title
    );
};

    const answerKey = $("ksAnswerKey").value.trim();
    const criteria = $("ksCriteria").value.trim();
    const maxScore = $("ksMaxScore").value;

    const previewTemplate = document.createElement("template");
previewTemplate.innerHTML = safeHTML($("ksContent").innerHTML);

// Không hiển thị các nút thao tác của giáo viên trong Preview.
previewTemplate.content
    .querySelectorAll("[data-editor-only]")
    .forEach(el => el.remove());

const content = previewTemplate.innerHTML;

    $("ksPreviewBody").innerHTML = `

        <div class="ks-preview-section">

            <h3>1. THÔNG TIN BÀI TẬP</h3>

            <table class="ks-preview-info">
                <tr>
                    <td>ID</td>
                    <td>${esc(editingId || "Chưa lưu")}</td>
                </tr>
                <tr>
                    <td>Môn học</td>
                    <td>${esc(subject)}</td>
                </tr>
                <tr>
                    <td>Lớp</td>
                    <td>${esc(className)}</td>
                </tr>
                <tr>
                    <td>Tên bài tập</td>
                    <td><b>${esc($("ksTitle").value)}</b></td>
                </tr>
                <tr>
                    <td>Kỹ năng</td>
                    <td>${esc(skill)}</td>
                </tr>
                <tr>
                    <td>Ngày giao bài</td>
                    <td>${formatDate($("ksStart").value)}</td>
                </tr>
                <tr>
                    <td>Hạn nộp bài</td>
                    <td>${formatDate($("ksDue").value)}</td>
                </tr>
                <tr>
                    <td>Trạng thái</td>
                    <td><b>${esc(status)}</b></td>
                </tr>
            </table>

        </div>

        <div class="ks-preview-section">

            <h3>2. TÀI LIỆU VÀ ĐA PHƯƠNG TIỆN</h3>

            ${renderLinks("mp3", "🎧 TÀI LIỆU MP3")}
            ${renderLinks("mp4", "🎬 VIDEO MP4")}
            ${renderLinks("youtube", "▶️ YOUTUBE")}

        </div>

        <div class="ks-preview-section">

            <h3>3. NỘI DUNG BÀI TẬP VÀ YÊU CẦU</h3>

            <div class="ks-preview-content">
                ${content || "<p>Chưa có nội dung.</p>"}
            </div>

        </div>

        <div class="ks-preview-section ks-preview-private">

            <h3>4. ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM</h3>

            <p><b>Đáp án Reading/Listening:</b></p>

            <pre>${esc(answerKey || "Chưa thiết lập đáp án.")}</pre>

            <p><b>Tiêu chí chấm Writing/Speaking và hướng dẫn chấm tay:</b></p>

            <pre>${esc(criteria || "Chưa thiết lập tiêu chí chấm.")}</pre>

            <p><b>Tổng điểm tối đa:</b> ${esc(maxScore)}</p>

            <p class="ks-preview-note">
                Nội dung phần này chỉ dành cho giáo viên,
                không hiển thị trong giao diện sinh viên.
            </p>

        </div>

    `;

    	hydrateDriveContent($("ksPreviewBody"));
	$("ksPreviewModal").hidden = false;

});
  root.querySelectorAll("[data-close-preview]").forEach(b => listen(b, "click", () => { $("ksPreviewModal").hidden = true; }));
  listen($("ksPreviewModal"), "click", e => { if (e.target === $("ksPreviewModal")) $("ksPreviewModal").hidden = true; });
  try { await Promise.all([fillSelect("catalog/monhoc", $("ksSubject"), "môn học"), fillSelect("catalog/lop", $("ksClass"), "lớp")]); setLinks({}); await loadList(); }
  catch(e) { console.error("Khởi tạo bài luyện 4 kỹ năng", e); msg("Không tải được danh mục hoặc dữ liệu. Kiểm tra quyền Firebase.", true); }
  // Adapter dành riêng cho AI điền form: chỉ thao tác trên biểu mẫu đang mở,
  // không gọi create/save và không thay đổi trạng thái giao bài.
  const adapters = window.EnglishCommerceTeacherAdapters ||= {};
  const skillAdapter = {
    getState() {
      const options = select => [...select.options]
        .filter(option => option.value)
        .map(option => ({ id: option.value, name: option.textContent.trim() }));
      return {
        subjects: options($("ksSubject")),
        classes: options($("ksClass")),
        skills: Object.entries(SKILLS).map(([id, name]) => ({ id, name })),
        values: {
          skill: $("ksSkill").value, title: $("ksTitle").value,
          startAt: $("ksStart").value, dueAt: $("ksDue").value,
          maxScore: $("ksMaxScore").value
        }
      };
    },
    fillFields(fields = {}) {
      const setSelect = (id, value) => {
        if (value == null || value === "") return;
        const select = $(id);
        const exact = [...select.options].find(o => o.value === String(value));
        const byName = [...select.options].filter(o => o.textContent.trim().toLocaleLowerCase("vi") === String(value).trim().toLocaleLowerCase("vi"));
        if (exact) select.value = exact.value;
        else if (byName.length === 1) select.value = byName[0].value;
        else throw new Error(`Không xác định duy nhất giá trị ${value} trong ${id}.`);
        select.dispatchEvent(new Event("change", { bubbles: true }));
      };
      setSelect("ksSubject", fields.subjectId ?? fields.subject);
      setSelect("ksClass", fields.classId ?? fields.className ?? fields.class);
      if (fields.skill) {
        const skill = String(fields.skill).toLowerCase();
        if (!Object.hasOwn(SKILLS, skill)) throw new Error("Skill phải là Reading, Writing, Listening hoặc Speaking.");
        $("ksSkill").value = skill;
        $("ksSkill").dispatchEvent(new Event("change", { bubbles: true }));
      }
      const values = {
        ksTitle: fields.title,
        ksStart: fields.startAt ?? fields.start,
        ksDue: fields.dueAt ?? fields.due,
        ksAnswerKey: fields.answerKey,
        ksCriteria: fields.gradingCriteria ?? fields.criteria,
        ksMaxScore: fields.maxScore
      };
      for (const [id, value] of Object.entries(values)) {
        if (value == null || value === "") continue;
        $(id).value = String(value);
        $(id).dispatchEvent(new Event("input", { bubbles: true }));
        $(id).dispatchEvent(new Event("change", { bubbles: true }));
      }
      return { message: "Đã điền thông tin được cung cấp; trạng thái bài tập được giữ nguyên." };
    },
    async addMediaFiles(type, files) {
      if (!["mp3", "mp4"].includes(type)) throw new Error("Chỉ hỗ trợ MP3 và MP4.");
      if (!Array.isArray(files) || !files.length) return { message: "Không có file được chọn." };
      const added = [], failed = [];
      for (const file of files) {
        try {
          const valid = type === "mp3" ? /\.(mp3|m4a|wav|ogg|aac)$/i.test(file.name) : /\.(mp4|mov|webm)$/i.test(file.name);
          if (!valid) throw new Error(`Sai định dạng ${type.toUpperCase()}.`);
          const uploaded = await uploadGoogleDriveFile(file, { role: DRIVE_ROLE, category: DRIVE_CATEGORY });
          if (!uploaded?.id) throw new Error("Google Drive không trả về mã file.");
          const entry = {
            fileId: uploaded.id, name: uploaded.name || file.name,
            mimeType: uploaded.mimeType || file.type || "", size: Number(uploaded.size || file.size),
            category: DRIVE_CATEGORY,
            url: uploaded.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`
          };
          pendingDriveFiles.set(entry.fileId, entry);
          addLink(type, entry);
          added.push(entry.name);
        } catch (error) { failed.push(`${file.name}: ${error.message}`); }
      }
      return { message: `${added.length ? `Đã tải lên ${added.length} file ${type.toUpperCase()}: ${added.join(", ")}.` : "Không tải lên được file nào."}${failed.length ? `\nLỗi: ${failed.join("; ")}` : ""}` };
    },
    addYoutubeLinks(links) {
      const values = (Array.isArray(links) ? links : [links]).map(v => String(v || "").trim()).filter(Boolean);
      values.forEach(url => addLink("youtube", url));
      return { message: `Đã thêm ${values.length} link YouTube.` };
    },
    async addDocument(file) {
      if (!file) throw new Error("Chưa chọn tài liệu.");
      rememberContentSelection();
      await insertContentDriveFile(file);
      return { message: `Đã chèn ${file.name} vào nội dung bài luyện kỹ năng.` };
    }
  };
  adapters.kynang = skillAdapter;

  return () => {
    destroyed = true;
    if (adapters.kynang === skillAdapter) delete adapters.kynang;
    cleanups.forEach(fn => fn());
  };
}
