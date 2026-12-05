import { auth, db } from "../../../scripts/firebaseConfig.js";
import { uploadMedia, isDriveMediaReference } from "../../../scripts/mediaService.js";
import { onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get, set, update, remove, push} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const ALLOWED_TAGS = new Set([
    "P", "DIV", "SPAN", "BR", "HR",
    "H1", "H2", "H3", "H4",
    "B", "STRONG", "I", "EM", "U", "S",
    "SUB", "SUP", "FONT", "MARK",
    "BLOCKQUOTE", "PRE", "CODE",
    "UL", "OL", "LI",
    "TABLE", "THEAD", "TBODY", "TFOOT",
    "TR", "TD", "TH", "CAPTION",
    "A", "IMG", "IFRAME", "FIGURE", "FIGCAPTION"
]);

const ALLOWED_STYLE = new Set([
    "font-family", "font-size", "font-weight", "font-style",
    "text-decoration", "text-align", "text-indent",
    "color", "background-color", "line-height",
    "margin", "margin-top", "margin-bottom",
    "margin-left", "margin-right",
    "padding", "padding-top", "padding-bottom",
    "padding-left", "padding-right",
    "border", "border-collapse", "border-spacing",
    "width", "height", "max-width", "min-width",
    "vertical-align", "white-space", "list-style-type"
]);


function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}


function safeURL(value) {
    const raw = String(value || "").trim();
    if (/^gdrive:\/\/(Teacher|Student|Admin)\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/i.test(raw)) return raw;
    try {
        const url = new URL(String(value || "").trim());

        if (!["http:", "https:"].includes(url.protocol)) {
            return "";
        }

        return url.href;
    } catch {
        return "";
    }
}


