export function initNavigation() {
    const buttons = document.querySelectorAll("[data-mobile-view]");

    buttons.forEach((button) => {
        button.addEventListener("click", () => {
            const view = button.dataset.mobileView;

            document.body.dataset.mobileView = view;

            buttons.forEach((item) => {
                const active = item.dataset.mobileView === view;

                item.classList.toggle("is-active", active);

                if (active) {
                    item.setAttribute("aria-current", "page");
                } else {
                    item.removeAttribute("aria-current");
                }
            });

            // Khi chọn Teacher hoặc Student trên điện thoại,
            // tự mở khu vực tương ứng.
            if (view === "teacher" || view === "student") {
                const panel = document.querySelector(
                    `.${view}-panel`
                );

                panel?.classList.remove("is-collapsed");

                const toggle = panel?.querySelector("[data-panel-toggle]");

                if (toggle) {
                    toggle.setAttribute("aria-expanded", "true");
                }
            }
        });
    });

    // Mặc định mở Home trên điện thoại.
    if (window.matchMedia("(max-width: 700px)").matches) {
        document.body.dataset.mobileView = "home";
    }

    // Nút đóng/mở hai cột.
    document.querySelectorAll("[data-panel-toggle]").forEach((button) => {
        button.addEventListener("click", () => {
            const panel = button.closest(".side-panel");

            if (!panel) return;

            const collapsed = panel.classList.toggle("is-collapsed");

            button.setAttribute(
                "aria-expanded",
                String(!collapsed)
            );

            const role = button.dataset.panelToggle;

            button.setAttribute(
                "aria-label",
                collapsed
                    ? `Mở khu vực ${role === "teacher" ? "giáo viên" : "sinh viên"}`
                    : `Thu gọn khu vực ${role === "teacher" ? "giáo viên" : "sinh viên"}`
            );
        });
    });
}