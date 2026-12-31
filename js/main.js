
const MEDIA_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

const START_DELAY = 10000;
const IMAGE_DURATION = 7000;
const NEXT_ITEM_DELAY = 80;

let mainElement = null;
let heroElement = null;
let backgroundLayers = [];
let videoElements = [];
let activeVideoElement = null;
let indicatorsElement = null;
let captionElement = null;

let delayTimer = null;
let slideTimer = null;

let currentIndex = 0;
let activeLayer = 1;
let currentItemId = null;

let mediaItems = [];
let sequenceVersion = 0;

let mediaRequestVersion = 0;
let mediaListAbortController = null;
let mediaRefreshTimer = null;
let mediaListLoaded = false;

const MEDIA_REFRESH_INTERVAL = 60000;

let preparedVideo = null;
let pendingVideoRequest = null;

const videoCleanups = new WeakMap();

function publicMediaUrl(fileId) {
    return `${MEDIA_API}/site-media/file?fileId=${encodeURIComponent(fileId)}`;
}

function normalizeItems(value) {
    return Object.entries(value || {})
        .filter(([id, item]) =>
            Boolean(id) &&
            item &&
            item.active === true &&
            typeof item.fileId === "string" &&
            item.fileId.length > 0 &&
            ["image", "video"].includes(item.type)
        )
        .sort((a, b) =>
            Number(a[1].order || 0) - Number(b[1].order || 0) ||
            Number(a[1].createdAt || 0) - Number(b[1].createdAt || 0) ||
            a[0].localeCompare(b[0])
        )
        .map(([id, item]) => ({ id, ...item }));
}

function renderIndicators(activeIndex = -1) {
    if (indicatorsElement) {
        indicatorsElement.replaceChildren();

        mediaItems.forEach((item, index) => {
            const dot = document.createElement("span");
            dot.className = `indicator${index === activeIndex ? " selected" : ""}`;
            dot.setAttribute("aria-hidden", "true");
            indicatorsElement.append(dot);
        });

        indicatorsElement.setAttribute(
            "aria-label",
            `${mediaItems.length} nội dung trình chiếu`
        );
    }

    if (captionElement && activeIndex >= 0 && mediaItems[activeIndex]) {
        const item = mediaItems[activeIndex];
        const number = String(activeIndex + 1).padStart(2, "0");
        const total = String(mediaItems.length).padStart(2, "0");

        captionElement.textContent =
            `${number} / ${total} · ${item.type === "image" ? "BACKGROUND" : "ADVERTISEMENT"}`;
    } else if (captionElement) {
        captionElement.textContent = "ENGLISHCOMMERCE DN";
    }
}

function removeVideoListeners(video) {
    const cleanup = video && videoCleanups.get(video);
    if (typeof cleanup === "function") {
        cleanup();
        videoCleanups.delete(video);
    }
}

function resetVideoSource(video) {
    if (!video) return;

    removeVideoListeners(video);
    video.pause();
    video.classList.remove("is-visible");
    video.removeAttribute("src");
    video.load();
}

function clearPreparedVideo() {
    if (!preparedVideo) return;

    const video = preparedVideo.element;
    preparedVideo = null;

    if (video !== activeVideoElement) {
        resetVideoSource(video);
    }
}

function stopCurrentMedia() {
    clearTimeout(slideTimer);
    slideTimer = null;

    pendingVideoRequest = null;
    preparedVideo = null;

    videoElements.forEach(video => {
        resetVideoSource(video);
    });

    activeVideoElement = null;

    heroElement?.classList.remove("is-video-playing");

    backgroundLayers.forEach(layer => {
        layer.classList.remove("is-visible");
    });
}

function scheduleNext(version) {
    if (version !== sequenceVersion) return;

    clearTimeout(slideTimer);
    slideTimer = setTimeout(() => {
        playNextItem(version);
    }, NEXT_ITEM_DELAY);
}

function findNextVideo(fromIndex) {
    if (!mediaItems.length) return null;

    for (let offset = 0; offset < mediaItems.length; offset += 1) {
        const index = (fromIndex + offset) % mediaItems.length;
        const item = mediaItems[index];

        if (item?.type === "video") {
            return { item, index };
        }
    }

    return null;
}