function cleanStyle(styleText) {
    const output = [];

    String(styleText || "").split(";").forEach(rule => {
        const index = rule.indexOf(":");
        if (index < 1) return;

        const property = rule.slice(0, index).trim().toLowerCase();
        const value = rule.slice(index + 1).trim();

        if (!ALLOWED_STYLE.has(property)) return;

        if (/url\s*\(|expression\s*\(|javascript:|@import/i.test(value)) {
            return;
        }

        output.push(`${property}:${value}`);
    });

    return output.join(";");
}


function sanitizeHTML(html) {
    const doc = new DOMParser().parseFromString(
        String(html || ""),
        "text/html"
    );

    doc.querySelectorAll(
        "script,style,meta,link,object,embed,form,svg,math"
    ).forEach(element => element.remove());

    function cleanNode(node) {
        [...node.childNodes].forEach(child => {
            if (child.nodeType === Node.COMMENT_NODE) {
                child.remove();
                return;
            }

            if (child.nodeType !== Node.ELEMENT_NODE) return;

            if (!ALLOWED_TAGS.has(child.tagName)) {
                cleanNode(child);
                child.replaceWith(...child.childNodes);
                return;
            }

            [...child.attributes].forEach(attribute => {
                const name = attribute.name.toLowerCase();

                if (
                    name.startsWith("on") ||
                    name === "srcdoc" ||
                    name === "contenteditable"
                ) {
                    child.removeAttribute(attribute.name);
                    return;
                }

                if (name === "style") {
                    const safeStyle = cleanStyle(attribute.value);

                    if (safeStyle) {
                        child.setAttribute("style", safeStyle);
                    } else {
                        child.removeAttribute("style");
                    }

                    return;
                }

                if (name === "href" || name === "src") {
                    const savedDriveRef = name === "src" && child.tagName === "IMG"
                        ? child.getAttribute("data-drive-file-ref")
                        : "";
                    const url = isDriveMediaReference(savedDriveRef)
                        ? savedDriveRef
                        : safeURL(attribute.value);

                    if (!url) {
                        child.removeAttribute(attribute.name);
                    } else {
                        child.setAttribute(attribute.name, url);
                    }

                    return;
                }

                const allowedAttributes = [
                    "alt", "title", "width", "height",
                    "colspan", "rowspan", "align",
                    "target", "rel", "loading",
                    "allow", "allowfullscreen",
                    "frameborder", "data-drive-file-ref"
                ];

                if (!allowedAttributes.includes(name)) {
                    child.removeAttribute(attribute.name);
                }
            });

            if (child.tagName === "IFRAME") {
                const src = safeURL(child.getAttribute("src"));

                if (!src || !isAllowedEmbedURL(src)) {
                    child.remove();
                    return;
                }

                child.setAttribute(
                    "sandbox",
                    "allow-scripts allow-same-origin allow-presentation allow-forms"
                );

                child.setAttribute("loading", "lazy");
                child.setAttribute("allowfullscreen", "");
                child.setAttribute(
                    "referrerpolicy",
                    "strict-origin-when-cross-origin"
                );
            }

            if (child.tagName === "IMG") {
                child.setAttribute("loading", "lazy");
                child.style.maxWidth = "100%";
                child.style.height = "auto";
            }

            if (child.tagName === "A") {
                child.setAttribute("target", "_blank");
                child.setAttribute("rel", "noopener noreferrer");
            }

            cleanNode(child);
        });
    }

    cleanNode(doc.body);

    return doc.body.innerHTML;
}


function isAllowedEmbedURL(value) {
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();

        return (
            host === "drive.google.com" ||
            host.endsWith(".drive.google.com") ||
            host === "docs.google.com" ||
            host.endsWith(".docs.google.com") ||
            host === "youtube.com" ||
            host === "www.youtube.com" ||
            host === "www.youtube-nocookie.com" ||
            host === "youtu.be" ||
            host === "fliphtml5.com" ||
            host.endsWith(".fliphtml5.com") ||
            host === "flipbookpdf.net" ||
            host.endsWith(".flipbookpdf.net") ||
            host === "view.officeapps.live.com"
        );
    } catch {
        return false;
    }
}


function getEmbedInfo(value) {
    const url = safeURL(value);
    if (!url) return null;

    try {
        const parsed = new URL(url);
        const host = parsed.hostname.toLowerCase();

        // POWERPOINT: nhận diện theo phần mở rộng của đường dẫn
        const pathname = decodeURIComponent(parsed.pathname);

        if (/\.(pptx|ppt)$/i.test(pathname)) {
            return {
                type: "PowerPoint",
                src: `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(parsed.href)}`
            };
        }

        // GOOGLE DRIVE
        if (
            host === "drive.google.com" ||
            host.endsWith(".drive.google.com")
        ) {
            let id = "";

            const fileMatch = parsed.pathname.match(/\/file\/d\/([^/]+)/);

            if (fileMatch) {
                id = fileMatch[1];
            }

            if (!id) {
                id = parsed.searchParams.get("id") || "";
            }

            if (id) {
                return {
                    type: "Google Drive",
                    src: `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`
                };
            }
        }

        // GOOGLE DOCS / SLIDES / SHEETS
        if (host === "docs.google.com") {
            const match = parsed.pathname.match(
                /\/(document|presentation|spreadsheets)\/d\/([^/]+)/
            );

            if (match) {
                const type = match[1];
                const id = encodeURIComponent(match[2]);

                if (type === "presentation") {
                    return {
                        type: "Google Slides",
                        src: `https://docs.google.com/presentation/d/${id}/embed`
                    };
                }

                if (type === "spreadsheets") {
                    return {
                        type: "Google Sheets",
                        src: `https://docs.google.com/spreadsheets/d/${id}/preview`
                    };
                }

                return {
                    type: "Google Docs",
                    src: `https://docs.google.com/document/d/${id}/preview`
                };
            }
        }

        // YOUTUBE
        if (
            host === "youtube.com" ||
            host === "www.youtube.com" ||
            host === "m.youtube.com" ||
            host === "youtu.be"
        ) {
            let id = "";

            if (host === "youtu.be") {
                id = parsed.pathname.split("/").filter(Boolean)[0] || "";
            } else {
                id = parsed.searchParams.get("v") || "";

                if (!id) {
                    const match = parsed.pathname.match(
                        /\/(?:embed|shorts)\/([^/]+)/
                    );

                    id = match?.[1] || "";
                }
            }

            if (id) {
                return {
                    type: "YouTube",
                    src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`
                };
            }
        }

        // FLIPHTML5
        if (
            host === "fliphtml5.com" ||
            host.endsWith(".fliphtml5.com") ||
            host === "flipbookpdf.net" ||
            host.endsWith(".flipbookpdf.net")
        ) {
            return {
                type: "FlipHTML5",
                src: parsed.href
            };
        }

        return {
            type: "Website",
            src: parsed.href
        };

    } catch {
        return null;
    }
}


function getImagePublicIds(html) {
    const doc = new DOMParser().parseFromString(
        String(html || ""),
        "text/html"
    );

    return [...new Set(
        [...doc.querySelectorAll("[data-drive-file-ref]")]
            .map(element => element.getAttribute("data-drive-file-ref"))
            .filter(Boolean)
    )];
}


function normalizeLinks(value) {
    if (Array.isArray(value)) {
        return value.filter(item =>
            typeof item === "string" && item.trim()
        );
    }

    if (typeof value === "string" && value.trim()) {
        return [value.trim()];
    }

    return [];
}


export async function initBaoCaoThucHanh(root) {
    if (!root) return () => {};

    const controller = new AbortController();
    const { signal } = controller;

    let destroyed = false;
    let editingId = null;
    let studentUid = "";
    let studentClassId = "";
    let studentClassName = "";
    let studentName = "";
    let savedRange = null;
    let uploadingImage = false;
    let reportCache = {};

const mediaLinks = {
    mp3: [],
    mp4: [],
    youtube: []
};


    const $ = selector => root.querySelector(selector);

    const uidNode = $("[data-report-uid]");
    const nameNode = $("[data-report-name]");
    const classNode = $("[data-report-class]");

    const subjectSelect = $("[data-report-subject]");
    const dateInput = $("[data-report-date]");
    const titleInput = $("[data-report-title]");
    const editor = $("[data-report-editor]");

    const form = $("[data-report-form]");
    const list = $("[data-report-list]");
    const countNode = $("[data-report-count]");
    const messageNode = $("[data-report-message]");

    const submitButton = $("[data-report-submit]");
    const cancelButton = $("[data-report-cancel]");
    const modeNode = $("[data-report-mode]");

    const imageInput = $("[data-report-image-file]");

    const linkDialog = $("[data-report-link-dialog]");
    const linkTitleInput = $("[data-report-link-title]");
    const linkUrlInput = $("[data-report-link-url]");

    const previewModal = $("[data-report-preview-modal]");
    const previewMeta = $("[data-report-preview-meta]");
    const previewContent = $("[data-report-preview-content]");

    const listen = (element, event, callback) => {
        if (!element) return;

        element.addEventListener(event, callback, { signal });
    };


    function showMessage(message, type = "success") {
        if (!messageNode) return;

        messageNode.textContent = message;
        messageNode.className = `sv-report-message ${type}`;
        messageNode.hidden = false;

        if (type === "success") {
            setTimeout(() => {
                if (!destroyed) messageNode.hidden = true;
            }, 4000);
        }
    }


    function hideMessage() {
        if (!messageNode) return;
        messageNode.hidden = true;
    }


    function waitForUser() {
        if (auth.currentUser) {
            return Promise.resolve(auth.currentUser);
        }

        return new Promise(resolve => {
            let unsubscribe = () => {};

            unsubscribe = onAuthStateChanged(
                auth,
                user => {
                    unsubscribe();
                    resolve(user || null);
                },
                () => {
                    unsubscribe();
                    resolve(null);
                }
            );
        });
    }


    async function loadCatalog() {
        subjectSelect.innerHTML =
            `<option value="">Đang tải danh mục môn học...</option>`;

        const snapshot = await get(ref(db, "catalog/monhoc"));

        if (destroyed) return;

        const data = snapshot.exists() ? snapshot.val() || {} : {};

        const entries = Object.entries(data)
            .map(([id, item]) => ({
                id,
                name: typeof item === "string"
                    ? item
                    : String(item?.name || "")
            }))
            .filter(item => item.name)
            .sort((a, b) => a.name.localeCompare(b.name, "vi"));

        subjectSelect.innerHTML =
            `<option value="">-- Chọn môn học --</option>`;

        entries.forEach(item => {
            const option = document.createElement("option");
            option.value = item.id;
            option.textContent = item.name;
            subjectSelect.appendChild(option);
        });
    }


    async function loadStudentProfile() {
        const snapshot = await get(
            ref(db, `student/${studentUid}/profile`)
        );

        if (!snapshot.exists()) {
            throw new Error("Không tìm thấy hồ sơ sinh viên.");
        }

        const profile = snapshot.val() || {};

        studentName = String(profile.fullName || "");
        studentClassId = String(profile.classId || "");
        studentClassName = String(profile.className || "");

        uidNode.textContent = studentUid;
        nameNode.textContent = studentName || "Chưa cập nhật";
        classNode.textContent = studentClassName || "Chưa cập nhật";
    }


    function saveEditorSelection() {
        const selection = window.getSelection();

        if (!selection || !selection.rangeCount) return;

        const range = selection.getRangeAt(0);

        if (!editor.contains(range.commonAncestorContainer)) return;

        savedRange = range.cloneRange();
    }


    function restoreEditorSelection() {
        editor.focus();

        if (!savedRange) return;

        const selection = window.getSelection();

        if (!selection) return;

        selection.removeAllRanges();
        selection.addRange(savedRange);
    }


    function insertNodeAtCaret(node) {
        restoreEditorSelection();

        const selection = window.getSelection();

        if (!selection || !selection.rangeCount) {
            editor.appendChild(node);
            return;
        }

        const range = selection.getRangeAt(0);

        if (!editor.contains(range.commonAncestorContainer)) {
            editor.appendChild(node);
            return;
        }

        range.deleteContents();
        range.insertNode(node);

        range.setStartAfter(node);
        range.collapse(true);

        selection.removeAllRanges();
        selection.addRange(range);

        savedRange = range.cloneRange();
    }


    function insertHTMLAtCaret(html) {
        const template = document.createElement("template");
        template.innerHTML = sanitizeHTML(html);

        restoreEditorSelection();

        const selection = window.getSelection();

        if (!selection || !selection.rangeCount) {
            editor.appendChild(template.content);
            return;
        }

        const range = selection.getRangeAt(0);

        if (!editor.contains(range.commonAncestorContainer)) {
            editor.appendChild(template.content);
            return;
        }

        range.deleteContents();

        const fragment = template.content;
        const lastNode = fragment.lastChild;

        range.insertNode(fragment);

        if (lastNode) {
            range.setStartAfter(lastNode);
            range.collapse(true);

            selection.removeAllRanges();
            selection.addRange(range);

            savedRange = range.cloneRange();
        }
    }


    function buildImageHTML(url, publicId, alt) {
        return `
            <figure class="sv-report-image" contenteditable="false">
                <img
                    src="${escapeHTML(url)}"
                    alt="${escapeHTML(alt || "Hình ảnh báo cáo")}"
                    loading="lazy"
                    data-drive-file-ref="${escapeHTML(publicId || "")}"
                >
                <figcaption>${escapeHTML(alt || "")}</figcaption>
            </figure>
            <p><br></p>
        `;
    }


    async function uploadAndInsertImage(file) {
        if (!file || !file.type.startsWith("image/")) {
            showMessage("Vui lòng chọn một file hình ảnh hợp lệ.", "error");
            return;
        }

        if (uploadingImage) return;

        uploadingImage = true;
        showMessage("Đang nén và tải ảnh lên Google Drive...", "loading");

        try {
            const uploaded = await uploadMedia(file, {
                folder: "Englishcommercedn/images"
            });

            if (destroyed) return;

            const imageUrl = safeURL(uploaded?.secureUrl);
            const publicId = String(uploaded?.publicId || "");

            if (!imageUrl) {
                throw new Error("Google Drive không trả về đường dẫn ảnh hợp lệ.");
            }

            insertHTMLAtCaret(
                buildImageHTML(imageUrl, publicId, file.name)
            );

            showMessage("Đã tải ảnh và chèn vào nội dung báo cáo.");

        } catch (error) {
            console.error("Lỗi tải ảnh báo cáo:", error);
            showMessage(
                error.message || "Không thể tải ảnh lên Google Drive.",
                "error"
            );
        } finally {
            uploadingImage = false;
            imageInput.value = "";
        }
    }


    function openLinkDialog() {
        saveEditorSelection();

        linkTitleInput.value = "";
        linkUrlInput.value = "";
        linkDialog.hidden = false;

        setTimeout(() => linkUrlInput.focus(), 50);
    }


    function closeLinkDialog() {
        linkDialog.hidden = true;
    }


    
function buildDocumentBlock(title, originalUrl) {
    const url = safeURL(originalUrl);
    const embed = getEmbedInfo(url);

    if (!url || !embed) return "";

    const safeTitle = escapeHTML(
        title || embed.type || "Tài liệu đính kèm"
    );

    const safeOriginal = escapeHTML(url);
    const safeSrc = escapeHTML(embed.src);

    return `
        <div
            class="sv-report-resource"
            contenteditable="false"
            style="display:block;width:100%;max-width:100%;min-width:0;box-sizing:border-box;"
        >
            <div class="sv-report-resource-heading">
                <strong>📄 ${safeTitle}</strong>
                <a
                    href="${safeOriginal}"
                    target="_blank"
                    rel="noopener noreferrer"
                >Mở tài liệu ↗</a>
            </div>

            <div
                class="sv-report-resource-frame"
                style="display:block;width:100%;max-width:100%;min-width:0;box-sizing:border-box;"
            >
                <iframe
                    src="${safeSrc}"
                    title="${safeTitle}"
                    loading="lazy"
                    allowfullscreen
                    style="display:block;width:100%;max-width:100%;min-width:0;height:700px;border:0;box-sizing:border-box;"
                ></iframe>
            </div>
        </div>
        <p><br></p>
    `;
}



    function insertLinkIntoEditor() {
        const url = safeURL(linkUrlInput.value);

        if (!url) {
            showMessage("Đường dẫn không hợp lệ.", "error");
            linkUrlInput.focus();
            return;
        }

        const title = linkTitleInput.value.trim();
        const embed = getEmbedInfo(url);

        if (!embed) {
            showMessage("Không thể nhận diện đường dẫn này.", "error");
            return;
        }

        if (
            embed.type === "Google Drive" ||
            embed.type === "Google Docs" ||
            embed.type === "Google Slides" ||
            embed.type === "Google Sheets" ||
            embed.type === "FlipHTML5" ||
            embed.type === "YouTube" ||
            embed.type === "PowerPoint"
        ) {
            insertHTMLAtCaret(buildDocumentBlock(title, url));
        } else {
            const safeTitle = escapeHTML(title || url);

            insertHTMLAtCaret(`
                <p>
                    <a href="${escapeHTML(url)}"
                       target="_blank"
                       rel="noopener noreferrer">${safeTitle}</a>
                </p>
            `);
        }

        closeLinkDialog();
        showMessage("Đã chèn liên kết vào nội dung báo cáo.");
    }



// =====================================================
// MEDIA LINKS: MP3 / MP4 / YOUTUBE
// =====================================================

function normalizeMediaURLList(value) {
    return normalizeLinks(value)
        .map(item => safeURL(item))
        .filter(Boolean);
}


function getYoutubeEmbedURL(value) {
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();

        let id = "";

        if (host === "youtu.be") {
            id = url.pathname.split("/").filter(Boolean)[0] || "";
        } else if (
            host === "youtube.com" ||
            host === "www.youtube.com" ||
            host === "m.youtube.com"
        ) {
            id = url.searchParams.get("v") || "";

            if (!id) {
                id = url.pathname.match(
                    /\/(?:embed|shorts)\/([^/]+)/
                )?.[1] || "";
            }
        }

        return id
            ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`
            : "";

    } catch {
        return "";
    }
}



function getGoogleDrivePreviewURL(value) {
    try {
        const parsed = new URL(value);
        const host = parsed.hostname.toLowerCase();

        if (
            host !== "drive.google.com" &&
            !host.endsWith(".drive.google.com")
        ) {
            return "";
        }

        let id = parsed.pathname.match(
            /\/file\/d\/([^/]+)/
        )?.[1] || "";

        if (!id) {
            id = parsed.searchParams.get("id") || "";
        }

        return id
            ? `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`
            : "";

    } catch {
        return "";
    }
}


function renderMediaPreview(type, url) {
    const safe = escapeHTML(url);

    // MP3 / MP4 từ Google Drive: dùng trình phát nhúng của Drive
    if (type === "mp3" || type === "mp4") {
        const drivePreviewURL = getGoogleDrivePreviewURL(url);

        if (drivePreviewURL) {
            return `
                <iframe
                    class="sv-report-drive-${type}"
                    src="${escapeHTML(drivePreviewURL)}"
                    title="${type === "mp3" ? "Trình phát âm thanh Google Drive" : "Trình phát video Google Drive"}"
                    loading="lazy"
                    allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                    allowfullscreen
                    referrerpolicy="strict-origin-when-cross-origin"
                ></iframe>
            `;
        }
    }

    // Các đường dẫn media trực tiếp vẫn giữ cách phát cũ
    if (type === "mp3") {
        return `
            <audio controls preload="none" src="${safe}"></audio>
        `;
    }

    if (type === "mp4") {
        return `
            <video
                controls
                preload="metadata"
                src="${safe}"
                playsinline
            ></video>
        `;
    }

    const embedURL = getYoutubeEmbedURL(url);

    return embedURL
        ? `
            <iframe
                src="${escapeHTML(embedURL)}"
                title="Video YouTube"
                loading="lazy"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowfullscreen
            ></iframe>
        `
        : `
            <a href="${safe}" target="_blank" rel="noopener noreferrer">
                Mở liên kết YouTube
            </a>
        `;
}



function renderMediaGroup(type) {
    const listNode = $(
        `[data-report-media-list="${type}"]`
    );

    if (!listNode) return;

    const labels = {
        mp3: "Âm thanh",
        mp4: "Video",
        youtube: "YouTube"
    };

    const items = mediaLinks[type] || [];

    listNode.innerHTML = items.map((url, index) => `
        <article class="sv-report-media-item">

            <div class="sv-report-media-item-head">
                <strong>${labels[type]} ${index + 1}</strong>

                <button
                    type="button"
                    data-report-media-remove="${type}"
                    data-index="${index}"
                    aria-label="Xóa liên kết"
                >
                    × Xóa
                </button>
            </div>

            <div class="sv-report-media-url">
                ${escapeHTML(url)}
            </div>

            <div class="sv-report-media-player">
                ${renderMediaPreview(type, url)}
            </div>

        </article>
    `).join("");
}


function renderAllMediaGroups() {
    ["mp3", "mp4", "youtube"].forEach(renderMediaGroup);
}


function addMediaLink(type) {
    const input = $(
        `[data-report-media-input="${type}"]`
    );

    if (!input || !mediaLinks[type]) return;

    const url = safeURL(input.value);

    if (!url) {
        showMessage(
            "Vui lòng nhập một đường dẫn http hoặc https hợp lệ.",
            "error"
        );

        input.focus();
        return;
    }

    if (type === "youtube" && !getYoutubeEmbedURL(url)) {
        showMessage(
            "Đường dẫn YouTube chưa đúng định dạng video.",
            "error"
        );

        input.focus();
        return;
    }

    if (!mediaLinks[type].includes(url)) {
        mediaLinks[type].push(url);
    }

    input.value = "";

    renderMediaGroup(type);
}


function renderPreviewMedia(data) {
    const groups = [
        {
            type: "mp3",
            title: "🎧 Âm thanh",
            links: normalizeMediaURLList(data.mp3Links)
        },
        {
            type: "mp4",
            title: "🎥 Video",
            links: normalizeMediaURLList(data.mp4Links)
        },
        {
            type: "youtube",
            title: "▶️ Video YouTube",
            links: normalizeMediaURLList(data.youtubeLinks)
        }
    ];

    return groups.map(group => {
        if (!group.links.length) return "";

        return `
            <section class="sv-report-preview-media-group">

                <h3>${group.title}</h3>

                ${group.links.map((url, index) => `
                    <div class="sv-report-preview-media-item">

                        <div class="sv-report-preview-media-label">
                            ${group.title} ${index + 1}
                        </div>

                        ${renderMediaPreview(group.type, url)}

                    </div>
                `).join("")}

            </section>
        `;
    }).join("");
}

    
function getFormData() {
    const subjectId = subjectSelect.value;

    const subjectName =
        subjectSelect.selectedOptions[0]?.textContent || "";

    const title = titleInput.value.trim();
    const date = dateInput.value;

    if (!subjectId) {
        showMessage("Vui lòng chọn môn học.", "error");
        subjectSelect.focus();
        return null;
    }

    if (!date) {
        showMessage(
            "Vui lòng chọn ngày thực hành – thực tập.",
            "error"
        );

        dateInput.focus();
        return null;
    }

    if (!title) {
        showMessage("Vui lòng nhập tên báo cáo.", "error");
        titleInput.focus();
        return null;
    }

    const contentHtml = sanitizeHTML(editor.innerHTML);

    if (
        !editor.textContent.trim() &&
        !editor.querySelector("img,iframe")
    ) {
        showMessage(
            "Vui lòng nhập nội dung báo cáo.",
            "error"
        );

        editor.focus();
        return null;
    }

    return {
        studentId: studentUid,
        classId: studentClassId,

        subjectId,
        title,
        date,

        subjectName,
        className: studentClassName,

        // Luôn lưu dưới dạng mảng
        mp3Links: [...mediaLinks.mp3],
	mp4Links: [...mediaLinks.mp4],
	youtubeLinks: [...mediaLinks.youtube],

        contentHtml
    };
}



    
function clearForm() {
    editingId = null;
    savedRange = null;

    form.reset();

    editor.innerHTML = "";

    // Xóa dữ liệu media của biểu mẫu hiện tại
    mediaLinks.mp3 = [];
    mediaLinks.mp4 = [];
    mediaLinks.youtube = [];

    renderAllMediaGroups();

    root.querySelectorAll(
        "[data-report-media-input]"
    ).forEach(input => {
        input.value = "";
    });

    submitButton.textContent = "＋ Thêm";

    cancelButton.hidden = true;

    modeNode.textContent = "Thêm báo cáo mới";

    subjectSelect.value = "";

    hideMessage();
}



    
function fillForm(id, record) {
    editingId = id;

    subjectSelect.value = record.subjectId || "";
    dateInput.value = record.date || "";
    titleInput.value = record.title || "";

    editor.innerHTML = sanitizeHTML(
        record.contentHtml || ""
    );

    // Khôi phục các liên kết media đã lưu
    mediaLinks.mp3 = normalizeMediaURLList(
        record.mp3Links
    );

    mediaLinks.mp4 = normalizeMediaURLList(
        record.mp4Links
    );

    mediaLinks.youtube = normalizeMediaURLList(
        record.youtubeLinks
    );

    renderAllMediaGroups();

    submitButton.textContent = "💾 Lưu";

    cancelButton.hidden = false;

    modeNode.textContent = "Đang chỉnh sửa báo cáo";

    editor.scrollIntoView({
        behavior: "smooth",
        block: "center"
    });
}



    function formatDate(value) {
        if (!value) return "";

        const parts = String(value).split("-");
        if (parts.length !== 3) return value;

        return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }


    function renderList() {
        const entries = Object.entries(reportCache)
            .sort((a, b) =>
                Number(b[1]?.updatedAt || b[1]?.createdAt || 0) -
                Number(a[1]?.updatedAt || a[1]?.createdAt || 0)
            );

        countNode.textContent = `${entries.length} báo cáo`;

        if (!entries.length) {
            list.innerHTML = `
                <div class="sv-report-empty">
                    <span>📂</span>
                    <strong>Bạn chưa có báo cáo nào.</strong>
                    <p>Hãy tạo báo cáo đầu tiên ở biểu mẫu phía trên.</p>
                </div>
            `;
            return;
        }

        list.innerHTML = "";

        entries.forEach(([id, record], index) => {
            const card = document.createElement("article");
            card.className = "sv-report-card";

            const subjectName =
                record.subjectName ||
                record.subjectId ||
                "Chưa xác định môn học";

            card.innerHTML = `
                <div class="sv-report-card-index">${String(index + 1).padStart(2, "0")}</div>

                <div class="sv-report-card-main">
                    <div class="sv-report-card-tags">
                        <span>📚 ${escapeHTML(subjectName)}</span>
                        <span>📅 ${escapeHTML(formatDate(record.date))}</span>
                    </div>

                    <h3>${escapeHTML(record.title || "Chưa có tên báo cáo")}</h3>

                    <p>${escapeHTML(
                        String(record.contentHtml || "")
                            .replace(/<[^>]*>/g, " ")
                            .replace(/\s+/g, " ")
                            .trim()
                            .slice(0, 180)
                    )}</p>
                </div>

                <div class="sv-report-card-actions">
                    <button type="button" data-action="preview">👁 Xem</button>
                    <button type="button" data-action="edit">✏️ Sửa</button>
                    <button type="button" data-action="delete">🗑 Xóa</button>
                </div>
            `;

            card.querySelector('[data-action="preview"]')
                .addEventListener("click", () => openPreview(record), { signal });

            card.querySelector('[data-action="edit"]')
                .addEventListener("click", () => fillForm(id, record), { signal });

            card.querySelector('[data-action="delete"]')
                .addEventListener("click", () => deleteReport(id, record), { signal });

            list.appendChild(card);
        });
    }


    function openPreview(record = null) {
        const data = record || getFormData();
        if (!data) return;

        const subjectName = record
            ? (
                record.subjectName ||
                subjectSelect.querySelector(
                    `option[value="${CSS.escape(record.subjectId || "")}"]`
                )?.textContent ||
                record.subjectId ||
                ""
            )
            : subjectSelect.selectedOptions[0]?.textContent || "";

        previewMeta.innerHTML = `
            <div><span>Sinh viên</span><strong>${escapeHTML(studentName)}</strong></div>
            <div><span>Lớp</span><strong>${escapeHTML(studentClassName)}</strong></div>
            <div><span>Môn học</span><strong>${escapeHTML(subjectName)}</strong></div>
            <div><span>Ngày thực hành</span><strong>${escapeHTML(formatDate(data.date))}</strong></div>
            <div class="sv-report-preview-title"><span>Tên báo cáo</span><strong>${escapeHTML(data.title)}</strong></div>
        `;

	
previewContent.innerHTML = `
    ${sanitizeHTML(data.contentHtml || "")}
    ${renderPreviewMedia(data)}
`;


        previewModal.hidden = false;
        document.body.classList.add("sv-report-modal-open");
    }


    function closePreview() {
        previewModal.hidden = true;
        document.body.classList.remove("sv-report-modal-open");
    }


    async function loadReports() {
        const path = `Hanhchinhsv/baocao/${studentUid}`;
        const snapshot = await get(ref(db, path));

        if (destroyed) return;

        reportCache = snapshot.exists() ? snapshot.val() || {} : {};
        renderList();
    }


    async function saveReport(event) {
        event.preventDefault();

        if (destroyed || uploadingImage) return;

        const data = getFormData();
        if (!data) return;

        submitButton.disabled = true;

        try {
            const now = Date.now();

            if (editingId) {
                const oldRecord = reportCache[editingId] || {};

                await update(
                    ref(db, `Hanhchinhsv/baocao/${studentUid}/${editingId}`),
                    {
                        ...data,
                        createdAt: oldRecord.createdAt || now,
                        updatedAt: now
                    }
                );

                showMessage("Đã lưu thay đổi báo cáo.");
            } else {
                const newRef = push(
                    ref(db, `Hanhchinhsv/baocao/${studentUid}`)
                );

                await set(newRef, {
                    ...data,
                    createdAt: now,
                    updatedAt: now
                });

                showMessage("Đã thêm báo cáo thành công.");
            }

            clearForm();
            await loadReports();

        } catch (error) {
            console.error("Lỗi lưu báo cáo thực tập:", error);

            showMessage(
                error.code === "PERMISSION_DENIED"
                    ? "Firebase từ chối quyền lưu báo cáo. Vui lòng kiểm tra Rules của nhánh Hanhchinhsv/baocao."
                    : error.message || "Không thể lưu báo cáo.",
                "error"
            );
        } finally {
            submitButton.disabled = false;
        }
    }


    async function deleteReport(id, record) {
        const confirmed = window.confirm(
            `Bạn có chắc muốn xóa báo cáo "${record.title || ""}" không?`
        );

        if (!confirmed) return;

        try {
            await remove(
                ref(db, `Hanhchinhsv/baocao/${studentUid}/${id}`)
            );

            // Không tự xóa ảnh Google Drive khi xóa báo cáo.
            // Việc giữ ảnh tránh xóa nhầm tài nguyên đang được dùng ở nơi khác.

            if (editingId === id) {
                clearForm();
            }

            await loadReports();
            showMessage("Đã xóa báo cáo.");

        } catch (error) {
            console.error("Lỗi xóa báo cáo:", error);
            showMessage(
                "Không thể xóa báo cáo. Vui lòng kiểm tra quyền Firebase.",
                "error"
            );
        }
    }


// =====================================================
// MEDIA LINK EVENTS
// =====================================================

listen(root, "click", event => {

    // Thêm link
    const addButton = event.target.closest(
        "[data-report-media-add]"
    );

    if (addButton && root.contains(addButton)) {
        addMediaLink(
            addButton.dataset.reportMediaAdd
        );

        return;
    }

    // Xóa link
    const removeButton = event.target.closest(
        "[data-report-media-remove]"
    );

    if (removeButton && root.contains(removeButton)) {
        const type = removeButton.dataset.reportMediaRemove;
        const index = Number(removeButton.dataset.index);

        if (
            mediaLinks[type] &&
            Number.isInteger(index) &&
            index >= 0 &&
            index < mediaLinks[type].length
        ) {
            mediaLinks[type].splice(index, 1);

            renderMediaGroup(type);
        }
    }
});


// Nhấn Enter để thêm link
["mp3", "mp4", "youtube"].forEach(type => {

    const input = $(
        `[data-report-media-input="${type}"]`
    );

    listen(input, "keydown", event => {

        if (event.key === "Enter") {
            event.preventDefault();

            addMediaLink(type);
        }
    });
});

    // =====================================================
    // EDITOR EVENTS
    // =====================================================

    listen(editor, "keyup", saveEditorSelection);
    listen(editor, "mouseup", saveEditorSelection);
    listen(editor, "input", saveEditorSelection);
    listen(editor, "focus", saveEditorSelection);

    root.querySelectorAll("[data-report-command]").forEach(button => {
        listen(button, "mousedown", event => event.preventDefault());

        listen(button, "click", () => {
            restoreEditorSelection();

            document.execCommand(
                button.dataset.reportCommand,
                false,
                null
            );

            saveEditorSelection();
        });
    });

    listen($("[data-report-format]"), "change", event => {
        restoreEditorSelection();

        document.execCommand(
            "formatBlock",
            false,
            event.target.value
        );

        saveEditorSelection();
    });

    listen($("[data-report-color]"), "input", event => {
        restoreEditorSelection();

        document.execCommand(
            "foreColor",
            false,
            event.target.value
        );

        saveEditorSelection();
    });

    listen($("[data-report-insert-image]"), "click", () => {
        saveEditorSelection();
        imageInput.click();
    });

    listen(imageInput, "change", async () => {
        const file = imageInput.files?.[0];
        if (file) await uploadAndInsertImage(file);
    });

    listen($("[data-report-insert-link]"), "click", openLinkDialog);

    listen($("[data-report-link-insert]"), "click", insertLinkIntoEditor);

    listen(linkUrlInput, "keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            insertLinkIntoEditor();
        }
    });

    root.querySelectorAll("[data-report-dialog-close]").forEach(button => {
        listen(button, "click", closeLinkDialog);
    });


    // =====================================================
    // FORM EVENTS
    // =====================================================

    listen(form, "submit", saveReport);

    listen(cancelButton, "click", () => {
        clearForm();
        showMessage("Đã hủy chỉnh sửa. Biểu mẫu trở về chế độ thêm mới.");
    });

    listen($("[data-report-preview]"), "click", () => {
        openPreview();
    });

    root.querySelectorAll("[data-report-preview-close]").forEach(button => {
        listen(button, "click", closePreview);
    });

    listen(document, "keydown", event => {
        if (event.key === "Escape") {
            if (!linkDialog.hidden) closeLinkDialog();
            if (!previewModal.hidden) closePreview();
        }
    });


    // =====================================================
    // INIT
    // =====================================================

    try {
        const user = await waitForUser();

        if (destroyed) return () => {};

        if (!user) {
            throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
        }

        studentUid = user.uid;

        await Promise.all([
            loadStudentProfile(),
            loadCatalog()
        ]);

        if (destroyed) return () => {};

        await loadReports();

    } catch (error) {
        console.error("Lỗi khởi tạo Báo cáo thực tập:", error);

        showMessage(
            error.message || "Không thể tải dữ liệu Báo cáo thực tập.",
            "error"
        );

        list.innerHTML = `
            <div class="sv-report-empty">
                <span>⚠️</span>
                <strong>Không thể tải dữ liệu.</strong>
                <p>Vui lòng tải lại tab hoặc đăng nhập lại.</p>
            </div>
        `;
    }


    return () => {
        destroyed = true;
        controller.abort();
        document.body.classList.remove("sv-report-modal-open");
    };
}