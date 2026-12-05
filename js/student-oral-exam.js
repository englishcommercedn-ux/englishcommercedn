import { auth, db } from "../scripts/firebaseConfig.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { setMainDefaultView } from "./main.js";

const ORAL_WORKER = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

// =====================================================
// LƯU TẠM BẢN GHI VẤN ĐÁP BẰNG INDEXEDDB
// =====================================================

const ORAL_RECORDING_DB = "englishcommercedn_oral_recordings";
const ORAL_RECORDING_DB_VERSION = 1;

function openOralRecordingDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(
            ORAL_RECORDING_DB,
            ORAL_RECORDING_DB_VERSION
        );

        request.onupgradeneeded = () => {
            const db = request.result;

            if (!db.objectStoreNames.contains("sessions")) {
                db.createObjectStore("sessions", {
                    keyPath: "id"
                });
            }

            if (!db.objectStoreNames.contains("chunks")) {
                db.createObjectStore("chunks", {
                    keyPath: "id"
                });
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function oralRecordingDBPut(storeName, value) {
    const db = await openOralRecordingDB();

    return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, "readwrite");

        transaction.objectStore(storeName).put(value);

        transaction.oncomplete = () => {
            db.close();
            resolve(true);
        };

        transaction.onerror = () => {
            db.close();
            reject(transaction.error);
        };

        transaction.onabort = () => {
            db.close();
            reject(transaction.error || new Error("Không lưu được bản ghi tạm."));
        };
    });
}

async function oralRecordingDBGet(storeName, key) {
    const db = await openOralRecordingDB();

    return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, "readonly");
        const request = transaction.objectStore(storeName).get(key);

        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);

        transaction.oncomplete = () => db.close();
        transaction.onerror = () => {
            db.close();
            reject(transaction.error);
        };
    });
}

async function oralRecordingDBGetChunks(sessionId) {
    const db = await openOralRecordingDB();

    return new Promise((resolve, reject) => {
        const transaction = db.transaction("chunks", "readonly");
        const request = transaction.objectStore("chunks").getAll();

        request.onsuccess = () => {
            const chunks = request.result
                .filter(item => item.sessionId === sessionId)
                .sort((a, b) => a.index - b.index);

            resolve(chunks);
        };

        request.onerror = () => reject(request.error);

        transaction.oncomplete = () => db.close();
        transaction.onerror = () => {
            db.close();
            reject(transaction.error);
        };
    });
}

async function oralRecordingDBDelete(sessionId) {
    const db = await openOralRecordingDB();

    return new Promise((resolve, reject) => {
        const transaction = db.transaction(
            ["sessions", "chunks"],
            "readwrite"
        );

        transaction.objectStore("sessions").delete(sessionId);

        const store = transaction.objectStore("chunks");
        const request = store.openCursor();

        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;

            if (cursor.value.sessionId === sessionId) {
                cursor.delete();
            }

            cursor.continue();
        };

        transaction.oncomplete = () => {
            db.close();
            resolve(true);
        };

        transaction.onerror = () => {
            db.close();
            reject(transaction.error);
        };
    });
}

async function oralRecordingDBGetAllSessions() {
    const db = await openOralRecordingDB();

    return new Promise((resolve, reject) => {
        const transaction = db.transaction("sessions", "readonly");
        const request = transaction.objectStore("sessions").getAll();

        request.onsuccess = () => {
            resolve(request.result || []);
        };

        request.onerror = () => reject(request.error);

        transaction.oncomplete = () => db.close();
        transaction.onerror = () => {
            db.close();
            reject(transaction.error);
        };
    });
}

async function oralRecordingDBUpdateSession(sessionId, changes) {
    const current = await oralRecordingDBGet("sessions", sessionId);
    if (!current) {
        throw new Error("Không tìm thấy phiên ghi tạm để cập nhật.");
    }

    await oralRecordingDBPut("sessions", {
        ...current,
        ...changes,
        updatedAt: Date.now()
    });
}

let studentOralInitialized = false;
let savedMainVisibility = null;
let oralSession = null;

function setOralViewVisible(visible) {
    const main = document.querySelector(".center-stage");
    if (!main) return;

    const host = document.getElementById("student-oral-exam-host");
    const mainItems = [
        ...main.querySelectorAll(".hero-slider, .welcome-card, .stage-heading")
    ];

    if (visible) {
        if (!savedMainVisibility) {
            savedMainVisibility = mainItems.map(element => ({
                element,
                hidden: element.hidden
            }));
        }

        mainItems.forEach(element => { element.hidden = true; });
        setMainDefaultView(false);
        if (host) host.hidden = false;
        main.classList.add("is-student-oral-exam-view");
        return;
    }

    if (host) {
        host.hidden = true;
        host.replaceChildren();
    }

    main.classList.remove("is-student-oral-exam-view");

    if (savedMainVisibility) {
        savedMainVisibility.forEach(({ element, hidden }) => {
            if (element.isConnected) element.hidden = hidden;
        });
        savedMainVisibility = null;
    }

    setMainDefaultView(true);
}

function ensureStudentOralHost() {
    const main = document.querySelector(".center-stage");
    if (!main) return null;

    let host = document.getElementById("student-oral-exam-host");
    if (!host) {
        host = document.createElement("div");
        host.id = "student-oral-exam-host";
        host.hidden = true;
        main.appendChild(host);
    }
    return host;
}

async function verifyStudent() {
    const user = auth.currentUser;
    if (!user) {
        throw new Error("Vui lòng đăng nhập tài khoản sinh viên trước khi vào thi vấn đáp.");
    }

    const accountSnapshot = await get(ref(db, `users/student/${user.uid}`));
    if (!accountSnapshot.exists()) {
        throw new Error("Không tìm thấy tài khoản sinh viên.");
    }

    const account = accountSnapshot.val() || {};
    if (account.role !== "student" || account.status !== "active") {
        throw new Error("Tài khoản sinh viên không hợp lệ hoặc chưa được kích hoạt.");
    }

    const profileSnapshot = await get(ref(db, `student/${user.uid}/profile`));
    if (!profileSnapshot.exists() || !profileSnapshot.val()?.classId) {
        throw new Error("Hồ sơ sinh viên chưa được gán lớp.");
    }

    return user;
}