function prepareUpcomingVideo(fromIndex, version) {
    if (version !== sequenceVersion || !videoElements.length) return;

    const next = findNextVideo(fromIndex);
    if (!next) {
        clearPreparedVideo();
        return;
    }

    const { item, index } = next;

    if (
        preparedVideo &&
        preparedVideo.itemId === item.id &&
        preparedVideo.version === version
    ) {
        return;
    }

    const standbyVideo = videoElements.find(video => video !== activeVideoElement);
    if (!standbyVideo) return;

    clearPreparedVideo();
    resetVideoSource(standbyVideo);

    const state = {
        element: standbyVideo,
        itemId: item.id,
        index,
        version,
        ready: false,
        failed: false
    };

    preparedVideo = state;

    standbyVideo.muted = true;
    standbyVideo.defaultMuted = true;
    standbyVideo.autoplay = false;
    standbyVideo.loop = false;
    standbyVideo.playsInline = true;
    standbyVideo.preload = "auto";
    standbyVideo.setAttribute("playsinline", "");
    standbyVideo.setAttribute("webkit-playsinline", "");

    const markReady = () => {
        if (
            preparedVideo !== state ||
            state.version !== sequenceVersion ||
            state.failed
        ) return;

        if (standbyVideo.readyState < 3) return;

        state.ready = true;
        removeVideoListeners(standbyVideo);

        if (
            pendingVideoRequest &&
            pendingVideoRequest.item.id === state.itemId &&
            pendingVideoRequest.version === state.version
        ) {
            const request = pendingVideoRequest;
            pendingVideoRequest = null;
            startPreparedVideo(state, request.item, request.index, request.version);
        }
    };

    const onError = () => {
        if (preparedVideo !== state) return;

        state.failed = true;
        removeVideoListeners(standbyVideo);
        preparedVideo = null;

        console.error(
            "Không tải trước được video quảng cáo:",
            item.id,
            standbyVideo.error
        );

        if (
            pendingVideoRequest &&
            pendingVideoRequest.item.id === state.itemId &&
            pendingVideoRequest.version === state.version
        ) {
            pendingVideoRequest = null;
            resetVideoSource(standbyVideo);
            loadVideoForPlayback(item, index, version, standbyVideo);
        } else {
            resetVideoSource(standbyVideo);
        }
    };

    standbyVideo.addEventListener("loadeddata", markReady);
    standbyVideo.addEventListener("canplay", markReady);
    standbyVideo.addEventListener("error", onError);

    videoCleanups.set(standbyVideo, () => {
        standbyVideo.removeEventListener("loadeddata", markReady);
        standbyVideo.removeEventListener("canplay", markReady);
        standbyVideo.removeEventListener("error", onError);
    });

    standbyVideo.src = publicMediaUrl(item.fileId);
    standbyVideo.load();

    if (standbyVideo.readyState >= 3) {
        markReady();
    }
}

function startPreparedVideo(state, item, index, version) {
    if (
        version !== sequenceVersion ||
        preparedVideo !== state ||
        !state.ready ||
        !mainElement?.classList.contains("is-default-view")
    ) return;

    const video = state.element;
    const previousVideo = activeVideoElement;

    if (previousVideo && previousVideo !== video) {
        previousVideo.pause();
        previousVideo.classList.remove("is-visible");
        removeVideoListeners(previousVideo);
    }

    activeVideoElement = video;
    preparedVideo = null;
    currentItemId = item.id;

    backgroundLayers.forEach(layer => {
        layer.classList.remove("is-visible");
    });

    heroElement?.classList.add("is-video-playing");
    video.classList.add("is-visible");
    renderIndicators(index);

    let finished = false;

    const finish = () => {
        if (finished || version !== sequenceVersion) return;
        finished = true;

        removeVideoListeners(video);
                video.pause();
        video.classList.remove("is-visible");

        // Khôi phục màn hình Main mặc định trong lúc chờ nội dung kế tiếp
        heroElement?.classList.remove("is-video-playing");
        renderIndicators(-1);
        scheduleNext(version);
    };

    const onEnded = () => finish();

    const onError = () => {
        console.error(
            "Lỗi trong khi phát video quảng cáo:",
            item.id,
            video.error
        );
        finish();
    };

    video.addEventListener("ended", onEnded);
    video.addEventListener("error", onError);

    videoCleanups.set(video, () => {
        video.removeEventListener("ended", onEnded);
        video.removeEventListener("error", onError);
    });

    video.muted = true;
    video.defaultMuted = true;
    video.autoplay = true;
    video.loop = false;
    video.playsInline = true;

    const playPromise = video.play();

    if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(error => {
            console.warn("Không thể tự phát video quảng cáo:", error);
            finish();
        });
    }

    prepareUpcomingVideo(currentIndex, version);
}

