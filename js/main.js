
let mainElement = null;
let backgroundLayers = [];
let delayTimer = null;
let slideTimer = null;
let currentImage = 0;
let activeLayer = 0;

const BACKGROUND_IMAGES = [
    "/store/anh1.png",
    "/store/anh2.png",
    "/store/anh3.png",
    "/store/anh4.png",
    "/store/anh5.png"
];

const START_DELAY = 10000; // Chờ 10 giây
const SLIDE_INTERVAL = 7000; // Mỗi ảnh 7 giây

export function initMain() {
    const main = document.querySelector(".center-stage");

    if (!main) return;

    mainElement = main;

    const hero = main.querySelector(".hero-slider");

    if (!hero) return;

    // Tránh tạo lớp hình nền trùng lặp nếu module được khởi tạo lại.
    backgroundLayers = Array.from(
        hero.querySelectorAll(".main-bg-layer")
    );

    if (backgroundLayers.length === 0) {
        backgroundLayers = [0, 1].map(() => {
            const layer = document.createElement("div");
            layer.className = "main-bg-layer";
            hero.prepend(layer);
            return layer;
        });
    }

    // Main mặc định khi vừa tải website.
    setMainDefaultView(true);
}

function showNextBackground() {
    if (!mainElement) return;

    const hero = mainElement.querySelector(".hero-slider");

    if (!hero || !mainElement.classList.contains("is-default-view")) {
        return;
    }

    const nextLayer = activeLayer === 0 ? 1 : 0;

    currentImage = (currentImage + 1) % BACKGROUND_IMAGES.length;

    backgroundLayers[nextLayer].style.backgroundImage =
        `url("${BACKGROUND_IMAGES[currentImage]}")`;

    backgroundLayers[nextLayer].classList.add("is-visible");
    backgroundLayers[activeLayer].classList.remove("is-visible");

    activeLayer = nextLayer;
}

function startSlideshow() {
    stopSlideshow();

    if (!mainElement) return;

    mainElement.classList.add("is-default-view");

    currentImage = 0;
    activeLayer = 0;

    backgroundLayers.forEach(layer => {
        layer.classList.remove("is-visible");
        layer.style.backgroundImage = "none";
    });

    // Chờ 10 giây trước khi bắt đầu hiển thị ảnh đầu tiên.
    delayTimer = setTimeout(() => {
        if (!mainElement.classList.contains("is-default-view")) return;

        backgroundLayers[0].style.backgroundImage =
            `url("${BACKGROUND_IMAGES[0]}")`;

        backgroundLayers[0].classList.add("is-visible");

        // Sau đó cứ 7 giây chuyển sang ảnh tiếp theo.
        slideTimer = setInterval(showNextBackground, SLIDE_INTERVAL);

    }, START_DELAY);
}

function stopSlideshow() {
    clearTimeout(delayTimer);
    clearInterval(slideTimer);

    delayTimer = null;
    slideTimer = null;

    backgroundLayers.forEach(layer => {
        layer.classList.remove("is-visible");
    });
}

/**
 * true: Main mặc định, cho phép slideshow.
 * false: Main đang trình bày nội dung GV/SV, tắt hình nền.
 */
export function setMainDefaultView(isDefault = true) {
    if (!mainElement) return;

    if (isDefault) {
        startSlideshow();
    } else {
        mainElement.classList.remove("is-default-view");
        stopSlideshow();
    }
}
