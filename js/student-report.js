import { auth, db } from "../scripts/firebaseConfig.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { setMainDefaultView } from "./main.js";

const MENU_SELECTOR = "[data-student-report-open]";
const VIEW_ID = "student-report-view";

let authPromise;
let cachedRecords = [];
let savedMainVisibility = null;

const ALLOWED_TAGS = new Set([
    "P", "DIV", "SPAN", "BR", "HR", "H1", "H2", "H3", "H4",
    "B", "STRONG", "I", "EM", "U", "S", "SUB", "SUP", "FONT", "MARK",
    "BLOCKQUOTE", "PRE", "CODE", "UL", "OL", "LI", "TABLE", "THEAD",
    "TBODY", "TFOOT", "TR", "TD", "TH", "CAPTION", "A", "IMG",
    "IFRAME", "FIGURE", "FIGCAPTION"
]);

const ALLOWED_STYLES = new Set([
    "font-family", "font-size", "font-weight", "font-style", "text-decoration",
    "text-align", "text-indent", "color", "background-color", "line-height",
    "margin", "margin-top", "margin-bottom", "margin-left", "margin-right",
    "padding", "padding-top", "padding-bottom", "padding-left", "padding-right",
    "border", "border-collapse", "border-spacing", "width", "height", "max-width",
    "min-width", "vertical-align", "white-space", "list-style-type"
]);

function waitForAuth() {
    if (auth.currentUser) return Promise.resolve(auth.currentUser);

    if (!authPromise) {
        authPromise = new Promise(resolve => {
            let unsubscribe = () => {};
            unsubscribe = onAuthStateChanged(auth, user => {
                unsubscribe();
                resolve(user || null);
            }, () => {
                unsubscribe();
                resolve(null);
            });
        });
    }

    return authPromise;
}

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
}

function safeURL(value) {
    const raw = String(value || "").trim();
    if (/^gdrive:\/\/(Teacher|Student|Admin)\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/i.test(raw)) return raw;
    try {
        const url = new URL(String(value || "").trim());
        return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch {
        return "";
    }
}

function isAllowedEmbedURL(value) {
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        return host === "drive.google.com" || host.endsWith(".drive.google.com") ||
            host === "docs.google.com" || host.endsWith(".docs.google.com") ||
            host === "youtube.com" || host === "www.youtube.com" ||
            host === "www.youtube-nocookie.com" || host === "youtu.be" ||
            host === "fliphtml5.com" || host.endsWith(".fliphtml5.com") ||
            host === "flipbookpdf.net" || host.endsWith(".flipbookpdf.net") ||
            host === "view.officeapps.live.com";
    } catch {
        return false;
    }
}