async function oralApi(path, user, { method = "GET", body } = {}) {
    const token = await user.getIdToken();
    const response = await fetch(`${ORAL_WORKER}${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            ...(body !== undefined ? { "Content-Type": "application/json" } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });

    const contentType = response.headers.get("content-type") || "";
    const result = contentType.includes("application/json")
        ? await response.json()
        : {};

    if (!response.ok || result.success === false) {
        throw new Error(
            result.error || result.message || `Worker trả về lỗi ${response.status}.`
        );
    }
    return result;
}

async function openStudentOralExam() {
    try {
        const user = await verifyStudent();
        const host = ensureStudentOralHost();
        if (!host) throw new Error("Không tìm thấy vùng hiển thị phòng thi.");

        host.innerHTML = `<p class="oral-message">Đang tải phòng thi vấn đáp sinh viên...</p>`;
        setOralViewVisible(true);

        const response = await fetch("./pages/student/tab/phongthisv.html", {
            cache: "no-cache"
        });
        if (!response.ok) {
            throw new Error(`Không tải được giao diện phòng thi (${response.status}).`);
        }

        host.innerHTML = await response.text();

        const cssHref = "./pages/student/css/phongthisv.css";
        if (![...document.querySelectorAll('link[rel="stylesheet"]')]
            .some(link => link.href.includes("/pages/student/css/phongthisv.css"))) {
            const link = document.createElement("link");
            link.rel = "stylesheet";
            link.href = cssHref;
            link.dataset.studentOralCss = "true";
            document.head.appendChild(link);
        }

        await initStudentOralSelection(host, user);
    } catch (error) {
        console.error("[student-oral-exam]", error);
        const host = ensureStudentOralHost();
        if (host) {
            const message = document.createElement("p");
            message.className = "oral-message is-error";
            message.textContent = error.message || "Không thể mở phòng thi.";
            const back = document.createElement("button");
            back.type = "button";
            back.className = "oral-btn oral-btn-secondary";
            back.dataset.oralStudentHome = "";
            back.textContent = "← Trang chủ";
            host.replaceChildren(message, back);
            setOralViewVisible(true);
        } else {
            alert(error.message || "Không thể mở phòng thi.");
        }
    }
}

function setSelectOptions(select, items, placeholder) {
    if (!select) return;
    select.replaceChildren();
    const first = document.createElement("option");
    first.value = "";
    first.textContent = placeholder;
    select.append(first);

    items.forEach(item => {
        const option = document.createElement("option");
        option.value = item.value;
        option.textContent = item.label;
        select.append(option);
    });
    select.disabled = items.length === 0;
}


function appendSafeOralContent(container, html) {
    let source = String(html || "");

if (/&lt;\s*(iframe|img)\b/i.test(source)) {
        const decoder = document.createElement("textarea");
        decoder.innerHTML = source;
        source = decoder.value;
    }

    const template = document.createElement("template");
    template.innerHTML = source;

    const allowedTags = new Set([
        "DIV", "P", "BR", "B", "STRONG", "I", "EM",
        "U", "UL", "OL", "LI", "H1", "H2", "H3",
        "H4", "BLOCKQUOTE", "SPAN", "SUB", "SUP"
    ]);

    const cleanNode = node => {
        if (node.nodeType === Node.TEXT_NODE) {
            return document.createTextNode(node.textContent);
        }

        if (node.nodeType !== Node.ELEMENT_NODE) {
            return document.createDocumentFragment();
        }

	// Cho phép hiển thị ảnh HTTPS trong nội dung đề.
if (node.tagName === "IMG") {
    const fileId = node.getAttribute("data-drive-file-id") || "";
    const role = node.getAttribute("data-drive-role") || "";
    const category = node.getAttribute("data-drive-category") || "";

    // Ảnh Drive của giáo viên: giữ metadata để Worker xác minh quyền.
    if (fileId && role === "Teacher" && category === "Imageslession") {
        const img = document.createElement("img");

        img.setAttribute("data-drive-file-id", fileId);
        img.setAttribute("data-drive-role", role);
        img.setAttribute("data-drive-category", category);

        const name = node.getAttribute("data-drive-name");
        if (name) img.setAttribute("data-drive-name", name);

        img.alt = node.getAttribute("alt") || "Ảnh trong đề thi";
        img.loading = "lazy";
        img.style.maxWidth = "100%";
        img.style.height = "auto";
        img.style.display = "block";

        return img;
    }

    // Ảnh HTTPS hoặc base64 cũ.
    const src = node.getAttribute("src") || "";

    try {
        const url = new URL(src, document.baseURI);

        const validImageUrl =
            url.protocol === "https:" ||
            /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.test(src);

        if (!validImageUrl) {
            return document.createDocumentFragment();
        }

        const img = document.createElement("img");
        img.src = url.protocol === "https:" ? url.href : src;
        img.alt = node.getAttribute("alt") || "Ảnh trong đề thi";
        img.loading = "lazy";
        img.style.maxWidth = "100%";
        img.style.height = "auto";
        img.style.display = "block";

        return img;
    } catch {
        return document.createDocumentFragment();
    }
}

        if (node.tagName === "IFRAME") {
            const src = node.getAttribute("src") || "";

            try {
                const url = new URL(src);

                const validDriveFrame =
                    url.hostname === "drive.google.com" &&
                    /^\/file\/d\/[A-Za-z0-9_-]+\/preview\/?$/.test(url.pathname);

                if (!validDriveFrame) {
                    return document.createDocumentFragment();
                }

                const frame = document.createElement("iframe");
                frame.src = url.href;
                frame.title = "Nội dung đề thi";
                frame.width = "100%";
                frame.height = "600";
                frame.loading = "lazy";
                frame.setAttribute("frameborder", "0");
                frame.setAttribute("allowfullscreen", "");

                return frame;
            } catch {
                return document.createDocumentFragment();
            }
        }

        const fragment = document.createDocumentFragment();

        if (!allowedTags.has(node.tagName)) {
            node.childNodes.forEach(child => {
                fragment.append(cleanNode(child));
            });
            return fragment;
        }

        const element = document.createElement(
            node.tagName.toLowerCase()
        );

        node.childNodes.forEach(child => {
            element.append(cleanNode(child));
        });

        fragment.append(element);
        return fragment;
    };

    template.content.childNodes.forEach(node => {
        container.append(cleanNode(node));
    });
}

const studentOralImageUrls = new Map();

async function resolveStudentOralImages(container, user, room) {
    if (!container || !user || !room) return;

    const images = container.querySelectorAll(
        'img[data-drive-file-id][data-drive-role="Teacher"][data-drive-category="Imageslession"]'
    );

    for (const img of images) {
        const fileId = img.dataset.driveFileId;
        if (!fileId) continue;

        const cacheKey = [
            room.teacherUid,
            room.monhoc,
            room.kythi,
            room.roomId,
            fileId
        ].join("/");

        try {
            let objectUrl = studentOralImageUrls.get(cacheKey);

            if (!objectUrl) {
                const token = await user.getIdToken();

                const params = new URLSearchParams({
                    teacherUid: room.teacherUid,
                    monhoc: room.monhoc,
                    kythi: room.kythi,
                    roomId: room.roomId,
                    fileId
                });

                const response = await fetch(
                    `${ORAL_WORKER}/student-oral-exam-media?${params}`,
                    {
                        headers: {
                            Authorization: `Bearer ${token}`
                        }
                    }
                );

                if (!response.ok) {
                    let message = "Không có quyền tải ảnh đề thi.";

                    try {
                        const result = await response.json();
                        message = result.error || result.message || message;
                    } catch {}

                    throw new Error(message);
                }

                const blob = await response.blob();

                if (!blob.type.startsWith("image/")) {
                    throw new Error("Dữ liệu tải về không phải ảnh.");
                }

                objectUrl = URL.createObjectURL(blob);
                studentOralImageUrls.set(cacheKey, objectUrl);
            }

            img.src = objectUrl;
        } catch (error) {
            console.error("Không tải được ảnh đề vấn đáp:", fileId, error);
            img.alt = "Không tải được ảnh đề thi";
            img.title = error.message || "Không tải được ảnh đề thi";
        }
    }
}

function setStatusText(element, text, state = "") {
    if (!element) return;
    element.textContent = text;
    const row = element.closest(".student-oral-device-item");
    if (row) {
        row.classList.toggle("is-ready", state === "ready");
        row.classList.toggle("is-error", state === "error");
    }
}

async function initStudentOralSelection(host, user) {
    const teacherList = host.querySelector("#student-oral-teacher-list");
    const teacherSelect = host.querySelector("#student-oral-teacher");
    const subjectSelect = host.querySelector("#student-oral-subject");
    const periodSelect = host.querySelector("#student-oral-period");
    const loadButton = host.querySelector("#student-oral-load-exams");
    const message = host.querySelector("#student-oral-selection-message");
    const totalPanel = host.querySelector("#student-oral-exam-total");
    const totalText = host.querySelector("#student-oral-exam-total-text");
    const drawPanel = host.querySelector("#student-oral-draw");
    const drawButton = host.querySelector("#student-oral-draw-button");
    const drawnCode = host.querySelector("#student-oral-drawn-code");
    const drawCount = host.querySelector("#student-oral-draw-count");
    const confirmButton = host.querySelector("#student-oral-confirm-code");
    const drawMessage = host.querySelector("#student-oral-draw-message");
    const devicePanel = host.querySelector("#student-oral-device");
    const checkDeviceButton = host.querySelector("#student-oral-check-device");
    const enterRoomButton = host.querySelector("#student-oral-enter-room");
    const localVideo = host.querySelector("#student-oral-local-video");
    const videoPlaceholder = host.querySelector("#student-oral-video-placeholder");
    const cameraStatus = host.querySelector("#student-oral-camera-status");
    const micStatus = host.querySelector("#student-oral-mic-status");
    const roomStatus = host.querySelector("#student-oral-room-status");
    const deviceMessage = host.querySelector("#student-oral-device-message");
    const completedPanel = host.querySelector("#student-oral-completed");
    const resultSubject = host.querySelector("#student-oral-result-subject");
    const resultPeriod = host.querySelector("#student-oral-result-period");
    const resultCode = host.querySelector("#student-oral-result-code");
    const resultScore = host.querySelector("#student-oral-result-score");
    const completedMessage = host.querySelector("#student-oral-completed-message");
    const submitButton = host.querySelector("#student-oral-submit");
const livePanel = host.querySelector("#student-oral-live");
// ======================================
// ĐỒNG HỒ ĐẾM NGƯỢC VẤN ĐÁP SINH VIÊN
// ======================================
const studentOralTimerPanel = document.createElement("section");
studentOralTimerPanel.id = "student-oral-countdown";
studentOralTimerPanel.style.cssText =
    "margin:12px 0;padding:14px;border:1px solid #d7e2ef;border-radius:10px;text-align:center;";

const studentOralTimerLabel = document.createElement("div");
studentOralTimerLabel.textContent = "THỜI GIAN LÀM BÀI CÒN LẠI";

const studentOralTimerValue = document.createElement("strong");
studentOralTimerValue.style.cssText =
    "display:block;font-size:30px;font-weight:700;font-variant-numeric:tabular-nums;margin-top:5px;";
studentOralTimerValue.textContent = "--:--";

studentOralTimerPanel.append(
    studentOralTimerLabel,
    studentOralTimerValue
);

livePanel.prepend(studentOralTimerPanel);

let studentOralCountdownTimer = null;
let studentOralDeadline = null;

// ======================================
// TÍNH ĐỒNG HỒ TỪ joinedAt + thoiLuong
// Không ghi Firebase mỗi giây.
// ======================================
const stopStudentOralCountdown = () => {
    if (studentOralCountdownTimer) {
        clearInterval(studentOralCountdownTimer);
        studentOralCountdownTimer = null;
    }
};

const startStudentOralCountdown = room => {
    stopStudentOralCountdown();

    const durationMinutes = Number(room?.thoiLuong || 0);

    if (!durationMinutes || durationMinutes <= 0) {
        studentOralTimerValue.textContent = "Chưa có thời lượng";
        studentOralDeadline = null;
        return;
    }

    let startedAt;

    if (typeof room.joinedAt === "number") {
        startedAt = room.joinedAt;
    } else {
        startedAt = Date.parse(room.joinedAt);
    }

    if (!Number.isFinite(startedAt)) {
        studentOralTimerValue.textContent = "--:--";
        studentOralDeadline = null;
        return;
    }

    studentOralDeadline =
        startedAt + durationMinutes * 60 * 1000;

    const update = () => {
        const remaining = Math.max(
            0,
            Math.ceil((studentOralDeadline - Date.now()) / 1000)
        );

        const minutes = Math.floor(remaining / 60);
        const seconds = remaining % 60;

        studentOralTimerValue.textContent =
            `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

        if (remaining <= 0) {
            studentOralTimerValue.style.color = "#c62828";
            studentOralTimerLabel.textContent =
                "ĐÃ HẾT THỜI GIAN";
            stopStudentOralCountdown();
        } else {
            studentOralTimerValue.style.color =
                remaining <= 60 ? "#c62828" : "";
            studentOralTimerLabel.textContent =
                "THỜI GIAN LÀM BÀI CÒN LẠI";
        }
    };

    studentOralTimerLabel.textContent =
        `Thời lượng: ${durationMinutes} phút`;

    update();

    if (studentOralDeadline > Date.now()) {
        studentOralCountdownTimer = setInterval(update, 1000);
    }
};