function loadVideoForPlayback(item, index, version, preferredVideo = null) {
    if (version !== sequenceVersion) return;

    const video = preferredVideo ||
        videoElements.find(element => element !== activeVideoElement);

    if (!video) {
        console.error("Không có thẻ video dự phòng để phát:", item.id);
        scheduleNext(version);
        return;
    }

    resetVideoSource(video);

    const state = {
        element: video,
        itemId: item.id,
        index,
        version,
        ready: false,
        failed: false
    };

    preparedVideo = state;
    pendingVideoRequest = { item, index, version };

    video.muted = true;
    video.defaultMuted = true;
    video.autoplay = false;
    video.loop = false;
    video.playsInline = true;
    video.preload = "auto";

    const markReady = () => {
        if (preparedVideo !== state || version !== sequenceVersion) return;
        if (video.readyState < 3) return;

        state.ready = true;
        removeVideoListeners(video);

        if (pendingVideoRequest?.item.id === item.id) {
            pendingVideoRequest = null;
            startPreparedVideo(state, item, index, version);
        }
    };

    const onError = () => {
        if (preparedVideo !== state) return;

        removeVideoListeners(video);
        preparedVideo = null;
        pendingVideoRequest = null;

        console.error("Không thể tải video quảng cáo:", item.id, video.error);
        scheduleNext(version);
    };

    video.addEventListener("loadeddata", markReady);
    video.addEventListener("canplay", markReady);
    video.addEventListener("error", onError);

    videoCleanups.set(video, () => {
        video.removeEventListener("loadeddata", markReady);
        video.removeEventListener("canplay", markReady);
        video.removeEventListener("error", onError);
    });

    video.src = publicMediaUrl(item.fileId);
    video.load();

    if (video.readyState >= 3) markReady();
}

function playVideo(item, index, version) {
    renderIndicators(index);

    if (
        preparedVideo &&
        preparedVideo.itemId === item.id &&
        preparedVideo.version === version
    ) {
        if (preparedVideo.ready) {
            startPreparedVideo(preparedVideo, item, index, version);
        } else {
            pendingVideoRequest = { item, index, version };
        }
        return;
    }

    loadVideoForPlayback(item, index, version);
}

function playImage(item, index, version) {
    if (activeVideoElement) {
        activeVideoElement.pause();
        activeVideoElement.classList.remove("is-visible");
        removeVideoListeners(activeVideoElement);
    }

    heroElement?.classList.remove("is-video-playing");

    const nextLayer = activeLayer === 0 ? 1 : 0;
    const imageUrl = publicMediaUrl(item.fileId);

    backgroundLayers[nextLayer].style.backgroundImage =
        `url("${imageUrl}")`;

    backgroundLayers[nextLayer].classList.add("is-visible");
    backgroundLayers[activeLayer].classList.remove("is-visible");

    activeLayer = nextLayer;
    currentItemId = item.id;

    renderIndicators(index);

    slideTimer = setTimeout(() => {
        playNextItem(version);
    }, IMAGE_DURATION);

    prepareUpcomingVideo(currentIndex, version);
}

function playNextItem(version = sequenceVersion) {
    if (version !== sequenceVersion) return;

    if (
        !mainElement ||
        !mainElement.classList.contains("is-default-view")
    ) return;

    clearTimeout(slideTimer);
    slideTimer = null;

    if (!mediaItems.length) {
        stopCurrentMedia();
        currentItemId = null;
        renderIndicators(-1);
        return;
    }

    if (currentIndex >= mediaItems.length) {
        currentIndex = 0;
    }

    const index = currentIndex;
    const item = mediaItems[index];

    currentIndex = (index + 1) % mediaItems.length;

    if (item.type === "image") {
        playImage(item, index, version);
    } else {
        playVideo(item, index, version);
    }
}

function startSlideshow() {
    stopSlideshow();

    if (!mainElement) return;

    mainElement.classList.add("is-default-view");

    currentIndex = 0;
    currentItemId = null;
    activeLayer = 1;

    backgroundLayers.forEach(layer => {
        layer.classList.remove("is-visible");
        layer.style.backgroundImage = "none";
    });

    renderIndicators(-1);

    const version = sequenceVersion;

    delayTimer = setTimeout(() => {
        if (version !== sequenceVersion) return;
        playNextItem(version);
    }, START_DELAY);
}

function stopSlideshow() {
    sequenceVersion += 1;

    clearTimeout(delayTimer);
    clearTimeout(slideTimer);

    delayTimer = null;
    slideTimer = null;

    stopCurrentMedia();
    currentItemId = null;
}


/**
 * Chỉ tải danh sách quảng cáo khi Index được hiển thị.
 * Worker ưu tiên metadata trong KV; trang GV/SV không gọi endpoint này.
 */
