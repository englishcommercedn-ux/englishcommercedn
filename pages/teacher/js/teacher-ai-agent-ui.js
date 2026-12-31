/* ENGLISHCOMMERCE - TEACHER AI AGENT UI SHELL
 * Giao diện dùng chung; sự kiện nhập được chuyển tiếp cho AI Core.
 */
const launcher = document.getElementById("teacherAIAgentLauncher");
const panel = document.getElementById("teacherAIAgentPanel");
const closeButton = document.getElementById("teacherAIAgentClose");
const minimizeButton = document.getElementById("teacherAIAgentMinimize");
const input = document.getElementById("teacherAIAgentInput");
const suggestions = document.querySelectorAll("[data-agent-prompt]");

if (launcher && panel) {

    // =========================================
    // AI AGENT - DRAGGABLE FLOATING BUTTON
    // =========================================

    let dragState = null;
    let suppressLauncherClick = false;

    launcher.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse" && event.button !== 0) {
            return;
        }

        const rect = launcher.getBoundingClientRect();

        dragState = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            startLeft: rect.left,
            startTop: rect.top,
            moved: false
        };

        launcher.setPointerCapture(event.pointerId);
    });

    launcher.addEventListener("pointermove", (event) => {
        if (!dragState || event.pointerId !== dragState.pointerId) {
            return;
        }

        const dx = event.clientX - dragState.startX;
        const dy = event.clientY - dragState.startY;

        // Chỉ xác định là kéo khi di chuyển đủ xa
        if (!dragState.moved && Math.hypot(dx, dy) < 5) {
            return;
        }

        dragState.moved = true;
        suppressLauncherClick = true;

        const rect = launcher.getBoundingClientRect();

        const maxLeft = window.innerWidth - rect.width;
        const maxTop = window.innerHeight - rect.height;

        const left = Math.max(
            0,
            Math.min(maxLeft, dragState.startLeft + dx)
        );

        const top = Math.max(
            0,
            Math.min(maxTop, dragState.startTop + dy)
        );

        // Chuyển từ vị trí cố định right/bottom sang left/top
        launcher.style.right = "auto";
        launcher.style.bottom = "auto";
        launcher.style.left = `${left}px`;
        launcher.style.top = `${top}px`;

        launcher.classList.add("ta-agent-dragging");
    });

    const finishAgentDrag = (event) => {
        if (!dragState || event.pointerId !== dragState.pointerId) {
            return;
        }

        const wasDragging = dragState.moved;

        dragState = null;
        launcher.classList.remove("ta-agent-dragging");

        if (wasDragging) {
            suppressLauncherClick = true;
        }
    };

    launcher.addEventListener("pointerup", finishAgentDrag);
    launcher.addEventListener("pointercancel", finishAgentDrag);

    // Ngăn click mở AI sau khi vừa kéo nút
    launcher.addEventListener("click", (event) => {
        if (suppressLauncherClick) {
            event.preventDefault();
            event.stopImmediatePropagation();
            suppressLauncherClick = false;
        }
    }, true);

    // =========================================
    // GIỮ NGUYÊN CHỨC NĂNG AI AGENT
    // =========================================

    const openPanel = () => {
        panel.hidden = false;
        launcher.hidden = true;
        launcher.setAttribute("aria-expanded", "true");
        window.setTimeout(() => input?.focus(), 0);
    };

    const hidePanel = () => {
        panel.hidden = true;
        launcher.hidden = false;
        launcher.setAttribute("aria-expanded", "false");
        launcher.focus();
    };

    launcher.addEventListener("click", openPanel);
    closeButton?.addEventListener("click", hidePanel);
    minimizeButton?.addEventListener("click", hidePanel);

    suggestions.forEach((button) => {
        button.addEventListener("click", () => {
            if (!input) return;
            input.value = button.dataset.agentPrompt || "";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
        });
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !panel.hidden) hidePanel();
    });
}