const submittingPanel = host.querySelector("#student-oral-submitting");
const uploadTitle = host.querySelector("#student-oral-upload-title");
const uploadMessage = host.querySelector("#student-oral-upload-message");
const uploadProgress = host.querySelector("#student-oral-upload-progress");
const uploadPercent = host.querySelector("#student-oral-upload-percent");
const retryUploadButton = host.querySelector("#student-oral-retry-upload");

    if (!teacherList || !teacherSelect || !subjectSelect || !periodSelect ||
        !loadButton || !drawButton || !confirmButton) {
        throw new Error("Giao diện phòng thi thiếu thành phần cần thiết. Kiểm tra lại phongthisv.html.");
    }

    let rooms = [];
    let selectedRoom = null;
    let roomOptions = null;
    let localStream = null;
    let drawLocked = false;
    let devicesReady = false;
    // Trạng thái ghi âm/ghi hình phiên vấn đáp
let mediaRecorder = null;
let recordingChunks = [];
let recordingBlob = null;
let recordingUploadId = "";
let recordingFileName = "";
let submitInFlight = false;

let recordingSessionId = "";
let recordingChunkIndex = 0;
let recordingWriteQueue = Promise.resolve();
let recordingSaveError = null;

    const say = (text, error = false) => {
        if (!message) return;
        message.textContent = text;
        message.classList.toggle("is-error", error);
    };

    const setDeviceMessage = (text, error = false) => {
        if (!deviceMessage) return;
        deviceMessage.textContent = text;
        deviceMessage.classList.toggle("is-error", error);
    };

    const resetExamPanels = () => {
        selectedRoom = null;
        roomOptions = null;
        drawPanel.hidden = true;
        devicePanel.hidden = true;
        totalPanel.hidden = true;
        if (completedPanel) completedPanel.hidden = true;
        loadButton.hidden = true;
        loadButton.disabled = true;
        drawLocked = false;
        devicesReady = false;
        drawButton.disabled = false;
        confirmButton.disabled = true;
        drawnCode.textContent = "---";
        drawCount.textContent = "0/3";
        drawMessage.textContent = "";
        enterRoomButton.disabled = true;
    };

    function renderTeacherCards() {
        teacherList.replaceChildren();

        if (!rooms.length) {
            const empty = document.createElement("div");
            empty.className = "student-oral-empty";
            const strong = document.createElement("strong");
            strong.textContent = "Hiện chưa có phòng thi đang chờ";
            const small = document.createElement("span");
            small.textContent = "Khi giáo viên mở phòng thi cho lớp của bạn, danh sách sẽ xuất hiện tại đây.";
            empty.append(strong, small);
            teacherList.append(empty);
            return;
        }

        const grouped = new Map();
        rooms.forEach(room => {
            if (!grouped.has(room.teacherUid)) {
                grouped.set(room.teacherUid, {
                    teacherUid: room.teacherUid,
                    teacherName: room.teacherName || "Giáo viên",
                    rooms: []
                });
            }
            grouped.get(room.teacherUid).rooms.push(room);
        });

        grouped.forEach(teacher => {
            const card = document.createElement("button");
            card.type = "button";
            card.className = "student-oral-teacher-option";
            card.dataset.teacherUid = teacher.teacherUid;
            card.setAttribute("aria-pressed", "false");

            const main = document.createElement("span");
            main.className = "student-oral-teacher-main";

            const avatar = document.createElement("span");
            avatar.className = "student-oral-teacher-avatar";
            avatar.textContent = teacher.teacherName.trim().charAt(0).toUpperCase() || "G";

            const copy = document.createElement("span");
            copy.className = "student-oral-teacher-copy";

            const name = document.createElement("strong");
            name.textContent = teacher.teacherName;

            const details = document.createElement("small");
            const periods = [...new Set(teacher.rooms.map(room => room.periodName || room.kythi))];
            const subjects = [...new Set(teacher.rooms.map(room => room.subjectName || room.monhoc))];
            details.textContent = `${periods.join(", ")} · ${subjects.join(", ")}`;

            copy.append(name, details);
            main.append(avatar, copy);

            const online = document.createElement("span");
            online.className = "student-oral-online";
	            const hasWaiting = teacher.rooms.some(
                room => room.roomStatus !== "completed" &&
                        room.roomStatus !== "graded"
            );

            online.textContent = hasWaiting
                ? "CÓ PHÒNG THI"
                : "ĐÃ THI";

            card.append(main, online);
            card.addEventListener("click", () => selectTeacher(teacher.teacherUid));
            teacherList.append(card);
        });
    }

    function selectTeacher(teacherUid) {
        const teacherRooms = rooms.filter(room => room.teacherUid === teacherUid);
        teacherSelect.value = teacherUid;
        teacherList.querySelectorAll(".student-oral-teacher-option").forEach(card => {
            const active = card.dataset.teacherUid === teacherUid;
            card.classList.toggle("is-selected", active);
            card.setAttribute("aria-pressed", String(active));
        });

        resetExamPanels();
        setSelectOptions(subjectSelect, [], "Chọn kỳ thi trước");
        subjectSelect.disabled = true;

        const periods = new Map();
        teacherRooms.forEach(room => {
            periods.set(room.kythi, room.periodName || room.kythi);
        });
        setSelectOptions(
            periodSelect,
            [...periods].map(([value, label]) => ({ value, label })),
            "-- Chọn kỳ thi --"
        );
        periodSelect.disabled = periods.size === 0;
        say(`Đã chọn giáo viên ${teacherRooms[0]?.teacherName || ""}. Hãy chọn kỳ thi.`);
    }

    function updateSubjects() {
        resetExamPanels();
        const teacherUid = teacherSelect.value;
        const kythi = periodSelect.value;

        const matchingRooms = rooms.filter(room =>
            room.teacherUid === teacherUid && room.kythi === kythi
        );
        const subjects = new Map();
        matchingRooms.forEach(room => {
            subjects.set(room.monhoc, room.subjectName || room.monhoc);
        });

        setSelectOptions(
            subjectSelect,
            [...subjects].map(([value, label]) => ({ value, label })),
            "-- Chọn môn thi --"
        );
        subjectSelect.disabled = subjects.size === 0;
        if (!subjects.size) say("Kỳ thi này hiện chưa có môn thi đang mở.", true);
        else say("Hãy chọn môn thi.");
    }

    async function updateSelectedRoom() {
    resetExamPanels();

    const teacherUid = teacherSelect.value;
    const kythi = periodSelect.value;
    const monhoc = subjectSelect.value;

    selectedRoom = rooms.find(room =>
        room.teacherUid === teacherUid &&
        room.kythi === kythi &&
        room.monhoc === monhoc
    ) || null;

    if (!selectedRoom) {
        say("Không tìm thấy phòng thi phù hợp. Vui lòng tải lại danh sách.", true);
        return;
    }

    const count = Number(
        selectedRoom.examCount || selectedRoom.examIds?.length || 0
    );

    totalPanel.hidden = false;
    totalText.textContent = `Có tất cả ${count} đề thi`;

    loadButton.hidden = true;
    loadButton.disabled = true;

    say("Đang kiểm tra trạng thái mã đề đã bốc...");

    try {
        // Lấy trạng thái đã lưu của sinh viên trên Worker.
        const response = await oralApi("/student-oral-exam-state", user, {
            method: "POST",
            body: {
                teacherUid: selectedRoom.teacherUid,
                monhoc: selectedRoom.monhoc,
                kythi: selectedRoom.kythi
            }
        });

        if (!response.exists || !response.state) {
            // Chưa từng bốc đề: giữ quy trình ban đầu.
            loadButton.hidden = false;
            loadButton.disabled = false;

            say("Chưa có mã đề được lưu. Nhấn tiếp tục để chọn đề thi.");
            return;
        }

        const state = response.state;
	        // Ưu tiên đúng phòng đã gắn với trạng thái thi của sinh viên.
        const savedRoomId = state.roomId || state.selectedRoomId;

        if (savedRoomId) {
            const savedRoom = rooms.find(
                room => room.roomId === savedRoomId
            );

            if (savedRoom) {
                selectedRoom = savedRoom;
            }
        }

        // Không khôi phục mã đề của một phòng thi khác.
        if (
            state.selectedRoomId &&
            state.selectedRoomId !== selectedRoom.roomId
        ) {
            loadButton.hidden = false;
            loadButton.disabled = false;

            say(
                "Mã đề đã lưu thuộc một phòng thi khác. Không thể sử dụng mã đề này cho phòng hiện tại.",
                true
            );
            return;
        }

        const maDe = state.currentMaDe || "";
        const drawNumber = Number(state.drawCount || 0);
        const status = state.status || "";

        if (!maDe) {
            loadButton.hidden = false;
            loadButton.disabled = false;

            say("Chưa tìm thấy mã đề đã bốc. Vui lòng tải lại danh sách.", true);
            return;
        }

        // Khôi phục mã đề và số lần bốc.
        drawnCode.textContent = maDe;
        drawCount.textContent = `${drawNumber}/3`;

        drawPanel.hidden = false;
        devicePanel.hidden = true;

        drawButton.textContent = "⤨ Bốc mã đề";
        confirmButton.textContent = "Xác nhận";

        // TRƯỜNG HỢP 1: Đã bốc nhưng chưa xác nhận.
        if (status === "drawing") {
            drawLocked = false;

            confirmButton.disabled = false;
            drawButton.disabled = drawNumber >= 3;

            drawMessage.textContent =
                drawNumber >= 3
                    ? "Đã hết lượt bốc. Hãy xác nhận mã đề hiện tại."
                    : "Đã khôi phục mã đề trước khi tải lại trang. Bạn có thể xác nhận hoặc bốc lại.";

            // Chỉ tải danh sách đề khi còn lượt bốc lại.
            if (drawNumber < 3) {
                try {
                    await loadRoomOptions();
                } catch (error) {
                    drawButton.disabled = true;
                    drawMessage.textContent =
                        "Đã khôi phục mã đề. Hiện chưa tải được danh sách để bốc lại; anh vẫn có thể xác nhận mã đề này.";
                }
            }

            say(`Đã khôi phục mã đề ${maDe}. Anh có thể xác nhận hoặc tiếp tục bốc nếu còn lượt.`);
            return;
        }

        // TRƯỜNG HỢP 2: Đã xác nhận mã đề nhưng chưa nhận đề.
        if (status === "selected") {
            drawLocked = true;

            drawButton.disabled = true;
            confirmButton.disabled = false;

            drawMessage.textContent =
                "Mã đề đã được xác nhận trước đó. Nhấn Xác nhận để tiếp tục nhận đề.";

            say(`Đã khôi phục mã đề ${maDe}. Mã đề đã khóa, không thể bốc lại.`);
            return;
        }

        // TRƯỜNG HỢP 3: Đã nhận đề hoặc đang thi.
        if (status === "received" || status === "in_progress") {
            drawLocked = true;

            drawButton.disabled = true;
            confirmButton.disabled = true;

            drawPanel.hidden = true;
            devicePanel.hidden = false;

            devicesReady = false;
            enterRoomButton.disabled = true;

            setDeviceMessage(
                `Đã khôi phục mã đề ${maDe}. Đề thi đã được nhận. Hãy kiểm tra camera và micro rồi vào lại phòng thi.`
            );

            say("Đã khôi phục trạng thái nhận đề. Không thể bốc lại hoặc xác nhận mã đề lần nữa.");
            return;
        }

        // TRƯỜNG HỢP 4: Đã hoàn thành bài thi.
        if (status === "completed" || status === "graded") {
            drawLocked = true;

            drawPanel.hidden = true;
            devicePanel.hidden = true;

            if (completedPanel) {
                completedPanel.hidden = false;

                if (resultSubject) {
                    resultSubject.textContent =
                        selectedRoom.subjectName || selectedRoom.monhoc;
                }

                if (resultPeriod) {
                    resultPeriod.textContent =
                        selectedRoom.periodName || selectedRoom.kythi;
                }

                if (resultCode) {
                    resultCode.textContent = maDe;
                }

                                const grade = state.grade;

                if (resultScore) {
                    resultScore.textContent = grade
                        ? `${grade.score}/${grade.maxScore} điểm`
                        : "Chờ giáo viên chấm";
                }

                if (completedMessage) {
                    completedMessage.textContent = grade
                        ? `Giáo viên đã chấm bài. Kết quả của bạn là ${grade.score}/${grade.maxScore} điểm.`
                        : "Bạn đã hoàn thành bài thi và bản ghi đã được lưu. Hiện đang chờ giáo viên chấm điểm.";
                }
            }

            say("Bài thi vấn đáp này đã hoàn thành. Không thể bốc lại mã đề.");
            return;
        }

        loadButton.hidden = false;
        loadButton.disabled = false;

        say(`Đã tìm thấy mã đề ${maDe}, nhưng trạng thái chưa được nhận diện. Vui lòng kiểm tra lại.`, true);

    } catch (error) {
        console.error("[RESTORE STUDENT ORAL STATE]", error);

        loadButton.hidden = false;
        loadButton.disabled = false;

        say(
            error.message || "Không thể khôi phục trạng thái mã đề.",
            true
        );
    }
}

    async function loadRoomOptions() {
        if (!selectedRoom) throw new Error("Anh chưa chọn phòng thi.");
        const query = new URLSearchParams({
            teacherUid: selectedRoom.teacherUid,
            roomId: selectedRoom.roomId
        });
        const result = await oralApi(`/student-oral-exam-options?${query}`, user);
        if (!result.room || result.room.roomId !== selectedRoom.roomId) {
            throw new Error("Thông tin phòng thi trả về không khớp phòng đã chọn.");
        }
        roomOptions = result;
        return result;
    }

    teacherSelect.addEventListener("change", () => {
        if (teacherSelect.value) selectTeacher(teacherSelect.value);
        else {
            resetExamPanels();
            setSelectOptions(periodSelect, [], "Chọn giáo viên trước");
            periodSelect.disabled = true;
            say("Vui lòng chọn một giáo viên trong danh sách phòng thi.");
        }
    });

    periodSelect.addEventListener("change", updateSubjects);
    subjectSelect.addEventListener("change", updateSelectedRoom);

    loadButton.addEventListener("click", async () => {
        loadButton.disabled = true;
        loadButton.textContent = "Đang tải đề thi...";
        try {
            const result = await loadRoomOptions();
            const count = result.exams?.length || 0;
            if (!count) throw new Error("Phòng thi hiện không còn mã đề nào đang mở.");
            totalText.textContent = `Có tất cả ${count} đề thi`;
            drawPanel.hidden = false;
            drawnCode.textContent = "---";
            drawCount.textContent = "0/3";
            drawButton.disabled = false;
            confirmButton.disabled = true;
            drawMessage.textContent = "Bốc mã đề để bắt đầu.";
            say(`Đã tải ${count} đề thi của phòng ${result.room.teacherName}.`);
            drawPanel.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (error) {
            say(error.message, true);
        } finally {
            loadButton.disabled = false;
            loadButton.textContent = "Tiếp tục chọn đề thi →";
        }
    });

    drawButton.addEventListener("click", async () => {
        if (!selectedRoom || !roomOptions || drawLocked) return;
        drawButton.disabled = true;
        drawButton.textContent = "Đang bốc mã đề...";
        try {
            const result = await oralApi("/student-oral-exam-draw", user, {
                method: "POST",
                body: {
                    teacherUid: selectedRoom.teacherUid,
                    monhoc: selectedRoom.monhoc,
                    kythi: selectedRoom.kythi,
                    roomId: selectedRoom.roomId
                }
            });

            drawnCode.textContent = result.maDe || "---";
            drawCount.textContent = `${Number(result.drawCount || 0)}/${Number(result.maxDraws || 3)}`;
            confirmButton.disabled = !result.maDe;
            drawButton.disabled = !result.canRedraw;
            drawMessage.textContent = result.canRedraw
                ? "Bạn có thể bốc lại hoặc xác nhận mã đề này."
                : "Đã hết lượt bốc. Vui lòng xác nhận mã đề hiện tại.";
            say(result.message || "Bốc mã đề thành công.");
        } catch (error) {
            say(error.message, true);
            drawButton.disabled = false;
        } finally {
            drawButton.textContent = "⤨ Bốc mã đề";
        }
    });

    confirmButton.addEventListener("click", async () => {
        if (!selectedRoom || !drawnCode.textContent || drawnCode.textContent === "---") return;
        confirmButton.disabled = true;
        confirmButton.textContent = "Đang xác nhận...";
        const payload = {
            teacherUid: selectedRoom.teacherUid,
            monhoc: selectedRoom.monhoc,
            kythi: selectedRoom.kythi,
            roomId: selectedRoom.roomId
        };

        try {
            const selected = await oralApi("/student-oral-exam-receive", user, {
                method: "POST",
                body: { ...payload, action: "select" }
            });

            if (!selected.success) throw new Error("Không xác nhận được mã đề.");

            // Xác nhận xong phải nhận snapshot đề trước khi Worker cho vào phòng.
            const received = await oralApi("/student-oral-exam-receive", user, {
                method: "POST",
                body: { ...payload, action: "receive" }
            });

            if (!received.success) throw new Error("Đã xác nhận mã đề nhưng chưa nhận được nội dung đề.");

            drawLocked = true;
            drawButton.disabled = true;
            confirmButton.disabled = true;
            drawMessage.textContent = received.message || "Đã xác nhận và nhận đề. Không thể bốc lại.";
            say(`Đã xác nhận mã đề ${received.maDe || drawnCode.textContent}. Không thể bốc lại.`);

            drawPanel.hidden = true;
            devicePanel.hidden = false;
            devicePanel.scrollIntoView({ behavior: "smooth", block: "start" });
            setDeviceMessage(`Đã sẵn sàng bước tiếp theo. Giáo viên ${selectedRoom.teacherName || ""} đang đợi bạn kiểm tra thiết bị.`);
        } catch (error) {
            say(error.message, true);
            confirmButton.disabled = false;
        } finally {
            confirmButton.textContent = "Xác nhận";
        }
    });
    checkDeviceButton.addEventListener("click", async () => {
    checkDeviceButton.disabled = true;
    setDeviceMessage("Đang kiểm tra camera và micro...");

    try {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error("Trình duyệt không hỗ trợ truy cập camera và micro.");
        }

        if (localStream) {
            localStream.getTracks().forEach(track => track.stop());
        }

        localStream = await navigator.mediaDevices.getUserMedia({
    video: {
        width: { ideal: 640, max: 640 },
        height: { ideal: 360, max: 360 },
        frameRate: { ideal: 15, max: 15 }
    },
    audio: {
        channelCount: { ideal: 1 }
    }
});

        const videoTrack = localStream.getVideoTracks()[0];
        const audioTrack = localStream.getAudioTracks()[0];

        if (!videoTrack || !audioTrack) {
            throw new Error("Cần bật cả camera và micro để tham gia thi vấn đáp.");
        }

        localVideo.srcObject = localStream;
        localVideo.hidden = false;

        if (videoPlaceholder) {
            videoPlaceholder.hidden = true;
        }

        await localVideo.play();

        devicesReady = true;

        setStatusText(cameraStatus, "Đã sẵn sàng", "ready");
        setStatusText(micStatus, "Đã sẵn sàng", "ready");

        enterRoomButton.disabled = false;

        setDeviceMessage(
            `Camera và micro đã sẵn sàng. Giáo viên ${selectedRoom?.teacherName || ""} đang đợi bạn.`
        );

    } catch (error) {
        devicesReady = false;
        enterRoomButton.disabled = true;

        setStatusText(cameraStatus, "Chưa sẵn sàng", "error");
        setStatusText(micStatus, "Chưa sẵn sàng", "error");

        setDeviceMessage(
            error.message || "Không thể truy cập camera và micro.",
            true
        );

    } finally {
        checkDeviceButton.disabled = false;
    }
});

    async function startStudentSignaling(room, stream) {
        const livePanel = host.querySelector("#student-oral-live");
        const teacherVideo = host.querySelector("#student-oral-teacher-video");
        const liveVideo = host.querySelector("#student-oral-live-video");
        const liveMessage = host.querySelector("#student-oral-live-message");
        const teacherMediaStatus = host.querySelector("#student-oral-teacher-media-status");
        const studentMediaStatus = host.querySelector("#student-oral-live-media-status");

        const pc = new RTCPeerConnection({
            iceServers: [
                { urls: "stun:stun.l.google.com:19302" },
                { urls: "stun:stun1.l.google.com:19302" }
            ]
        });

        
let sessionId = null;
const receivedTeacherCandidateIds = new Set();
let answerSent = false;
let stopped = false;
let localTracksAdded = false;

// Gắn camera và micro vào transceiver đã được giáo viên
// tạo sẵn trong offer, không tạo thêm media section mới.
const addLocalTracks = async () => {
    if (localTracksAdded) return;

    const transceivers = pc.getTransceivers();

    for (const track of stream.getTracks()) {
        const transceiver = transceivers.find(item =>
            item.receiver?.track?.kind === track.kind &&
            !item.sender.track
        );

        if (!transceiver) {
            throw new Error(
                `Offer của giáo viên chưa mở kênh ${track.kind} cho sinh viên.`
            );
        }

        await transceiver.sender.replaceTrack(track);
        transceiver.direction = "sendrecv";
    }

    localTracksAdded = true;
};


        const session = {
            pc,
            stream,
            stop() {
                stopped = true;
                try { pc.close(); } catch {}
                stream?.getTracks().forEach(track => track.stop());
            }
        };
        oralSession = session;

        liveVideo.srcObject = stream;
	liveVideo.muted = true;

        pc.ontrack = event => {
            teacherVideo.srcObject = event.streams[0] || new MediaStream([event.track]);
            if (teacherMediaStatus) teacherMediaStatus.textContent = "Đã kết nối";
        };

        pc.onconnectionstatechange = () => {
            const state = pc.connectionState;
            if (state === "connected") {
                if (roomStatus) setStatusText(roomStatus, "Đã kết nối giáo viên", "ready");
                if (liveMessage) liveMessage.textContent = "Kết nối trực tuyến với giáo viên thành công.";
            } else if (state === "failed" || state === "disconnected") {
                if (roomStatus) setStatusText(roomStatus, "Kết nối gián đoạn", "error");
                if (liveMessage) liveMessage.textContent = "Kết nối đang gián đoạn. Hãy kiểm tra mạng và thiết bị.";
            }
        };

        pc.onicecandidate = async event => {
            if (!event.candidate || !sessionId || stopped) return;
            try {
                await oralApi("/student-oral-room-signal", user, {
                    method: "POST",
                    body: {
                        teacherUid: room.teacherUid,
                        roomId: room.roomId,
                        action: "write",
                        sessionId,
                        channel: "studentCandidates",
                        payload: {
                            candidate: event.candidate.candidate,
                            sdpMid: event.candidate.sdpMid,
                            sdpMLineIndex: event.candidate.sdpMLineIndex,
                            usernameFragment: event.candidate.usernameFragment,
                            candidateId: crypto.randomUUID()
                        }
                    }
                });
            } catch (error) {
                console.warn("[ORAL STUDENT ICE]", error);
            }
        };

        if (liveMessage) liveMessage.textContent = "Đã vào phòng. Đang chờ giáo viên khởi tạo kết nối...";
        if (teacherMediaStatus) teacherMediaStatus.textContent = "Đang chờ giáo viên...";
        if (studentMediaStatus) studentMediaStatus.textContent = "Đang truyền hình ảnh và âm thanh";

        // Teacher owns session creation and offer. Student polls the current session.
        while (!stopped) {
            const signalResult = await oralApi("/student-oral-room-signal", user, {
                method: "POST",
                body: {
                    teacherUid: room.teacherUid,
                    roomId: room.roomId,
                    action: "read"
                }
            });

            	if (signalResult.sessionId && signalResult.sessionId !== sessionId) {
    		sessionId = signalResult.sessionId;
    		receivedTeacherCandidateIds.clear();
    		answerSent = false;

                const signals = signalResult.signals;
                if (signals?.offer) {
                await pc.setRemoteDescription(
    		new RTCSessionDescription(signals.offer)
		);

		// Gắn camera và microphone vào các transceiver
		// mà giáo viên đã tạo trong offer.
		await addLocalTracks();

		const answer = await pc.createAnswer();

                    await pc.setLocalDescription(answer);

                    await oralApi("/student-oral-room-signal", user, {
                        method: "POST",
                        body: {
                            teacherUid: room.teacherUid,
                            roomId: room.roomId,
                            action: "write",
                            sessionId,
                            channel: "answer",
                            payload: {
                                type: pc.localDescription.type,
                                sdp: pc.localDescription.sdp
                            }
                        }
                    });
                    answerSent = true;
                }
            } else if (sessionId && signalResult.signals) {
                const signals = signalResult.signals;

                if (!answerSent && signals.offer && !pc.currentRemoteDescription) {
                    await pc.setRemoteDescription(
    	new RTCSessionDescription(signals.offer)
	);

	// Gắn camera và microphone vào các transceiver
	// mà giáo viên đã tạo trong offer.
	await addLocalTracks();

	const answer = await pc.createAnswer();
                    await pc.setLocalDescription(answer);
                    await oralApi("/student-oral-room-signal", user, {
                        method: "POST",
                        body: {
                            teacherUid: room.teacherUid,
                            roomId: room.roomId,
                            action: "write",
                            sessionId,
                            channel: "answer",
                            payload: {
                                type: pc.localDescription.type,
                                sdp: pc.localDescription.sdp
                            }
                        }
                    });
                    answerSent = true;
                }

                // Chỉ thêm ICE từ giáo viên sau khi đã có remote description.
                // Nếu thêm quá sớm, trình duyệt có thể từ chối candidate và làm mất tín hiệu.
                if (pc.remoteDescription) {
                    
const candidates = Array.isArray(signals.teacherCandidates)
    ? signals.teacherCandidates
    : [];

for (const candidate of candidates) {
    if (
        !candidate?.candidateId ||
        receivedTeacherCandidateIds.has(candidate.candidateId)
    ) continue;

    try {
        await pc.addIceCandidate(new RTCIceCandidate({
            candidate: candidate.candidate,
            sdpMid: candidate.sdpMid,
            sdpMLineIndex: candidate.sdpMLineIndex,
            usernameFragment: candidate.usernameFragment || undefined
        }));

        receivedTeacherCandidateIds.add(candidate.candidateId);
    } catch (error) {
        console.warn("[ORAL STUDENT REMOTE ICE]", error);
    }
}
}
}

            if (pc.connectionState === "connected") break;
            await new Promise(resolve => setTimeout(resolve, 1800));
        }
    }


