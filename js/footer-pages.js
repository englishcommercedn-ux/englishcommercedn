const PAGE_FILES = {
    about: "about.html",
    privacy: "privacy.html",
    terms: "terms.html"
};

export function initFooterPages() {
    const stage = document.querySelector(".center-stage");
    const footer = document.querySelector(".site-footer");

    if (!stage || !footer || stage.dataset.footerPagesReady === "true") return;
    stage.dataset.footerPagesReady = "true";

    let savedContent = null;
    let activePage = null;
    let requestId = 0;

    function showHome() {
        requestId++;

        if (savedContent) {
            stage.replaceChildren(savedContent);
            savedContent = null;
        }

        activePage = null;

	delete stage.dataset.footerPage;
	stage.classList.remove("footer-info-active");

	stage.removeAttribute("aria-busy");
    	}

    async function openPage(pageKey) {
        const file = PAGE_FILES[pageKey];
        if (!file) return;

        const currentRequest = ++requestId;

        if (!savedContent) {
            savedContent = document.createDocumentFragment();
            while (stage.firstChild) {
                savedContent.appendChild(stage.firstChild);
            }
        }

        activePage = pageKey;
        stage.innerHTML = '<div class="footer-info-loading">Đang tải nội dung...</div>';
        stage.setAttribute("aria-busy", "true");

        try {
            const response = await fetch(new URL(file, document.baseURI), {
                cache: "no-cache"
            });

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const html = await response.text();

            if (currentRequest !== requestId) return;

            const parsed = new DOMParser().parseFromString(
    html,
    "text/html"
);

const page = parsed.querySelector(".footer-info-page");
const documentContent = parsed.querySelector("article.document");

if (page) {
    // Trang About Me đã có cấu trúc chuẩn
    stage.replaceChildren(
        document.importNode(page, true)
    );

} else if (documentContent) {
    // Chuyển Privacy / Terms về cấu trúc CSS chung

    const wrapper = document.createElement("section");
    wrapper.className = "footer-info-page";

    const hero = document.createElement("header");
    hero.className = "footer-info-hero";

    const body = document.createElement("div");
    body.className = "footer-info-body";

    const eyebrow = documentContent.querySelector(".eyebrow");
    const heading = documentContent.querySelector("h1");
    const updated = documentContent.querySelector(".updated");
    const intro = documentContent.querySelector(".intro");

    if (eyebrow) {
        const el = document.createElement("span");
        el.className = "footer-info-eyebrow";
        el.textContent = eyebrow.textContent;
        hero.appendChild(el);
    }

    if (heading) {
        const el = document.createElement("h2");
        el.textContent = heading.textContent;
        hero.appendChild(el);
    }

    if (updated) {
        const el = document.createElement("p");
        el.textContent = updated.textContent;
        hero.appendChild(el);
    }

    if (intro) {
        body.appendChild(
            document.importNode(intro, true)
        );
    }

    // Giữ nguyên các nội dung còn lại
    Array.from(documentContent.children).forEach(el => {
        if (
            el.matches(".eyebrow, h1, .updated, .intro")
        ) return;

        body.appendChild(
            document.importNode(el, true)
        );
    });

    // Nút quay lại trang chủ
    const back = document.createElement("button");
    back.type = "button";
    back.className = "footer-info-back";
    back.dataset.footerPageBack = "";
    back.textContent = "← Quay lại trang chủ";

    body.appendChild(back);

    wrapper.appendChild(hero);
    wrapper.appendChild(body);

    stage.replaceChildren(wrapper);

} else {
    throw new Error("File trang không có cấu trúc hợp lệ");
}

// Đánh dấu trang thông tin đang hiển thị
stage.dataset.footerPage = pageKey;
stage.classList.add("footer-info-active");

stage.removeAttribute("aria-busy");
stage.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (error) {
            if (currentRequest !== requestId) return;

            console.error(`[Footer pages] Không tải được ${file}:`, error);
            stage.innerHTML = `
                <div class="footer-info-error">
                    <h2>Không tải được nội dung</h2>
                    <p>Vui lòng kiểm tra file <strong>${file}</strong> đã được đặt ở thư mục gốc website chưa.</p>
                    <button type="button" class="footer-info-back" data-footer-page-back>
                        ← Quay lại trang chủ
                    </button>
                </div>
            `;
            stage.removeAttribute("aria-busy");
        }
    }

    footer.addEventListener("click", event => {
        const link = event.target.closest("[data-footer-page]");
        if (!link) return;

        const pageKey = link.dataset.footerPage;
        if (!PAGE_FILES[pageKey]) return;

        event.preventDefault();
        openPage(pageKey);
    });

    stage.addEventListener("click", event => {
        if (event.target.closest("[data-footer-page-back]")) {
            showHome();
        }
    });

    window.addEventListener("popstate", () => {
        if (activePage) showHome();
    });
}

initFooterPages();