async function loadMediaForIndex() {
    const requestVersion = ++mediaRequestVersion;

    if (mediaListAbortController) {
        mediaListAbortController.abort();
    }

    const controller = new AbortController();
    mediaListAbortController = controller;

    try {
        const response = await fetch(`${MEDIA_API}/site-media/list`, {
            method: "GET",
            signal: controller.signal,
            cache: "no-store"
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const result = await response.json();

        if (
            requestVersion !== mediaRequestVersion ||
            !mainElement?.classList.contains("is-default-view")
        ) return;

        if (!result?.success) {
            throw new Error(
                result?.message || "Dữ liệu quảng cáo không hợp lệ."
            );
        }

        const nextItems = normalizeItems(result.items);

        const oldSignature = mediaItems
            .map(item =>
                `${item.id}:${item.order}:${item.type}:${item.fileId}:${item.active}`
            )
            .join("|");

        const newSignature = nextItems
            .map(item =>
                `${item.id}:${item.order}:${item.type}:${item.fileId}:${item.active}`
            )
            .join("|");

        if (mediaListLoaded && oldSignature === newSignature) return;

        const wasLoaded = mediaListLoaded;
        const currentId = currentItemId;

        mediaItems = nextItems;
        mediaListLoaded = true;

        renderIndicators(-1);

        if (!wasLoaded || !currentId) {
            currentIndex = 0;
            currentItemId = null;
            startSlideshow();
            return;
        }

        if (mediaItems.some(item => item.id === currentId)) {
            const currentPosition = mediaItems.findIndex(
                item => item.id === currentId
            );

            currentIndex = mediaItems.length
                ? (currentPosition + 1) % mediaItems.length
                : 0;

            clearPreparedVideo();
            prepareUpcomingVideo(currentIndex, sequenceVersion);
            return;
        }

        currentIndex = 0;
        stopCurrentMedia();
        currentItemId = null;
        playNextItem(sequenceVersion);

    } catch (error) {
        if (error?.name === "AbortError") return;
        if (requestVersion !== mediaRequestVersion) return;

        console.error(
            "Không thể tải danh sách Background & quảng cáo:",
            error
        );

        if (!mediaListLoaded) {
            mediaItems = [];
            renderIndicators(-1);
            stopCurrentMedia();
        }

    } finally {
        if (requestVersion === mediaRequestVersion) {
            mediaListAbortController = null;
        }
    }
}

function startMediaRefresh() {
    if (mediaRefreshTimer) return;

    mediaRefreshTimer = setInterval(() => {
        if (mainElement?.classList.contains("is-default-view")) {
            loadMediaForIndex();
        }
    }, MEDIA_REFRESH_INTERVAL);
}

function stopMediaRefresh() {
    clearInterval(mediaRefreshTimer);
    mediaRefreshTimer = null;
}


export function initMain() {
    const main = document.querySelector(".center-stage");
    if (!main) return;

    mainElement = main;

    const hero = main.querySelector(".hero-slider");
    if (!hero) return;

    heroElement = hero;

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

    let firstVideo = hero.querySelector(".main-bg-video");

    if (!firstVideo) {
        firstVideo = document.createElement("video");
        firstVideo.className = "main-bg-video";
        firstVideo.setAttribute("aria-hidden", "true");
        hero.prepend(firstVideo);
    }

    firstVideo.muted = true;
    firstVideo.defaultMuted = true;
    firstVideo.playsInline = true;

    let secondVideo = hero.querySelector(".main-bg-video-buffer");

    if (!secondVideo) {
        secondVideo = document.createElement("video");
        secondVideo.className = "main-bg-video main-bg-video-buffer";
        secondVideo.setAttribute("aria-hidden", "true");
        hero.append(secondVideo);
    }

    secondVideo.muted = true;
    secondVideo.defaultMuted = true;
    secondVideo.playsInline = true;

    videoElements = [firstVideo, secondVideo];
    activeVideoElement = null;

    indicatorsElement = hero.querySelector("[data-media-indicators]");
    captionElement = hero.querySelector("[data-media-caption]");

    setMainDefaultView(true);
}


export function setMainDefaultView(isDefault = true) {
    if (!mainElement) return;

    if (isDefault) {
        mainElement.classList.add("is-default-view");

        loadMediaForIndex();
        startMediaRefresh();

    } else {
        mainElement.classList.remove("is-default-view");

        stopMediaRefresh();
        mediaListLoaded = false;
        mediaRequestVersion += 1;

        if (mediaListAbortController) {
            mediaListAbortController.abort();
            mediaListAbortController = null;
        }

        stopSlideshow();
    }
}