async function startOralRecording(stream) {
    if (!stream || !stream.getTracks().some(track => track.readyState === "live")) {
        throw new Error("Không có luồng camera và micro để ghi bài thi.");
    }

    if (!window.MediaRecorder) {
        throw new Error("Trình duyệt không hỗ trợ chức năng ghi hình bài thi.");
    }

    const mimeTypes = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
];

const selectedMime = mimeTypes.find(type =>
    MediaRecorder.isTypeSupported(type)
);

const recorderOptions = {
    videoBitsPerSecond: 300000,
    audioBitsPerSecond: 48000
};

if (selectedMime) {
    recorderOptions.mimeType = selectedMime;
}

mediaRecorder = new MediaRecorder(stream, recorderOptions);

    recordingChunks = [];
    recordingBlob = null;

    recordingUploadId = crypto.randomUUID().replace(/-/g, "");
    recordingFileName =
        `oral-${selectedRoom.roomId}-${Date.now()}.webm`;

    recordingSessionId =
        `${user.uid}__${selectedRoom.roomId}`;

    recordingChunkIndex = 0;
    recordingWriteQueue = Promise.resolve();
    recordingSaveError = null;

    // Lưu thông tin phiên trước khi bắt đầu ghi.
    await oralRecordingDBPut("sessions", {
        id: recordingSessionId,
        uid: user.uid,
        uploadId: recordingUploadId,
        fileName: recordingFileName,
        mimeType: mediaRecorder.mimeType || "video/webm",
        room: {
            teacherUid: selectedRoom.teacherUid,
            roomId: selectedRoom.roomId,
            monhoc: selectedRoom.monhoc,
            kythi: selectedRoom.kythi,
            subjectName: selectedRoom.subjectName || "",
            periodName: selectedRoom.periodName || ""
        },
        status: "recording",
        createdAt: Date.now(),
        updatedAt: Date.now()
    });

    mediaRecorder.ondataavailable = event => {
        if (!event.data || event.data.size === 0) return;

        const index = recordingChunkIndex++;

        recordingChunks.push(event.data);

        // Ghi từng đoạn xuống IndexedDB theo đúng thứ tự.
        recordingWriteQueue = recordingWriteQueue.then(async () => {
            await oralRecordingDBPut("chunks", {
                id: `${recordingSessionId}__${index}`,
                sessionId: recordingSessionId,
                index,
                blob: event.data,
                createdAt: Date.now()
            });
        }).catch(error => {
            recordingSaveError = error;
            console.error("[ORAL RECORDING LOCAL SAVE]", error);
        });
    };

    mediaRecorder.start(1000);
}

