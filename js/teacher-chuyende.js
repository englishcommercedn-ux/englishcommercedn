
import { auth, db } from "../scripts/firebaseConfig.js";
import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
    ref,
    get
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { setMainDefaultView } from "./main.js";
import { normalizeMedia, getDrivePreviewUrl, isDirectMedia } from "./teacher-content-utils.js";
import { getYouTubeEmbedUrl } from "./teacher-content-utils.js";

let authPromise = null;

function waitForAuth() {
    if (!authPromise) {
        authPromise = new Promise(resolve => {
            const unsubscribe = onAuthStateChanged(auth, user => {
                unsubscribe();
                resolve(user);
            });
        });
    }
    return authPromise;
}

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({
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

    let view = document.getElementById("teacher-chuyende-view");

    if (!view) {
        view = document.createElement("div");
        view.id = "teacher-chuyende-view";
        view.className = "teacher-content-view";
        view.hidden = true;
        main.appendChild(view);
    }

    return view;
}

function ensureMediaPanel() {
    const teacherPanel = document.querySelector(".teacher-panel");
    if (!teacherPanel) return null;

    let panel = document.getElementById("teacher-media-panel");

    if (!panel) {
        panel = document.createElement("section");
        panel.id = "teacher-media-panel";
        panel.className = "teacher-media-panel";
        panel.hidden = true;
        panel.innerHTML = `
            <h3>TÀI LIỆU NGHE VÀ XEM</h3>
            <div class="teacher-media-list"></div>
        `;
        teacherPanel.appendChild(panel);
    }

    return panel;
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

    preview.addEventListener("click", event => {
        if (event.target.closest("[data-preview-close]")) {
            closePreview();
        } else if (event.target.closest("[data-preview-minimize]")) {
            preview.classList.toggle("is-minimized");
        } else if (event.target.closest("[data-preview-expand]")) {
            preview.classList.toggle("is-expanded");
        }
    });

    return preview;
}

function closePreview() {
    const preview = document.getElementById("teacher-media-preview");
    if (!preview) return;

    preview.querySelector(".teacher-preview-body")?.replaceChildren();
    preview.hidden = true;
    preview.classList.remove("is-minimized", "is-expanded");
}

function openPreview(type, url, title) {
    const preview = ensurePreview();
    if (!preview) return;

    const body = preview.querySelector(".teacher-preview-body");

    preview.querySelector(".teacher-preview-title").textContent =
        title || "Media preview";

    body.replaceChildren();

    let element;

    if (type === "youtube") {
        element = document.createElement("iframe");
        element.src = getYouTubeEmbedUrl(url);
        element.allow =
            "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        element.allowFullscreen = true;
        element.title = title || "YouTube";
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

function renderMedia(record, panel) {
    const list = panel.querySelector(".teacher-media-list");
    list.replaceChildren();

    const media = record?.media || {};

    const items = [
        ...normalizeMedia(media.mp3).map(url => ({
            type: "mp3",
            label: "MP3",
            url
        })),
        ...normalizeMedia(media.mp4).map(url => ({
            type: "mp4",
            label: "MP4",
            url
        })),
        ...normalizeMedia(media.youtube).map(url => ({
            type: "youtube",
            label: "YouTube",
            url
        }))
    ];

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
                    data-chuyende-home>
                ← Home
            </button>
        </div>
    `;
}

export function initTeacherChuyenDe() {
    const menuLink = document.querySelector("[data-teacher-chuyende]");

    if (!menuLink) {
        console.warn("Không tìm thấy nút Chuyên đề.");
        return;
    }

    const view = ensureContentView();
    const mediaPanel = ensureMediaPanel();

    if (!view || !mediaPanel) return;

    let records = [];

    function showView() {
        view.hidden = false;

        document.querySelector(".center-stage")
            ?.classList.add("is-teacher-content-view");

        setMainDefaultView(false);
    }

    function goHome() {
        closePreview();

        mediaPanel.hidden = true;
        view.hidden = true;
        view.replaceChildren();

        document.querySelector(".center-stage")
            ?.classList.remove("is-teacher-content-view");

        document.querySelectorAll(
            "[data-teacher-content], [data-teacher-chuyende]"
        ).forEach(link => link.classList.remove("active"));

        setMainDefaultView(true);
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

        // Chỉ đọc văn bản thuộc UID của giáo viên đang đăng nhập.
	const snapshot = await get(
    	ref(db, `hanhchinh/vanban/${user.uid}`)
	);

	const ownerData = snapshot.exists() ? snapshot.val() : {};

        records = Object.entries(ownerData)
            .filter(([, item]) =>
                item &&
                typeof item === "object" &&
                item.ownerUid === user.uid &&
                item.ownerRole === "teacher"
            )
            .map(([id, item]) => ({
                id,
                ...item
            }))
            .sort((a, b) =>
                Number(b.updatedAt || b.createdAt || 0) -
                Number(a.updatedAt || a.createdAt || 0)
            );
    }

    function showRecords() {
        closePreview();
        renderMedia(null, mediaPanel);
        showView();

        view.innerHTML = `
            ${renderHeader(
                "CHUYÊN ĐỀ",
                "Danh sách văn bản và chuyên đề."
            )}

            <div class="teacher-content-list">
                ${
                    records.length
                        ? records.map(item => `
                            <button type="button"
                                    class="teacher-content-card"
                                    data-chuyende-record="${escapeHTML(item.id)}">
                                <span class="teacher-content-card-icon">📄</span>

                                <span class="teacher-content-card-info">
                                    <strong>${escapeHTML(item.tieuDe || "Chưa có tiêu đề")}</strong>
                                    <small>
                                        ${escapeHTML(item.loai || "")}
                                        ${item.so ? ` · Số ${escapeHTML(item.so)}` : ""}
                                        ${item.ngayCapNhat ? ` · ${escapeHTML(item.ngayCapNhat)}` : ""}
                                    </small>
                                </span>

                                <span class="teacher-content-arrow">›</span>
                            </button>
                        `).join("")
                        : `<p class="teacher-content-message">Chưa có chuyên đề nào.</p>`
                }
            </div>
        `;
    }

    function showRecord(recordId) {
        const record = records.find(item => item.id === recordId);
        if (!record) return;

        showView();
        renderMedia(record, mediaPanel);

        const description = [
            record.loai,
            record.so ? `Số ${record.so}` : "",
            record.ngayCapNhat
        ].filter(Boolean).join(" · ");

        view.innerHTML = `
            ${renderHeader(
                record.tieuDe || "Nội dung chuyên đề",
                description
            )}

            <button type="button"
                    class="teacher-content-back"
                    data-chuyende-back>
                ← Danh sách chuyên đề
            </button>

            <article class="teacher-content-article">
                ${
                    record.noiDungHtml
                        ? record.noiDungHtml
                        : "<p>Chưa có nội dung văn bản.</p>"
                }
            </article>
        `;

        view.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }

    menuLink.addEventListener("click", async event => {
        event.preventDefault();

        document.querySelectorAll(
            "[data-teacher-content], [data-teacher-chuyende]"
        ).forEach(link => {
            link.classList.toggle("active", link === menuLink);
        });

        showView();

        view.innerHTML = `
            ${renderHeader("CHUYÊN ĐỀ", "Đang tải dữ liệu...")}
            <p class="teacher-content-message">Đang tải danh sách chuyên đề...</p>
        `;

        try {
            await loadData();
            showRecords();
        } catch (error) {
            console.error("Lỗi tải Chuyên đề:", error);

            view.innerHTML = `
                ${renderHeader("CHUYÊN ĐỀ")}
                <p class="teacher-content-message is-error">
                    ${escapeHTML(error.message || "Không thể tải dữ liệu.")}
                </p>
            `;
        }
    });

    view.addEventListener("click", event => {
        if (event.target.closest("[data-chuyende-home]")) {
            goHome();
            return;
        }

        if (event.target.closest("[data-chuyende-back]")) {
            showRecords();
            return;
        }

        const recordButton = event.target.closest("[data-chuyende-record]");

        if (recordButton) {
            showRecord(recordButton.dataset.chuyendeRecord);
        }
    });
}
