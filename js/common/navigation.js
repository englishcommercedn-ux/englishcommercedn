export function initNavigation() {
    const buttons = document.querySelectorAll("[data-mobile-view]");
    const mobileQuery = window.matchMedia("(max-width: 700px)");
    const panelNames = ["teacher", "student"];

    const setActiveButton = (view) => {
        buttons.forEach((item) => {
            const active = item.dataset.mobileView === view;
            item.classList.toggle("is-active", active);

            if (active) {
                item.setAttribute("aria-current", "page");
            } else {
                item.removeAttribute("aria-current");
            }
        });
    };

    const closeModal = () => {
        document.body.dataset.mobileView = "home";
        document.body.style.overflow = "";
        setActiveButton("home");

        document.querySelectorAll("[data-panel-toggle]").forEach((toggle) => {
            toggle.setAttribute("aria-expanded", "false");
        });
    };

    const openModal = (view) => {
        if (!panelNames.includes(view)) return;

        document.body.dataset.mobileView = view;
        document.body.style.overflow = "hidden";
        setActiveButton(view);

        const panel = document.querySelector(`.${view}-panel`);
        panel?.classList.remove("is-collapsed");

        document.querySelectorAll("[data-panel-toggle]").forEach((toggle) => {
            const isCurrent = toggle.dataset.panelToggle === view;
            toggle.setAttribute("aria-expanded", String(isCurrent));
        });
    };

    buttons.forEach((button) => {
        button.addEventListener("click", () => {
            const view = button.dataset.mobileView;

            if (!mobileQuery.matches) {
                document.body.dataset.mobileView = view;
                setActiveButton(view);
                return;
            }

            if (view === "home") {
                closeModal();
            } else if (view === "teacher" || view === "student") {
                openModal(view);
            }
        });
    });

    // Mặc định Home trên điện thoại; desktop giữ nguyên bố cục cũ.
    if (mobileQuery.matches) {
        closeModal();
    }

    // Nút × trên panel đóng modal trên Mobile; Desktop giữ hành vi thu gọn cũ.
    document.querySelectorAll("[data-panel-toggle]").forEach((button) => {
        button.addEventListener("click", () => {
            if (mobileQuery.matches) {
                closeModal();
                return;
            }

            const panel = button.closest(".side-panel");
            if (!panel) return;

            const collapsed = panel.classList.toggle("is-collapsed");
            button.setAttribute("aria-expanded", String(!collapsed));

            const role = button.dataset.panelToggle;
            button.setAttribute(
                "aria-label",
                collapsed
                    ? `Mở khu vực ${role === "teacher" ? "giáo viên" : "sinh viên"}`
                    : `Thu gọn khu vực ${role === "teacher" ? "giáo viên" : "sinh viên"}`
            );
        });
    });

    // Chọn một chức năng trong menu: để handler gốc chạy trước, sau đó đóng modal.
    document.querySelectorAll(".teacher-panel .side-nav a, .student-panel .side-nav a").forEach((link) => {
        link.addEventListener("click", () => {
            if (mobileQuery.matches) closeModal();
        });
    });

    // Đóng bằng phím Escape hoặc khi chạm vùng nền bên ngoài modal.
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && mobileQuery.matches) {
            const view = document.body.dataset.mobileView;
            if (panelNames.includes(view)) closeModal();
        }
    });

    document.addEventListener("click", (event) => {
        if (!mobileQuery.matches) return;
        const view = document.body.dataset.mobileView;
        if (!panelNames.includes(view)) return;

        const panel = document.querySelector(`.${view}-panel`);
        if (panel?.contains(event.target)) return;
        if (event.target.closest(".mobile-bottom-nav")) return;
        closeModal();
    });

    mobileQuery.addEventListener?.("change", (event) => {
        if (!event.matches) {
            document.body.style.overflow = "";
            document.body.dataset.mobileView = "home";
        } else {
            closeModal();
        }
    });
}