async function stopOralRecording() {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
        const recorder = mediaRecorder;

        await new Promise((resolve, reject) => {
            recorder.addEventListener("stop", resolve, { once: true });

            recorder.addEventListener("error", event => {
                reject(event.error || new Error("Không thể kết thúc ghi hình."));
            }, { once: true });

            recorder.stop();
        });
    }

    // Chờ toàn bộ chunk được ghi xuống IndexedDB.
    await recordingWriteQueue;

    if (recordingSaveError) {
        throw new Error(
            "Không lưu được đầy đủ bản ghi tạm vào trình duyệt. " +
            "Không thể xác nhận nộp bài."
        );
    }

    if (recordingSessionId) {
        const savedChunks =
            await oralRecordingDBGetChunks(recordingSessionId);

        if (savedChunks.length) {
            recordingBlob = new Blob(
                savedChunks.map(item => item.blob),
                {
                    type: mediaRecorder?.mimeType ||
                        savedChunks[0].blob.type ||
                        "video/webm"
                }
            );
        }
    }

    if (!recordingBlob || recordingBlob.size === 0) {
        throw new Error("Bản ghi trống. Không thể nộp bài.");
    }

    return recordingBlob;
}


    enterRoomButton.addEventListener("click", async () => {
        if (!selectedRoom || !devicesReady || !localStream) {
            setDeviceMessage("Hãy kiểm tra camera và micro trước khi vào thi.", true);
            return;
        }

        enterRoomButton.disabled = true;
        setStatusText(roomStatus, "Đang kết nối phòng...", "");
        setDeviceMessage("Đang xác nhận phòng thi với hệ thống...");

        try {
            const joined = await oralApi("/student-oral-exam-join", user, {
                method: "POST",
                body: {
                    teacherUid: selectedRoom.teacherUid,
                    monhoc: selectedRoom.monhoc,
                    kythi: selectedRoom.kythi,
                    roomId: selectedRoom.roomId
                }
            });

            if (!joined.success || !joined.room) {
                throw new Error("Worker chưa xác nhận sinh viên vào phòng.");
            }

	// Bắt đầu ghi hình sau khi Worker xác nhận sinh viên đã vào phòng.
	await startOralRecording(localStream);

            devicePanel.hidden = true;
	host.querySelector("#student-oral-live").hidden = false;

	// Bắt đầu đồng hồ theo dữ liệu phòng do Worker trả về.
	startStudentOralCountdown(joined.room);
            const liveVideo = host.querySelector("#student-oral-live-video");
            if (liveVideo) {
                liveVideo.srcObject = localStream;
                liveVideo.muted = true;
            }

            const examContent = host.querySelector("#student-oral-question-content");

if (examContent) {
    examContent.replaceChildren();

    // 1. Hiển thị nội dung chung của đề.
    const content =
        joined.exam?.oralContent ||
        joined.exam?.noidung ||
        joined.exam?.content ||
        "";

    if (content) {
        const heading = document.createElement("h4");
        heading.textContent = "Nội dung chung";

        const body = document.createElement("div");
        body.className = "oral-question-content";

        appendSafeOralContent(body, content);
        examContent.append(heading, body);
    }

    // 2. Hiển thị đầy đủ danh sách câu hỏi vấn đáp.
    const oralQuestions = Array.isArray(joined.exam?.oralQuestions)
        ? joined.exam.oralQuestions
        : [];

    if (oralQuestions.length) {
        const heading = document.createElement("h4");
        heading.textContent = "Danh sách câu hỏi";

        examContent.append(heading);

        oralQuestions.forEach((question, index) => {
            const item = document.createElement("div");
            item.className = "oral-question-item";

            const title = document.createElement("strong");
            title.textContent = `Câu ${index + 1}`;

            const body = document.createElement("div");
            body.className = "oral-question-content";

            appendSafeOralContent(
                body,
                question?.content || ""
            );

            item.append(title, body);
            examContent.append(item);
        });
    }

    // 3. Chỉ tải ảnh sau khi đã dựng cả nội dung chung và câu hỏi.
    await resolveStudentOralImages(
        examContent,
        user,
        selectedRoom
    );

    // Không có cả nội dung chung lẫn câu hỏi.
    if (!content && !oralQuestions.length) {
        const message = document.createElement("p");
        message.textContent =
            "Đề thi chưa có nội dung vấn đáp.";

        examContent.append(message);
    }
}
            setStatusText(roomStatus, "Đã vào phòng", "ready");
            host.querySelector("#student-oral-live").scrollIntoView({
                behavior: "smooth",
                block: "start"
            });

            // Keep the local stream alive for the WebRTC connection.
            setDeviceMessage("Đã vào phòng thi. Đang thiết lập kết nối với giáo viên...");
            await startStudentSignaling(
                {
                    ...joined.room,
                    teacherUid: selectedRoom.teacherUid,
                    roomId: selectedRoom.roomId
                },
                localStream
            );
        } catch (error) {
            console.error("[STUDENT ORAL JOIN]", error);
            setStatusText(roomStatus, "Chưa kết nối", "error");
            setDeviceMessage(error.message || "Không thể vào phòng thi.", true);
            enterRoomButton.disabled = false;
        }
    });


	async function uploadOralRecording(file, uploadId) {
    const token = await user.getIdToken();

    const formData = new FormData();
    formData.append("role", "Student");
    formData.append("category", "Fileinterview");
    formData.append("file", file);
    formData.append("uploadId", uploadId);

    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();

        xhr.open("POST", `${ORAL_WORKER}/google-drive/upload`);
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);

        xhr.upload.onprogress = event => {
            if (!event.lengthComputable) return;

            const percent = Math.round(
                (event.loaded / event.total) * 100
            );

            uploadProgress.style.width = `${percent}%`;
            uploadPercent.textContent = `${percent}%`;
        };

        xhr.onload = () => {
            let result = {};

            try {
                result = JSON.parse(xhr.responseText || "{}");
            } catch {
                reject(new Error("Worker trả về dữ liệu upload không hợp lệ."));
                return;
            }

            if (xhr.status < 200 || xhr.status >= 300 || !result.success) {
                const error = new Error(
    		result.error ||
    		result.message ||
  		`Upload thất bại (${xhr.status}).`
		);
		error.status = xhr.status;
		reject(error);
                return;
            }

            resolve(result);
        };

        	xhr.onerror = () => {
  		const error = new Error("Lỗi mạng khi tải bản ghi lên Google Drive.");
		error.status = 0;
		reject(error);
		};

        xhr.onabort = () => {
            reject(new Error("Quá trình tải bản ghi đã bị hủy."));
        };

        xhr.send(formData);
    });
}