function sanitizeReportHTML(html) {
    const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
    doc.querySelectorAll("script,style,meta,link,object,embed,form,svg,math").forEach(node => node.remove());

    function clean(parent) {
        [...parent.childNodes].forEach(node => {
            if (node.nodeType === Node.COMMENT_NODE) {
                node.remove();
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;

            if (!ALLOWED_TAGS.has(node.tagName)) {
                clean(node);
                node.replaceWith(...node.childNodes);
                return;
            }

            [...node.attributes].forEach(attribute => {
                const name = attribute.name.toLowerCase();
                if (name.startsWith("on") || ["srcdoc", "contenteditable"].includes(name)) {
                    node.removeAttribute(attribute.name);
                } else if (name === "style") {
                    const styles = String(attribute.value).split(";").filter(rule => {
                        const colon = rule.indexOf(":");
                        if (colon < 1) return false;
                        const property = rule.slice(0, colon).trim().toLowerCase();
                        const value = rule.slice(colon + 1).trim();
                        return ALLOWED_STYLES.has(property) && !/url\s*\(|expression\s*\(|javascript:|@import/i.test(value);
                    });
                    if (styles.length) node.setAttribute("style", styles.join(";"));
                    else node.removeAttribute("style");
                } else if (name === "href" || name === "src") {
                    const url = safeURL(attribute.value);
                    if (!url) node.removeAttribute(attribute.name);
                    else node.setAttribute(name, url);
                } else if (!["alt", "title", "width", "height", "colspan", "rowspan", "align", "target", "rel", "loading", "allow", "allowfullscreen", "frameborder", "data-drive-file-ref"].includes(name)) {
                    node.removeAttribute(attribute.name);
                }
            });

            if (node.tagName === "IFRAME") {
                const src = safeURL(node.getAttribute("src"));
                if (!src || !isAllowedEmbedURL(src)) {
                    node.remove();
                    return;
                }
                node.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-forms");
                node.setAttribute("loading", "lazy");
                node.setAttribute("allowfullscreen", "");
                node.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
            }
            if (node.tagName === "A") {
                node.setAttribute("rel", "noopener noreferrer");
                if (node.getAttribute("target") === "_blank") node.setAttribute("target", "_blank");
            }
            clean(node);
        });
    }

    clean(doc.body);
    return doc.body.innerHTML;
}

function normalizeLinks(value) {
    if (!value) return [];
    return (Array.isArray(value) ? value : [value])
        .filter(item => typeof item === "string" && item.trim())
        .map(item => item.trim());
}

function formatDate(value) {
    if (!value) return "";
    const parts = String(value).split("-");
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : String(value);
}

function ensureStyles() {
    if (document.getElementById("student-report-style")) return;
    const style = document.createElement("style");
    style.id = "student-report-style";
    style.textContent = `
      #${VIEW_ID}{width:100%;min-width:0;color:#172536;font-family:inherit}
      #${VIEW_ID} .sr-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding:8px 2px 20px;border-bottom:1px solid #e4ecf3}
      #${VIEW_ID} .sr-kicker{display:block;color:#e97819;font-size:10px;font-weight:800;letter-spacing:.14em;margin-bottom:6px}
      #${VIEW_ID} h2{margin:0;color:#063d78;font-size:clamp(20px,2.5vw,28px)}
      #${VIEW_ID} .sr-subtitle{margin:7px 0 0;color:#718496;font-size:12px}
      #${VIEW_ID} button{font:inherit;cursor:pointer}
      #${VIEW_ID} .sr-home,#${VIEW_ID} .sr-back{border:1px solid #b8d6ea;border-radius:8px;background:#fff;color:#0756a5;padding:9px 13px;font-weight:700;white-space:nowrap}
      #${VIEW_ID} .sr-list{display:grid;gap:12px;margin-top:20px}
      #${VIEW_ID} .sr-card{width:100%;display:flex;align-items:center;gap:14px;text-align:left;padding:16px;border:1px solid #e4ecf3;border-radius:12px;background:#fff;box-shadow:0 5px 16px rgba(13,58,98,.05);color:inherit}
      #${VIEW_ID} .sr-card:hover{border-color:#8bc7e8;background:#f8fcff}
      #${VIEW_ID} .sr-number{flex:0 0 42px;width:42px;height:42px;display:grid;place-items:center;border-radius:10px;background:#fff2e4;color:#c96b13;font-weight:800}
      #${VIEW_ID} .sr-card-main{min-width:0;flex:1}
      #${VIEW_ID} .sr-tags{display:flex;flex-wrap:wrap;gap:7px 14px;color:#6b7b8d;font-size:11px;margin-bottom:6px}
      #${VIEW_ID} .sr-card strong{display:block;color:#063d78;font-size:14px}
      #${VIEW_ID} .sr-card p{margin:6px 0 0;color:#718496;font-size:12px;line-height:1.55;overflow-wrap:anywhere}
      #${VIEW_ID} .sr-arrow{font-size:25px;color:#38a9e8}
      #${VIEW_ID} .sr-message{margin:20px 0;padding:22px;border:1px dashed #cbd9e5;border-radius:12px;text-align:center;color:#6b7b8d;background:#fbfdff}
      #${VIEW_ID} .sr-message.error{color:#b42318;background:#fff8f7;border-color:#f1b8b3}
      #${VIEW_ID} .sr-back{margin:18px 0}
      #${VIEW_ID} .sr-meta{display:flex;flex-wrap:wrap;gap:8px 18px;margin:16px 0;color:#6b7b8d;font-size:12px}
      #${VIEW_ID} .sr-article{overflow-wrap:anywhere;line-height:1.7;background:#fff;border:1px solid #e4ecf3;border-radius:12px;padding:clamp(14px,2vw,24px);min-height:120px}
      #${VIEW_ID} .sr-article img{max-width:100%;height:auto}
      #${VIEW_ID} .sr-article iframe{width:100%;min-height:360px;border:0;border-radius:8px}
      #${VIEW_ID} .sr-article table{max-width:100%;border-collapse:collapse}
      #${VIEW_ID} .sr-article td,#${VIEW_ID} .sr-article th{border:1px solid #cbd5e1;padding:6px}
      #${VIEW_ID} .sr-media{margin:18px 0;padding:15px;border:1px solid #e4ecf3;border-radius:12px;background:#f8fbfe}
      #${VIEW_ID} .sr-media h3{margin:0 0 12px;color:#063d78;font-size:14px}
      #${VIEW_ID} .sr-media-item{margin:12px 0}
      #${VIEW_ID} .sr-media-item iframe,#${VIEW_ID} .sr-media-item video{width:100%;max-width:100%;min-height:260px;border:0;border-radius:8px}
      #${VIEW_ID} .sr-media-item audio{width:100%}
      @media(max-width:600px){#${VIEW_ID} .sr-head{flex-direction:column}#${VIEW_ID} .sr-card{padding:12px}#${VIEW_ID} .sr-article iframe{min-height:240px}}
/* MEDIA THỰC HÀNH – CỘT MENU SINH VIÊN */
.student-report-media {
    display: block;
    margin: 18px 8px 12px;
    padding: 14px 12px;
    border: 1px solid #b9d9f2;
    border-left: 4px solid #1684cc;
    border-radius: 10px;
    background: #edf6ff;
    box-shadow: 0 3px 10px rgba(20, 91, 145, .08);
}

.student-report-media[hidden] {
    display: none !important;
}

.student-report-media h3 {
    margin: 0 0 15px;
    color: #07528e;
    font-size: 13px;
    font-weight: 800;
    letter-spacing: .06em;
    padding-bottom: 9px;
    border-bottom: 1px solid #c9dfef;
}

.student-report-media-group {
    margin-bottom: 13px;
}

.student-report-media-group strong {
    display: block;
    margin-bottom: 7px;
    color: #174d78;
    font-size: 12px;
    font-weight: 800;
}

.student-report-media-link {
    display: block;
    width: 100%;
    padding: 8px 10px;
    margin: 5px 0;
    border: 1px solid #d3e5f3;
    border-radius: 7px;
    background: #ffffff;
    color: #075ca5;
    text-align: left;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    transition: all .2s ease;
}

.student-report-media-link:hover {
    background: #d8edff;
    border-color: #68afe0;
    color: #034477;
    transform: translateX(2px);
}

.student-report-media-link:active {
    background: #c4e4fb;
}

.student-report-media-empty {
    padding: 5px 8px;
    color: #8294a5;
    font-size: 11px;
    font-style: italic;
}

/* MEDIA PLAYER NỔI GÓC DƯỚI BÊN PHẢI */
#student-report-player{
    position:fixed;
    right:22px;
    bottom:20px;
    z-index:99999;
    width:min(440px,calc(100vw - 30px));
    background:#102b46;
    color:#fff;
    border:1px solid #4380ad;
    border-radius:12px;
    box-shadow:0 12px 40px rgba(0,0,0,.35);
    overflow:hidden;
}

#student-report-player[hidden]{
    display:none !important;
}

#student-report-player .sr-player-header{
    display:flex;
    align-items:center;
    justify-content:space-between;
    gap:10px;
    padding:10px 12px;
    background:#073e70;
}

#student-report-player .sr-player-title{
    min-width:0;
    overflow:hidden;
    text-overflow:ellipsis;
    white-space:nowrap;
    font-size:12px;
    font-weight:700;
}

#student-report-player .sr-player-controls{
    display:flex;
    gap:5px;
    flex-shrink:0;
}

#student-report-player .sr-player-controls button{
    width:29px;
    height:27px;
    border:0;
    border-radius:5px;
    background:rgba(255,255,255,.14);
    color:#fff;
    font-size:17px;
    cursor:pointer;
}

#student-report-player .sr-player-controls button:hover{
    background:#e58b32;
}

#student-report-player .sr-player-body{
    padding:12px;
    background:#102b46;
}

#student-report-player .sr-player-body audio{
    width:100%;
}

#student-report-player .sr-player-body video,
#student-report-player .sr-player-body iframe{
    display:block;
    width:100%;
    height:245px;
    border:0;
    border-radius:7px;
    background:#000;
}

#student-report-player.is-minimized .sr-player-body{
    display:none;
}

#student-report-player.is-expanded{
    width:min(850px,calc(100vw - 30px));
    right:15px;
    bottom:15px;
}

#student-report-player.is-expanded .sr-player-body video,
#student-report-player.is-expanded .sr-player-body iframe{
    height:min(65vh,520px);
}

@media(max-width:600px){
    #student-report-player{
        right:10px;
        bottom:10px;
    }
}
    `;
    document.head.appendChild(style);
}

function ensureView() {
    const main = document.querySelector(".center-stage");
    if (!main) return null;
    let view = document.getElementById(VIEW_ID);
    if (!view) {
        view = document.createElement("section");
        view.id = VIEW_ID;
        view.hidden = true;
        main.appendChild(view);
    }
    return view;
}

function setViewVisible(visible) {
    const main = document.querySelector(".center-stage");
    const view = ensureView();
    if (!main || !view) return;

    const mainItems = [
        main.querySelector(".stage-heading"),
        main.querySelector(".hero-slider"),
        main.querySelector(".welcome-card")
    ].filter(Boolean);

    if (visible) {
        if (!savedMainVisibility) {
            savedMainVisibility = mainItems.map(element => ({ element, hidden: element.hidden }));
        }
        mainItems.forEach(element => { element.hidden = true; });
        setMainDefaultView(false);
        view.hidden = false;
        main.classList.add("is-student-report-view");
    } else {
        view.hidden = true;
        view.replaceChildren();
        main.classList.remove("is-student-report-view");
        if (savedMainVisibility) {
            savedMainVisibility.forEach(({ element, hidden }) => {
                if (element.isConnected) element.hidden = hidden;
            });
            savedMainVisibility = null;
        }
        setMainDefaultView(true);
    }
}

function renderHeader(view, subtitle = "") {
    view.innerHTML = `
      <header class="sr-head">
        <div><span class="sr-kicker">ENGLISHCOMMERCE</span><h2>BÁO CÁO THỰC HÀNH</h2><p class="sr-subtitle">${escapeHTML(subtitle)}</p></div>
        <button type="button" class="sr-home" data-report-home>← Home</button>
      </header>`;
}

async function loadReportsForCurrentStudent() {
    const user = await waitForAuth();
    if (!user) throw new Error("Vui lòng đăng nhập tài khoản sinh viên.");

    const accountSnapshot = await get(ref(db, `users/student/${user.uid}`));
    if (!accountSnapshot.exists()) throw new Error("Không tìm thấy tài khoản sinh viên.");
    const account = accountSnapshot.val() || {};

    if (account.role !== "student" || account.status !== "active") {
        throw new Error("Tài khoản sinh viên không hợp lệ hoặc chưa được kích hoạt.");
    }

    const profileSnapshot = await get(ref(db, `student/${user.uid}/profile`));
    if (!profileSnapshot.exists()) throw new Error("Không tìm thấy hồ sơ sinh viên.");
    const profile = profileSnapshot.val() || {};

    const reportsSnapshot = await get(ref(db, `Hanhchinhsv/baocao/${user.uid}`));
    const data = reportsSnapshot.exists() ? reportsSnapshot.val() || {} : {};

    cachedRecords = Object.entries(data)
        .filter(([, record]) => record && typeof record === "object" &&
            (!record.studentId || record.studentId === user.uid))
        .map(([id, record]) => ({ id, ...record }))
        .sort((a, b) =>
            Number(b.updatedAt || b.createdAt || 0) -
            Number(a.updatedAt || a.createdAt || 0)
        );

    return { profile, uid: user.uid };
}

function getMediaItems(record) {
    return [
        ...normalizeLinks(record.mp3Links).map(url => ({
            type: "mp3", url, label: "MP3"
        })),
        ...normalizeLinks(record.mp4Links).map(url => ({
            type: "mp4", url, label: "MP4"
        })),
        ...normalizeLinks(record.youtubeLinks).map(url => ({
            type: "youtube", url, label: "YouTube"
        }))
    ];
}

function ensureStudentMediaSidebar() {
    const studentNav = document.querySelector(".student-nav");
    if (!studentNav) return null;

    let panel = document.getElementById("student-report-media");

    if (!panel) {
        panel = document.createElement("section");
        panel.id = "student-report-media";
        panel.className = "student-report-media";
        panel.hidden = true;

        const studentPagesLink = studentNav.querySelector(
            '[data-page-role="student"]'
        );

        if (studentPagesLink) {
            studentPagesLink.insertAdjacentElement("afterend", panel);
        } else {
            studentNav.appendChild(panel);
        }
    }

    return panel;
}

function ensureStudentMediaPlayer() {
    let player = document.getElementById("student-report-player");
    if (player) return player;

    player = document.createElement("section");
    player.id = "student-report-player";
    player.hidden = true;

    player.innerHTML = `
        <div class="sr-player-header">
            <span class="sr-player-title">MEDIA THỰC HÀNH</span>

            <div class="sr-player-controls">
                <button type="button"
                        data-player-minimize
                        title="Thu nhỏ">−</button>

                <button type="button"
                        data-player-expand
                        title="Phóng to">□</button>

                <button type="button"
                        data-player-close
                        title="Đóng">×</button>
            </div>
        </div>

        <div class="sr-player-body"></div>
    `;

    document.body.appendChild(player);

    player.addEventListener("click", event => {
        if (event.target.closest("[data-player-minimize]")) {
            player.classList.toggle("is-minimized");
            return;
        }

        if (event.target.closest("[data-player-expand]")) {
            player.classList.toggle("is-expanded");
            return;
        }

        if (event.target.closest("[data-player-close]")) {
            closeStudentMediaPlayer();
        }
    });

    return player;
}

function closeStudentMediaPlayer() {
    const player = document.getElementById("student-report-player");
    if (!player) return;

    const body = player.querySelector(".sr-player-body");

    body.querySelectorAll("audio, video").forEach(media => {
        media.pause();
        media.removeAttribute("src");
        media.load();
    });

    body.querySelectorAll("iframe").forEach(frame => {
        frame.src = "about:blank";
    });

    body.replaceChildren();

    player.hidden = true;
    player.classList.remove("is-minimized", "is-expanded");
}

function openStudentMediaPlayer(item, index) {
    const player = ensureStudentMediaPlayer();
    const body = player.querySelector(".sr-player-body");

    closeStudentMediaPlayer();

    player.querySelector(".sr-player-title").textContent =
        `${item.label} ${index + 1}`;

    const safe = safeURL(item.url);
    if (!safe) return;

    let element;

    if (item.type === "mp3" && /\.mp3(?:$|[?#])/i.test(safe)) {
        element = document.createElement("audio");
        element.src = safe;
        element.controls = true;
        element.autoplay = true;

    } else if (item.type === "mp4" && /\.mp4(?:$|[?#])/i.test(safe)) {
        element = document.createElement("video");
        element.src = safe;
        element.controls = true;
        element.autoplay = true;
        element.playsInline = true;

    } else {
        element = document.createElement("iframe");
        element.loading = "eager";
        element.allowFullscreen = true;
        element.referrerPolicy = "strict-origin-when-cross-origin";
        element.allow = "autoplay; fullscreen; picture-in-picture";

        if (item.type === "youtube") {
            try {
                const url = new URL(safe);

                let videoId = url.hostname.includes("youtu.be")
                    ? url.pathname.slice(1)
                    : url.searchParams.get("v");

                if (!videoId && url.pathname.startsWith("/embed/")) {
                    videoId = url.pathname.split("/")[2];
                }

                element.src = videoId
                    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`
                    : safe;

            } catch {
                element.src = safe;
            }

        } else {
            try {
                const url = new URL(safe);

                if (url.hostname.includes("drive.google.com")) {
                    const id =
                        url.pathname.match(/\/file\/d\/([^/]+)/)?.[1] ||
                        url.searchParams.get("id");

                    element.src = id
                        ? `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`
                        : safe;
                } else {
                    element.src = safe;
                }

            } catch {
                element.src = safe;
            }
        }

        element.setAttribute(
            "sandbox",
            "allow-scripts allow-same-origin allow-presentation allow-forms"
        );
    }

    body.appendChild(element);

    player.hidden = false;
    player.classList.remove("is-minimized", "is-expanded");
}

function renderStudentMediaSidebar(record) {
    const panel = ensureStudentMediaSidebar();
    if (!panel) return;

    closeStudentMediaPlayer();

    const items = getMediaItems(record);

    panel.replaceChildren();
    panel.hidden = false;

    const heading = document.createElement("h3");
    heading.textContent = "MEDIA THỰC HÀNH";
    panel.appendChild(heading);

    const groups = [
        { type: "mp3", label: "♫ MP3" },
        { type: "mp4", label: "▣ MP4" },
        { type: "youtube", label: "▶ YouTube" }
    ];

    groups.forEach(group => {
        const groupItems = items.filter(item => item.type === group.type);

        const section = document.createElement("div");
        section.className = "student-report-media-group";

        const title = document.createElement("strong");
        title.textContent = group.label;
        section.appendChild(title);

        if (!groupItems.length) {
            const empty = document.createElement("div");
            empty.className = "student-report-media-empty";
            empty.textContent = "Chưa có tài liệu.";
            section.appendChild(empty);
        } else {
            groupItems.forEach((item, index) => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "student-report-media-link";
                button.textContent = `${group.label.split(" ").slice(1).join(" ")} ${index + 1}`;

                button.addEventListener("click", () => {
                    openStudentMediaPlayer(item, index);
                });

                section.appendChild(button);
            });
        }

        panel.appendChild(section);
    });
}

function hideStudentMediaSidebar() {
    const panel = document.getElementById("student-report-media");
    if (panel) {
        panel.hidden = true;
        panel.replaceChildren();
    }

    closeStudentMediaPlayer();
}

function showList(view, profile) {
   hideStudentMediaSidebar();
    setViewVisible(true);
    renderHeader(
        view,
        `Danh sách báo cáo của ${profile.fullName || "sinh viên"}.`
    );

    if (!cachedRecords.length) {
        const empty = document.createElement("div");
        empty.className = "sr-message";
        empty.textContent = "Bạn chưa có báo cáo thực hành nào.";
        view.appendChild(empty);
        return;
    }

    const list = document.createElement("div");
    list.className = "sr-list";

    cachedRecords.forEach((record, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "sr-card";
        button.dataset.reportId = record.id;

        const contentText = String(record.contentHtml || "")
            .replace(/<[^>]*>/g, " ")
            .replace(/\s+/g, " ")
            .trim();

        button.innerHTML = `
          <span class="sr-number">${String(index + 1).padStart(2, "0")}</span>

          <span class="sr-card-main">
            <span class="sr-tags">
              <span>📚 ${escapeHTML(
                  record.subjectName ||
                  record.subjectId ||
                  "Chưa xác định môn học"
              )}</span>

              <span>📅 ${escapeHTML(formatDate(record.date))}</span>

              <span>🏫 ${escapeHTML(
                  record.className || profile.className || ""
              )}</span>
            </span>

            <strong>${escapeHTML(
                record.title || "Chưa có tên báo cáo"
            )}</strong>

            <p>${escapeHTML(contentText.slice(0, 180))}</p>
          </span>

          <span class="sr-arrow">›</span>
        `;

        list.appendChild(button);
    });

    view.appendChild(list);
}

function showRecord(view, record, profile) {
    setViewVisible(true);
    renderHeader(view, "Chi tiết báo cáo thực hành.");

    const back = document.createElement("button");
    back.type = "button";
    back.className = "sr-back";
    back.dataset.reportBack = "";
    back.textContent = "← Danh sách báo cáo";
    view.appendChild(back);

    const meta = document.createElement("div");
    meta.className = "sr-meta";

    [
        `Sinh viên: ${profile.fullName || ""}`,
        `Lớp: ${record.className || profile.className || ""}`,
        `Môn học: ${record.subjectName || ""}`,
        `Ngày thực hành: ${formatDate(record.date)}`
    ]
        .filter(value => !value.endsWith(": "))
        .forEach(value => {
            const span = document.createElement("span");
            span.textContent = value;
            meta.appendChild(span);
        });

    view.appendChild(meta);

    const title = document.createElement("h2");
    title.style.margin = "0 0 16px";
    title.textContent = record.title || "Nội dung báo cáo";
    view.appendChild(title);

    const article = document.createElement("article");
    article.className = "sr-article";
    article.innerHTML = sanitizeReportHTML(record.contentHtml || "");

    if (!article.innerHTML.trim()) {
        article.textContent = "Báo cáo chưa có nội dung.";
    }

    view.appendChild(article);

// Danh sách media chuyển sang cột menu sinh viên.
renderStudentMediaSidebar(record);

view.scrollIntoView({
    behavior: "smooth",
    block: "start"
});
}

function initStudentReport() {
    const menuLink = document.querySelector(MENU_SELECTOR);

    if (!menuLink) {
        console.warn(
            "[student-report] Không tìm thấy menu Báo cáo thực hành."
        );
        return;
    }

    const view = ensureView();

    if (!view) {
        console.warn(
            "[student-report] Không tìm thấy vùng .center-stage."
        );
        return;
    }

    ensureStyles();

    let currentProfile = null;
    let requestToken = 0;

    menuLink.addEventListener("click", async event => {
        event.preventDefault();

        const token = ++requestToken;

        menuLink.classList.add("active");

        view.hidden = false;
        setViewVisible(true);

        view.innerHTML = `
          <header class="sr-head">
            <div>
              <span class="sr-kicker">ENGLISHCOMMERCE</span>
              <h2>BÁO CÁO THỰC HÀNH</h2>
              <p class="sr-subtitle">Đang tải danh sách báo cáo...</p>
            </div>

            <button type="button" class="sr-home" data-report-home>
              ← Home
            </button>
          </header>

          <div class="sr-message">Đang tải dữ liệu...</div>
        `;

        try {
            const result = await loadReportsForCurrentStudent();

            if (token !== requestToken) return;

            currentProfile = result.profile;
            showList(view, currentProfile);

        } catch (error) {
            if (token !== requestToken) return;

            console.error(
                "[student-report] Lỗi tải báo cáo:",
                error
            );

            renderHeader(
                view,
                "Không thể tải danh sách báo cáo."
            );

            const message = document.createElement("div");
            message.className = "sr-message error";
            message.textContent =
                error.message || "Đã xảy ra lỗi khi tải báo cáo.";

            view.appendChild(message);
        }
    });

    view.addEventListener("click", event => {
        if (event.target.closest("[data-report-home]")) {
    requestToken++;
    hideStudentMediaSidebar();
    setViewVisible(false);
    menuLink.classList.remove("active");
    return;
}

        if (event.target.closest("[data-report-back]")) {
            showList(view, currentProfile || {});
            return;
        }

        const card = event.target.closest("[data-report-id]");

        if (card) {
            const record = cachedRecords.find(
                item => item.id === card.dataset.reportId
            );

            if (record) {
                showRecord(view, record, currentProfile || {});
            }
        }
    });
}

if (document.readyState === "loading") {
    document.addEventListener(
        "DOMContentLoaded",
        initStudentReport,
        { once: true }
    );
} else {
    initStudentReport();
}