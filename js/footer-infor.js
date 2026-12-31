
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { db } from "../scripts/firebaseConfig.js";
import { getGoogleDriveFileBlob } from "../scripts/googleDriveService.js";

// =====================================================
// FOOTER INFORMATION
// NEWS - EVENT - LIBRARY - CONNECT
// Dữ liệu công khai, không kiểm tra đăng nhập
// =====================================================

const DRIVE_ROLE = "Admin";
const DRIVE_CATEGORY = "Imagesadmin";

// Chỉ chấp nhận đường dẫn HTTP / HTTPS
function safeHttpUrl(value = "") {
    try {
        const url = new URL(String(value).trim());

        if (!["http:", "https:"].includes(url.protocol)) {
            return "";
        }

        return url.href;
    } catch {
        return "";
    }
}

// Lấy Google Drive File ID từ chuỗi gdrive://
function getDriveFileId(value = "") {
    const match = String(value)
        .trim()
        .match(/^gdrive:\/\/Admin\/Imagesadmin\/([^/?#]+)$/i);

    return match?.[1] || "";
}

// =====================================================
// KHỞI TẠO
// =====================================================

export function initFooterInfor() {

    const footerNav = document.querySelector(".footer-nav");

    if (!footerNav) return null;

    const wrappers = [
        ...footerNav.querySelectorAll("[data-footer-info-item]")
    ];

    if (!wrappers.length) return null;

    const panels = new Map();
    const imageUrls = new Map();

   // Theo dõi các mục đã tải và các yêu cầu đang thực hiện.
    const loadedPanels = new Set();
    const pendingLoads = new Map();
    let disposed = false;

    const state = {
    news: {},
    events: {},
    books: {},
    documents: {},
    categories: {}
};

// Danh sách liên kết Connect.
// Sau này muốn thêm link, chỉ cần thêm một phần tử vào mảng.
const connectLinks = [
    {
        title: "College of Commerce",
        url: "https://www.cdtm.edu.vn/"
    }
];

    // =================================================
    // CSS RIÊNG CHO FOOTER INFORMATION
    // =================================================

    const style = document.createElement("style");

    style.id = "footer-infor-styles";

    style.textContent = `
        .footer-nav [data-footer-info-item] {
            position: relative;
            display: inline-flex;
            flex-direction: column;
            align-items: flex-start;
        }

        .footer-nav [data-footer-info-toggle] {
            appearance: none;
            border: 0;
            padding: 8px 10px;
            color: inherit;
            background: transparent;
            font: inherit;
            cursor: pointer;
        }

        .footer-nav [data-footer-info-toggle]:hover,
        .footer-nav [data-footer-info-toggle][aria-expanded="true"] {
            text-decoration: underline;
        }

        .footer-info-panel {
            position: absolute;
            z-index: 1000;
            top: 100%;
            left: 0;
            width: min(340px, 86vw);
            max-height: min(65vh, 520px);
            overflow: auto;
            padding: 12px;
            border: 1px solid rgba(255,255,255,.18);
            border-radius: 10px;
            background: #102b49;
            color: #fff;
            box-shadow: 0 12px 28px rgba(0,0,0,.24);
        }

        .footer-info-panel[hidden] {
            display: none !important;
        }

        .footer-info-status {
            margin: 2px 0;
            color: #d8e7f7;
            font-size: .9rem;
        }

        .footer-info-list {
            display: grid;
            gap: 10px;
            margin: 0;
            padding: 0;
            list-style: none;
        }

        .footer-info-list a {
            color: #fff;
            text-decoration: none;
        }

        .footer-info-list a:hover {
            color: #ffbd59;
            text-decoration: underline;
        }

        .footer-info-section + .footer-info-section {
            margin-top: 14px;
            padding-top: 12px;
            border-top: 1px solid rgba(255,255,255,.2);
        }

        .footer-info-section h4 {
            margin: 0 0 9px;
            color: #ffbd59;
            font-size: .9rem;
        }

        .footer-info-event,
        .footer-info-book {
            display: flex;
            align-items: center;
            gap: 10px;
        }

        .footer-info-thumb {
            flex: 0 0 68px;
            width: 68px;
            height: 58px;
            object-fit: cover;
            border-radius: 6px;
            background: rgba(255,255,255,.12);
        }

        .footer-info-image-placeholder {
            flex: 0 0 68px;
            width: 68px;
            height: 58px;
            display: grid;
            place-items: center;
            border-radius: 6px;
            background: rgba(255,255,255,.12);
            color: #d8e7f7;
            font-size: .72rem;
            text-align: center;
        }

        .footer-info-name {
            min-width: 0;
            overflow-wrap: anywhere;
        }

        @media (max-width: 640px) {
            .footer-nav [data-footer-info-item] {
                width: 100%;
            }

            .footer-info-panel {
                position: static;
                width: min(100%, 420px);
                max-height: 55vh;
                margin: 4px 0 8px;
            }
        }
    `;

    document.head.appendChild(style);

    // =================================================
    // TẠO DANH SÁCH XỔ XUỐNG
    // =================================================

    function createPanel(wrapper, type) {

        const panel = document.createElement("div");

        panel.className = "footer-info-panel";
        panel.dataset.footerInfoPanel = type;
        panel.hidden = true;
        panel.setAttribute("aria-live", "polite");

        wrapper.appendChild(panel);

        panels.set(type, panel);

        return panel;
    }

    wrappers.forEach(wrapper => {

        const type = wrapper.dataset.footerInfoItem;

        const toggle = wrapper.querySelector(
            "[data-footer-info-toggle]"
        );

        const panel = createPanel(wrapper, type);

        toggle?.setAttribute("aria-expanded", "false");

        toggle?.addEventListener("click", event => {

            event.preventDefault();

            const shouldOpen = panel.hidden;

            // Chỉ mở một danh sách tại một thời điểm
            panels.forEach((otherPanel, otherType) => {

                otherPanel.hidden =
                    otherPanel !== panel || !shouldOpen;

                const otherToggle = footerNav.querySelector(
                    `[data-footer-info-item="${otherType}"] [data-footer-info-toggle]`
                );

                otherToggle?.setAttribute(
                    "aria-expanded",
                    String(otherPanel === panel && shouldOpen)
                );
            });
		// Chỉ đọc RTDB khi người dùng thực sự mở mục tương ứng.
		if (shouldOpen && type !== "connect") {
    		void loadPanelData(type);
		}
        });
    });

// =================================================
// CLICK RA NGOÀI FOOTER MENU -> ĐÓNG DANH SÁCH
// =================================================

function closeAllFooterPanels() {

    panels.forEach((panel, type) => {

        panel.hidden = true;

        const toggle = footerNav.querySelector(
            `[data-footer-info-item="${type}"] [data-footer-info-toggle]`
        );

        toggle?.setAttribute("aria-expanded", "false");
    });
}

function handleOutsideClick(event) {

    // Click bên trong Footer menu thì không đóng
    if (event.target.closest("[data-footer-info-item]")) {
        return;
    }

    closeAllFooterPanels();
}

document.addEventListener("click", handleOutsideClick);

    // =================================================
    // THÔNG BÁO
    // =================================================

    function addStatus(panel, message) {

        const p = document.createElement("p");

        p.className = "footer-info-status";
        p.textContent = message;

        panel.appendChild(p);
    }

    // =================================================
    // TẠO LIÊN KẾT AN TOÀN
    // =================================================

    function makeLink(title, rawUrl) {

        const url = safeHttpUrl(rawUrl);

        if (!url) {

            const span = document.createElement("span");

            span.textContent = title || "Chưa có tiêu đề";

            return span;
        }

        const link = document.createElement("a");

        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = title || url;

        return link;
    }

    // =================================================
    // TẢI ẢNH GOOGLE DRIVE
    // =================================================

    async function setDriveImage(img, storedValue) {

        const fileId = getDriveFileId(storedValue);

        // Trường hợp ảnh là URL HTTP / HTTPS
        if (!fileId) {

            const directUrl = safeHttpUrl(storedValue);

            if (directUrl) {
                img.src = directUrl;
            } else {
                img.hidden = true;
            }

            return;
        }

        try {

            let objectUrl = imageUrls.get(fileId);

            if (!objectUrl) {

                const blob = await getGoogleDriveFileBlob({
                    role: DRIVE_ROLE,
                    category: DRIVE_CATEGORY,
                    fileId,
                    disposition: "inline"
                });

                objectUrl = URL.createObjectURL(blob);

                imageUrls.set(fileId, objectUrl);
            }

            if (img.isConnected) {
                img.src = objectUrl;
            }

        } catch (error) {

            console.error(
                "Footer không tải được ảnh Google Drive:",
                fileId,
                error
            );

            if (img.isConnected) {
                img.hidden = true;
            }
        }
    }

    // =================================================
    // HIỂN THỊ ẢNH ĐẠI DIỆN
    // =================================================

    function appendImage(parent, storedValue, alt) {

        const value = String(storedValue || "").trim();

        if (!value) {

            const placeholder = document.createElement("span");

            placeholder.className = "footer-info-image-placeholder";
            placeholder.textContent = "Chưa có ảnh";

            parent.appendChild(placeholder);

            return;
        }

        const img = document.createElement("img");

        img.className = "footer-info-thumb";
        img.alt = alt || "Ảnh đại diện";
        img.loading = "lazy";

        img.addEventListener("error", () => {
            img.hidden = true;
        }, { once: true });

        parent.appendChild(img);

        void setDriveImage(img, value);
    }

// =================================================
// CONNECT
// =================================================

function renderConnect() {

    const panel = panels.get("connect");

    if (!panel) return;

    panel.replaceChildren();

    if (!connectLinks.length) {
        addStatus(panel, "Chưa có liên kết.");
        return;
    }

    const list = document.createElement("ul");
    list.className = "footer-info-list";

    connectLinks.forEach(item => {

        const li = document.createElement("li");

        li.appendChild(
            makeLink(item.title, item.url)
        );

        list.appendChild(li);
    });

    panel.appendChild(list);
}
renderConnect();

    // =================================================
    // 1. NEWS
    // Firebase: tintuc/thoisu
    // Fields: tieuDe, link
    // =================================================

    function renderNews() {

        const panel = panels.get("news");

        if (!panel) return;

        panel.replaceChildren();

        const entries = Object.values(state.news || {})
            .filter(item => item && typeof item === "object");

        if (!entries.length) {

            addStatus(panel, "Chưa có tin tức được đăng.");

            return;
        }

        const list = document.createElement("ul");

        list.className = "footer-info-list";

        entries.forEach(item => {

            const li = document.createElement("li");

            li.appendChild(
                makeLink(item.tieuDe, item.link)
            );

            list.appendChild(li);
        });

        panel.appendChild(list);
    }

    // =================================================
    // 2. EVENT
    // Firebase: tintuc/sukien
    // Fields: tieuDe, link, anhs[], anh
    // =================================================

    function renderEvents() {

        const panel = panels.get("event");

        if (!panel) return;

        panel.replaceChildren();

        const entries = Object.values(state.events || {})
            .filter(item => item && typeof item === "object");

        if (!entries.length) {

            addStatus(panel, "Chưa có sự kiện được đăng.");

            return;
        }

        const list = document.createElement("ul");

        list.className = "footer-info-list";

        entries.forEach(item => {

            const li = document.createElement("li");

            li.className = "footer-info-event";

            const images = Array.isArray(item.anhs)
                ? item.anhs
                : [];

            const firstImage = images.find(value =>
                value && value.anh
            );

            const image = firstImage?.anh || item.anh || "";

            appendImage(
                li,
                image,
                item.tieuDe || "Ảnh sự kiện"
            );

            li.appendChild(
                makeLink(item.tieuDe, item.link)
            );

            list.appendChild(li);
        });

        panel.appendChild(list);
    }

    // =================================================
    // 3. LIBRARY
    // =================================================

    function renderLibraryGroup(panel, title, records) {

        const section = document.createElement("section");

        section.className = "footer-info-section";

        const heading = document.createElement("h4");

        heading.textContent = title;

        section.appendChild(heading);

        const entries = Object.values(records || {})
            .filter(item => item && typeof item === "object");

        if (!entries.length) {

            addStatus(
                section,
                `Chưa có ${title.toLowerCase()} được đăng.`
            );

            panel.appendChild(section);

            return;
        }

        const list = document.createElement("ul");

        list.className = "footer-info-list";

        entries.forEach(item => {

            const li = document.createElement("li");

            li.className = "footer-info-book";

            // Ảnh bìa
            appendImage(
                li,
                item.anhBia,
                item.ten || title
            );

            // Tên sách / tài liệu
            const details = document.createElement("div");

            details.className = "footer-info-name";

            details.appendChild(
                makeLink(item.ten, item.link)
            );

            // Tên thể loại
            const categoryName =
                state.categories?.[item.theLoai]?.name;

            if (categoryName) {

                const small = document.createElement("small");

                small.style.display = "block";
                small.style.color = "#d8e7f7";
                small.textContent = categoryName;

                details.appendChild(small);
            }

            li.appendChild(details);

            list.appendChild(li);
        });

        section.appendChild(list);

        panel.appendChild(section);
    }

    function renderLibrary() {

        const panel = panels.get("library");

        if (!panel) return;

        panel.replaceChildren();

        renderLibraryGroup(
            panel,
            "SÁCH",
            state.books
        );

        renderLibraryGroup(
            panel,
            "TÀI LIỆU",
            state.documents
        );
    }

    	// =================================================
	// ĐỌC FIREBASE THEO NHU CẦU (ONE-TIME GET + CACHE)
	// =================================================

async function loadPanelData(type) {

    const panel = panels.get(type);

    if (!panel || disposed || loadedPanels.has(type)) {
        return;
    }

    // Tránh tạo hai lượt đọc nếu người dùng bấm liên tục.
    if (pendingLoads.has(type)) {
        return pendingLoads.get(type);
    }

    const task = (async () => {
        panel.replaceChildren();
        addStatus(panel, "Đang tải dữ liệu...");

        try {

            // 1. NEWS
            if (type === "news") {
                const snapshot = await get(
                    ref(db, "tintuc/thoisu")
                );

                if (disposed) return;
                state.news = snapshot.val() || {};
                loadedPanels.add(type);
                renderNews();
                return;
            }

            // 2. EVENT
            if (type === "event") {
                const snapshot = await get(
                    ref(db, "tintuc/sukien")
                );

                if (disposed) return;
                state.events = snapshot.val() || {};
                loadedPanels.add(type);
                renderEvents();
                return;
            }

            // 3. LIBRARY
            if (type === "library") {

                const [
                    booksSnapshot,
                    documentsSnapshot,
                    categoriesSnapshot
                ] = await Promise.all([
                    get(ref(db, "thuvien/sach")),
                    get(ref(db, "thuvien/tailieu")),
                    get(ref(db, "catalog/sachtailieu"))

                ]);

                if (disposed) return;
                state.books = booksSnapshot.val() || {};
                state.documents = documentsSnapshot.val() || {};
                state.categories = categoriesSnapshot.val() || {};
                loadedPanels.add(type);
                renderLibrary();
            }

        } catch (error) {

            console.error(
                `Footer không đọc được dữ liệu mục ${type}:`,
                error
            );

            if (!disposed && panel.isConnected) {

                const labels = {
                    news: "tin tức",
                    event: "sự kiện",
                    library: "thư viện"
                };

                panel.replaceChildren();
                addStatus(
                    panel,
                    `Không tải được ${labels[type] || "dữ liệu"}. Vui lòng thử mở lại.`
                );
            }

        } finally {
            pendingLoads.delete(type);
        }

    })();

    pendingLoads.set(type, task);
    return task;
}

   

    // =================================================
    // HÀM DỌN DẸP
    // =================================================

    return () => {
    disposed = true;
    document.removeEventListener("click", handleOutsideClick);
    imageUrls.forEach(url => {
            URL.revokeObjectURL(url);
        });
        imageUrls.clear();
        style.remove();
    };
}