async function submitOralExam() {
    if (submitInFlight) return;

    if (!selectedRoom || !recordingSessionId) {
        say("Không tìm thấy thông tin phiên ghi bài thi.", true);
        return;
    }

    submitInFlight = true;
    submitButton.disabled = true;
    retryUploadButton.hidden = true;
    stopStudentOralCountdown();
    livePanel.hidden = true;
    submittingPanel.hidden = false;
    completedPanel.hidden = true;

    try {
        // Nếu đang ghi, kết thúc ghi và chờ lưu hết chunk.
        if (mediaRecorder && mediaRecorder.state !== "inactive") {
            uploadTitle.textContent = "Đang hoàn tất bản ghi tạm";
            uploadMessage.textContent =
                "Đang kết thúc ghi hình và lưu các đoạn cuối cùng.";

            await stopOralRecording();
        } else if (!recordingBlob) {
            const chunks =
                await oralRecordingDBGetChunks(recordingSessionId);

            if (!chunks.length) {
                throw new Error("Không tìm thấy dữ liệu bản ghi để khôi phục.");
            }

            recordingBlob = new Blob(
                chunks.map(item => item.blob),
                {
                    type: chunks[0].blob.type || "video/webm"
                }
            );
        }

        const session =
            await oralRecordingDBGet("sessions", recordingSessionId);

        if (!session) {
            throw new Error("Không tìm thấy thông tin phiên ghi tạm.");
        }

        const payload = {
            teacherUid: selectedRoom.teacherUid,
            monhoc: selectedRoom.monhoc,
            kythi: selectedRoom.kythi,
            roomId: selectedRoom.roomId
        };

        const file = new File(
            [recordingBlob],
            session.fileName || recordingFileName,
            { type: recordingBlob.type || "video/webm" }
        );

        let fileId = session.fileId || "";

        // Lưu trạng thái trước khi bắt đầu upload.
        await oralRecordingDBUpdateSession(recordingSessionId, {
            status: "submitting",
            interrupted: Boolean(session.interrupted)
        });

        // TỰ THỬ LẠI KHI LỖI MẠNG / SERVER.
        let uploaded = null;

        while (!fileId) {
            if (!navigator.onLine) {
                uploadTitle.textContent = "Đang chờ kết nối mạng";
                uploadMessage.textContent =
                    "Bản ghi đã được giữ an toàn trong trình duyệt. Hệ thống sẽ tự tiếp tục khi có mạng.";

                await new Promise(resolve => {
                    window.addEventListener("online", resolve, { once: true });
                });
            }

            try {
                uploadTitle.textContent = "Đang tải bản ghi lên Google Drive";
                uploadMessage.textContent =
                    "Vui lòng giữ trang thi mở trong khi hệ thống lưu bản ghi.";

                uploaded = await uploadOralRecording(
                    file,
                    session.uploadId
                );

                fileId = uploaded.file?.id || "";

                if (!fileId) {
                    throw new Error("Google Drive chưa trả về mã tệp.");
                }

                await oralRecordingDBUpdateSession(recordingSessionId, {
                    status: "uploaded",
                    fileId
                });

            } catch (error) {
                console.error("[ORAL AUTO UPLOAD]", error);

                // Lỗi nghiệp vụ 4xx không tự lặp vô hạn.
                if (error.status >= 400 && error.status < 500 &&
                    error.status !== 408 && error.status !== 429) {
                    throw error;
                }

                uploadTitle.textContent = "Upload chưa thành công";
                uploadMessage.textContent =
                    "Đang tự thử lại. Bản ghi tạm vẫn được giữ nguyên.";

                await new Promise(resolve => setTimeout(resolve, 5000));
            }
        }

        // Đăng ký file với phòng thi nếu chưa hoàn tất bước này.
        let latestSession =
            await oralRecordingDBGet("sessions", recordingSessionId);

        if (!latestSession.registered) {
            while (true) {
                if (!navigator.onLine) {
                    uploadMessage.textContent =
                        "Đang chờ mạng để xác nhận bản ghi với phòng thi.";

                    await new Promise(resolve => {
                        window.addEventListener("online", resolve, { once: true });
                    });
                }

                try {
                    uploadTitle.textContent = "Đang xác nhận bản ghi";

                    await oralApi("/student-oral-exam-recording", user, {
                        method: "POST",
                        body: {
                            ...payload,
                            fileId,
                            uploadId: session.uploadId
                        }
                    });

                    await oralRecordingDBUpdateSession(recordingSessionId, {
                        status: "registered",
                        fileId,
                        registered: true
                    });

                    break;
                } catch (error) {
                    console.error("[ORAL RECORDING REGISTER]", error);

                    if (error.status >= 400 && error.status < 500 &&
                        error.status !== 408 && error.status !== 429) {
                        throw error;
                    }

                    uploadMessage.textContent =
                        "Chưa xác nhận được bản ghi. Hệ thống sẽ tự thử lại.";

                    await new Promise(resolve => setTimeout(resolve, 5000));
                }
            }
        }

        // Xác nhận kết thúc phiên thi.
        while (true) {
            if (!navigator.onLine) {
                uploadMessage.textContent =
                    "Đang chờ mạng để hoàn tất nộp bài.";

                await new Promise(resolve => {
                    window.addEventListener("online", resolve, { once: true });
                });
            }

            try {
                uploadTitle.textContent = "Đang hoàn tất nộp bài";

                await oralApi("/student-oral-exam-finish", user, {
                    method: "POST",
                    body: payload
                });

                break;
            } catch (error) {
                console.error("[ORAL FINISH]", error);

                if (error.status >= 400 && error.status < 500 &&
                    error.status !== 408 && error.status !== 429) {
                    throw error;
                }

                uploadMessage.textContent =
                    "Chưa xác nhận hoàn tất. Hệ thống sẽ tự thử lại.";

                await new Promise(resolve => setTimeout(resolve, 5000));
            }
        }

        // Chỉ xóa bản tạm sau khi Worker xác nhận finish.
        await oralRecordingDBUpdateSession(recordingSessionId, {
            status: "completed",
            fileId,
            finishedAt: Date.now()
        });

        await oralRecordingDBDelete(recordingSessionId);

        submittingPanel.hidden = true;
        completedPanel.hidden = false;

        resultSubject.textContent =
            selectedRoom.subjectName || selectedRoom.monhoc || "--";

        resultPeriod.textContent =
            selectedRoom.periodName || selectedRoom.kythi || "--";

        resultCode.textContent = drawnCode.textContent || "--";

        completedMessage.textContent =
            "Bản ghi đã được lưu thành công. Giáo viên đã có thể tải bản ghi và chấm điểm.";

        completedPanel.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });

    } catch (error) {
        console.error("[STUDENT ORAL SUBMIT]", error);

        uploadTitle.textContent = "Chưa hoàn tất nộp bài";
        uploadMessage.textContent =
            `${error.message || "Có lỗi khi lưu bản ghi."} Dữ liệu tạm vẫn được giữ để khôi phục.`;

        retryUploadButton.hidden = false;
        retryUploadButton.disabled = false;

    } finally {
        submitInFlight = false;
    }
}

