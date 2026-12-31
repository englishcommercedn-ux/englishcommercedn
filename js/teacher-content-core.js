
import { auth, db } from "../scripts/firebaseConfig.js";
import { onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { setMainDefaultView } from "./main.js";
import { getDrivePreviewUrl, isDirectMedia } from "./teacher-content-utils.js";
import { getYouTubeEmbedUrl } from "./teacher-content-utils.js";

let authPromise = null;
let activeContentType = "";

function waitForAuth() {
    if (!authPromise) {
        authPromise = new Promise((resolve) => {
            const unsubscribe = onAuthStateChanged(auth, (user) => {
                unsubscribe();
                resolve(user);
            });
        });
    }

    return authPromise;
}

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function ensureContentView() {
    const main = document.querySelector(".center-stage");
    if (!main) return null;

    let view = document.getElementById("teacher-content-view");

    if (!view) {
        view = document.createElement("div");
        view.id = "teacher-content-view";
        view.className = "teacher-content-view";
        view.hidden = true;
        main.appendChild(view);
    }

    return view;
}

function ensureMediaPanel() {
    const panel = document.querySelector(".teacher-panel");
    if (!panel) return null;

    let mediaPanel = document.getElementById("teacher-media-panel");

    if (!mediaPanel) {
        mediaPanel = document.createElement("section");
        mediaPanel.id = "teacher-media-panel";
        mediaPanel.className = "teacher-media-panel";
        mediaPanel.hidden = true;
        mediaPanel.innerHTML = `
            <h3>TÀI LIỆU NGHE VÀ XEM</h3>
            <div class="teacher-media-list"></div>
        `;

        panel.appendChild(mediaPanel);
    }

    return mediaPanel;
}

function ensurePreview() {
    let preview = document.getElementById("teacher-media-preview");

    if (preview) return preview;

    preview = document.createElement("section");
    preview.id = "teacher-media-preview";
    preview.className = "teacher-media-preview";
    preview.hidden = true;

    preview.innerHTML = `
        <div class="teacher-preview-header">
            <strong class="teacher-preview-title">Media preview</strong>

            <div class="teacher-preview-controls">
                <button type="button" data-preview-minimize
                        aria-label="Thu nhỏ">−</button>
                <button type="button" data-preview-expand
                        aria-label="Phóng to">□</button>
                <button type="button" data-preview-close
                        aria-label="Đóng">×</button>
            </div>
        </div>

        <div class="teacher-preview-body"></div>
    `;

    document.body.appendChild(preview);

    preview.addEventListener("click", (event) => {
        if (event.target.closest("[data-preview-close]")) {
            closePreview();
        }

        if (event.target.closest("[data-preview-minimize]")) {
            preview.classList.toggle("is-minimized");
        }

        if (event.target.closest("[data-preview-expand]")) {
            preview.classList.toggle("is-expanded");
        }
    });

    return preview;
}

function closePreview() {
    const preview = document.getElementById("teacher-media-preview");
    if (!preview) return;

    preview.querySelector(".teacher-preview-body").replaceChildren();
    preview.hidden = true;
    preview.classList.remove("is-minimized", "is-expanded");
}

function openPreview(type, url, title) {
    const preview = ensurePreview();
    if (!preview) return;

    const body = preview.querySelector(".teacher-preview-body");
    const titleElement = preview.querySelector(".teacher-preview-title");

    titleElement.textContent = title || "Media preview";
    body.replaceChildren();

    let element;

    if (type === "youtube") {
        element = document.createElement("iframe");
        element.src = getYouTubeEmbedUrl(url);
        element.allow =
            "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        element.allowFullscreen = true;
        element.title = title || "YouTube video";
    } else if (type === "mp3" && isDirectMedia(url, ".mp3")) {
        element = document.createElement("audio");
        element.src = url;
        element.controls = true;
        element.autoplay = true;
    } else if (type === "mp4" && isDirectMedia(url, ".mp4")) {
        element = document.createElement("video");
        element.src = url;
        element.controls = true;
        element.autoplay = true;
        element.playsInline = true;
    } else {
        element = document.createElement("iframe");
        element.src = getDrivePreviewUrl(url);
        element.allow = "autoplay; fullscreen";
        element.allowFullscreen = true;
        element.title = title || "Tài liệu media";
    }

    body.appendChild(element);

    preview.hidden = false;
    preview.classList.remove("is-minimized", "is-expanded");
}

// Hỗ trợ cả dữ liệu media cũ (URL string)
// và dữ liệu mới (object có fileId, name, url).
function getMediaEntries(value) {
    if (!value) return [];

    const entries = Array.isArray(value) ? value : [value];

    return entries.filter(item => {
        if (typeof item === "string") return item.trim() !== "";

        return item &&
            typeof item === "object" &&
            (item.url || item.webViewLink || item.fileId);
    });
}


// Lấy URL để phát hoặc xem media.
function getMediaUrl(entry) {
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


function renderMedia(record) {
    const panel = ensureMediaPanel();
    if (!panel) return;

    const list = panel.querySelector(".teacher-media-list");
    list.replaceChildren();

    const media = record?.media || {};

    const items = [
        ...[
            ...getMediaEntries(media.mp3),
            ...getMediaEntries(media.mp32)
        ].map(entry => ({
            type: "mp3",
            label: "MP3",
            url: getMediaUrl(entry)
        })),

        ...getMediaEntries(media.mp4).map(entry => ({
            type: "mp4",
            label: "MP4",
            url: getMediaUrl(entry)
        })),

        ...getMediaEntries(media.youtube).map(entry => ({
            type: "youtube",
            label: "YouTube",
            url: getMediaUrl(entry)
        }))
    ].filter(item => item.url);

    if (!items.length) {
        panel.hidden = true;
        closePreview();
        return;
    }

    items.forEach((item, index) => {
        const button = document.createElement("button");

        button.type = "button";
        button.className = "teacher-media-link";
        button.textContent = `${item.label} ${index + 1}`;

        button.addEventListener("click", () => {
            openPreview(
                item.type,
                item.url,
                `${item.label} ${index + 1}`
            );
        });

        list.appendChild(button);
    });

    panel.hidden = false;
}

function renderHeader(title, description = "") {
    return `
        <div class="teacher-content-header">
            <div>
                <span class="teacher-content-eyebrow">ENGLISHCOMMERCE</span>
                <h2>${escapeHTML(title)}</h2>
                <p>${escapeHTML(description)}</p>
            </div>

            <button type="button"
                    class="teacher-content-home"
                    data-teacher-home>
                ← Home
            </button>
        </div>
    `;
}

export function initTeacherContent(type) {
    const selector = `[data-teacher-content="${type}"]`;
    const menuLink = document.querySelector(selector);

    if (!menuLink) {
        console.warn(`Không tìm thấy menu ${type}.`);
        return;
    }

    const title = type === "baigiang" ? "BÀI GIẢNG" : "BÀI TẬP";

    let records = [];
    let classes = [];
    let classCatalog = {};
    let subjectCatalog = {};
    let currentClassId = "";

    const view = ensureContentView();
    const mediaPanel = ensureMediaPanel();

    if (!view || !mediaPanel) return;

    function goHome() {
        closePreview();

        mediaPanel.hidden = true;
        view.hidden = true;
        view.replaceChildren();

        document.querySelector(".center-stage")
            ?.classList.remove("is-teacher-content-view");

        document.querySelectorAll("[data-teacher-content]")
            .forEach(link => link.classList.remove("active"));

        setMainDefaultView(true);
    }

    function showView() {
        view.hidden = false;

        document.querySelector(".center-stage")
            ?.classList.add("is-teacher-content-view");

        setMainDefaultView(false);
    }

    async function loadData() {
        const user = await waitForAuth();

        if (!user) {
            throw new Error("Vui lòng đăng nhập tài khoản giáo viên.");
        }

        const accountSnapshot = await get(
            ref(db, `users/teacher/${user.uid}`)
        );

        if (!accountSnapshot.exists()) {
            throw new Error("Không tìm thấy tài khoản giáo viên.");
        }

        const account = accountSnapshot.val();

        if (account.role !== "teacher" || account.status !== "active") {
            throw new Error("Tài khoản giáo viên không hợp lệ hoặc chưa được kích hoạt.");
        }

        const [recordSnapshot, classSnapshot, subjectSnapshot] =
            await Promise.all([
                get(ref(db, `teacher/${user.uid}/${type}`)),
                get(ref(db, "catalog/lop")),
                get(ref(db, "catalog/monhoc"))
            ]);

        const data = recordSnapshot.exists()
            ? recordSnapshot.val()
            : {};

        records = Object.entries(data).map(([id, item]) => ({
            id,
            ...item
        }));

        classCatalog = classSnapshot.exists()
            ? classSnapshot.val()
            : {};

        subjectCatalog = subjectSnapshot.exists()
            ? subjectSnapshot.val()
            : {};

        const classIds = [...new Set(
            records
                .map(item => item.classId)
                .filter(id => typeof id === "string" && id.trim())
        )];

        classes = classIds.map(classId => ({
            id: classId,
            name: classCatalog[classId]?.name || classId,
            count: records.filter(item => item.classId === classId).length
        })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
    }

    function showClasses() {
        currentClassId = "";
        renderMedia(null);
        showView();

        view.innerHTML = `
            ${renderHeader(title, "Chọn lớp để xem danh sách nội dung.")}

            <div class="teacher-content-list">
                ${
                    classes.length
                        ? classes.map(item => `
                            <button type="button"
                                    class="teacher-content-card"
                                    data-class-id="${escapeHTML(item.id)}">
                                <span class="teacher-content-card-icon">▤</span>
                                <span class="teacher-content-card-info">
                                    <strong>${escapeHTML(item.name)}</strong>
                                    <small>${item.count} bài ${type === "baigiang" ? "giảng" : "tập"}</small>
                                </span>
                                <span class="teacher-content-arrow">›</span>
                            </button>
                        `).join("")
                        : `<p class="teacher-content-message">Chưa có dữ liệu ${title.toLowerCase()}.</p>`
                }
            </div>
        `;
    }

    function showRecords(classId) {
        currentClassId = classId;

        const classInfo = classes.find(item => item.id === classId);
        const classRecords = records
            .filter(item => item.classId === classId)
            .sort((a, b) => String(b.ngay || "").localeCompare(String(a.ngay || "")));

        renderMedia(null);
        showView();

        view.innerHTML = `
            ${renderHeader(
                classInfo?.name || "Danh sách bài",
                `Danh sách ${type === "baigiang" ? "bài giảng" : "bài tập"} của lớp.`
            )}

            <button type="button"
                    class="teacher-content-back"
                    data-back-classes>
                ← Danh sách lớp
            </button>

            <div class="teacher-content-list">
                ${
                    classRecords.length
                        ? classRecords.map(item => {
                            const subjectName =
                                subjectCatalog[item.subjectId]?.name ||
                                item.subjectId ||
                                "";

                            return `
                                <button type="button"
                                        class="teacher-content-card"
                                        data-record-id="${escapeHTML(item.id)}">
                                    <span class="teacher-content-card-icon">📘</span>
                                    <span class="teacher-content-card-info">
                                        <strong>${escapeHTML(item.title || "Chưa có tiêu đề")}</strong>
                                        <small>
                                            ${escapeHTML(subjectName)}
                                            ${item.ngay ? ` · ${escapeHTML(item.ngay)}` : ""}
                                        </small>
                                    </span>
                                    <span class="teacher-content-arrow">›</span>
                                </button>
                            `;
                        }).join("")
                        : `<p class="teacher-content-message">Lớp này chưa có bài nào.</p>`
                }
            </div>
        `;
    }

    function showRecord(recordId) {
        const record = records.find(item =>
            item.id === recordId && item.classId === currentClassId
        );

        if (!record) return;

        const classInfo = classes.find(item => item.id === record.classId);
        const subjectName =
            subjectCatalog[record.subjectId]?.name ||
            record.subjectId ||
            "";

        showView();
        renderMedia(record);

        view.innerHTML = `
            ${renderHeader(
                record.title || "Nội dung bài",
                `${classInfo?.name || ""}${subjectName ? ` · ${subjectName}` : ""}${record.ngay ? ` · ${record.ngay}` : ""}`
            )}

            <button type="button"
                    class="teacher-content-back"
                    data-back-records>
                ← Danh sách bài
            </button>

            <article class="teacher-content-article">
                ${
                    record.content_html
                        ? record.content_html
                        : `<p>Chưa có nội dung bài.</p>`
                }
            </article>
        `;

        view.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    menuLink.addEventListener("click", async (event) => {
        event.preventDefault();
	activeContentType = type;

        document.querySelectorAll("[data-teacher-content]")
            .forEach(link => link.classList.toggle("active", link === menuLink));

        showView();

        view.innerHTML = `
            ${renderHeader(title, "Đang tải dữ liệu...")}
            <p class="teacher-content-message">Đang tải danh sách lớp...</p>
        `;

        try {
            await loadData();
            showClasses();
        } catch (error) {
            console.error(`Lỗi tải ${type}:`, error);

            view.innerHTML = `
                ${renderHeader(title)}
                <p class="teacher-content-message is-error">
                    ${escapeHTML(error.message || "Không thể tải dữ liệu.")}
                </p>
            `;
        }
    });

    view.addEventListener("click", (event) => {
    if (activeContentType !== type) return;
        if (event.target.closest("[data-teacher-home]")) {
            goHome();
            return;
        }

        if (event.target.closest("[data-back-classes]")) {
            showClasses();
            return;
        }

        if (event.target.closest("[data-back-records]")) {
            showRecords(currentClassId);
            return;
        }

        const classButton = event.target.closest("[data-class-id]");
        if (classButton) {
            showRecords(classButton.dataset.classId);
            return;
        }

        const recordButton = event.target.closest("[data-record-id]");
        if (recordButton) {
            showRecord(recordButton.dataset.recordId);
        }
    });
}