submitButton.addEventListener("click", submitOralExam);
retryUploadButton.addEventListener("click", submitOralExam);


    const toggleMic = host.querySelector("#student-oral-toggle-mic");
    const toggleCamera = host.querySelector("#student-oral-toggle-camera");

    toggleMic?.addEventListener("click", () => {
        const track = localStream?.getAudioTracks()[0];
        if (!track) return;
        track.enabled = !track.enabled;
        toggleMic.textContent = track.enabled ? "Tắt micro" : "Bật micro";
    });

    toggleCamera?.addEventListener("click", () => {
        const track = localStream?.getVideoTracks()[0];
        if (!track) return;
        track.enabled = !track.enabled;
        toggleCamera.textContent = track.enabled ? "Tắt camera" : "Bật camera";
    });

    const reloadRooms = async () => {
        teacherList.innerHTML = `
            <div class="student-oral-empty">
                <strong>Đang tải danh sách phòng thi...</strong>
                <span>Vui lòng chờ trong giây lát.</span>
            </div>`;
        try {
            const result = await oralApi("/student-oral-exam-rooms", user, {
                method: "POST",
                body: {}
            });
            rooms = Array.isArray(result.rooms) ? result.rooms : [];
            renderTeacherCards();
            setSelectOptions(teacherSelect, [...new Map(rooms.map(room => [
                room.teacherUid,
                room.teacherName || "Giáo viên"
            ]))].map(([value, label]) => ({ value, label })), "-- Chọn giáo viên --");
            if (!rooms.length) {
                say("Hiện chưa có giáo viên mở phòng thi vấn đáp cho lớp của bạn.");
            } else {
                say("Chọn một giáo viên trong danh sách phòng thi.");
            }
        } catch (error) {
            console.error("[STUDENT ORAL ROOMS]", error);
            teacherList.replaceChildren();
            const err = document.createElement("p");
            err.className = "oral-message is-error";
            err.textContent = error.message || "Không tải được danh sách phòng thi.";
            teacherList.append(err);
            say(err.textContent, true);
        }
    };
	// =====================================================
// TỰ KHÔI PHỤC BẢN GHI CHƯA HOÀN TẤT SAU RELOAD
// =====================================================

try {
    const pendingSessions = await oralRecordingDBGetAllSessions();

    const pending = pendingSessions
        .filter(item =>
            item.uid === user.uid &&
            ["recording", "submitting", "uploaded", "registered"].includes(item.status)
        )
        .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))[0];

    if (pending) {
        selectedRoom = {
            ...pending.room,
            roomId: pending.room.roomId
        };

        recordingSessionId = pending.id;
        recordingUploadId = pending.uploadId;
        recordingFileName = pending.fileName;

        const chunks =
            await oralRecordingDBGetChunks(recordingSessionId);

        if (!chunks.length) {
            throw new Error("Phiên ghi còn tồn tại nhưng không có dữ liệu bản ghi.");
        }

        recordingBlob = new Blob(
            chunks.map(item => item.blob),
            {
                type: pending.mimeType || chunks[0].blob.type || "video/webm"
            }
        );

        // Reload khi đang ghi chỉ đánh dấu gián đoạn,
	// tuyệt đối không chuyển sang trạng thái nộp bài.
	if (pending.status === "recording") {
    	await oralRecordingDBUpdateSession(recordingSessionId, {
        status: "interrupted",
        interrupted: true,
        interruptedAt: Date.now()
    	});
	}

        drawPanel.hidden = true;
        devicePanel.hidden = true;
        livePanel.hidden = true;
        submittingPanel.hidden = false;
        completedPanel.hidden = true;

        uploadTitle.textContent = "Đã khôi phục bản ghi";
        uploadMessage.textContent =
            "Hệ thống tìm thấy bản ghi chưa hoàn tất và đang tự động tiếp tục lưu.";

        // Bảo đảm nút nộp bài không bị kích hoạt thêm lần nữa.
        submitButton.disabled = true;

        // Không tự động upload hoặc hoàn tất bài thi khi reload.
	// Giữ nguyên bản ghi tạm để xử lý tiếp ở bước khôi phục.
	uploadTitle.textContent = "Bài thi bị gián đoạn";
	uploadMessage.textContent =
   	"Hệ thống đã tìm thấy bản ghi trước khi tải lại trang. " +
    	"Bản ghi vẫn được giữ lại, bài thi chưa được nộp.";

	submitButton.disabled = false;
	retryUploadButton.hidden = true;

    }
} catch (error) {
    console.error("[ORAL RECORDING RECOVERY]", error);
    say(
        "Không thể tự khôi phục bản ghi: " + error.message,
        true
    );
}
    await reloadRooms();

    // A room can be closed or taken while the student is choosing.
    // Refresh is manual to avoid changing the selected room mid-flow.
    const notice = host.querySelector("#student-oral-notice");
    if (notice && rooms.length) {
        notice.hidden = false;
        notice.textContent = "Nếu phòng vừa được giáo viên đóng hoặc sinh viên khác vào trước, hãy tải lại trang để cập nhật danh sách.";
    }
}

export function initStudentOralExam() {
    if (studentOralInitialized) return;

    const menuLink = document.getElementById("btnThiVanDap");
    if (!menuLink) {
        console.warn("[student-oral-exam] Không tìm thấy nút btnThiVanDap.");
        return;
    }

    studentOralInitialized = true;
    menuLink.addEventListener("click", event => {
        event.preventDefault();
        openStudentOralExam();
    });

    const main = document.querySelector(".center-stage");
    main?.addEventListener("click", event => {
        if (!event.target.closest("[data-oral-student-home]")) return;
        if (oralSession) {
            oralSession.stop();
            oralSession = null;
        }
        setOralViewVisible(false);
    });
}