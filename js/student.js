
import { auth, db } from "../scripts/firebaseConfig.js";
import { onAuthStateChanged, signOut} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { setMainDefaultView } from "./main.js";
import { resolveMediaUrl } from "../scripts/mediaService.js";
import { startStudentIntegritySession } from "./student-integrity.js";

const API_BASE = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

const DEFAULT_AVATAR = "SV";
const AUTO_SAVE_DELAY = 1200;

let currentUser = null;
let currentStudent = null;
let examOptions = null;
let currentState = null;
let currentExam = null;

let selectedTeacher = "";
let selectedSubject = "";
let selectedPeriod = "";

let answers = {};
let essayAnswers = {};

let saveTimer = null;
let clockTimer = null;
let preExamTimer = null;
let receiveRetryTimer = null;
let receiveInFlight = false;
let isSaving = false;
let examLocked = false;
let integrityController = null;
let integrityStartPromise = null;
let examViewInitialized = false;

let panel;
let avatar;
let placeholder;
let nameElement;
let studentName;
let classElement;
let authActions;
let logoutButton;

let teacherSelect;
let subjectSelect;
let periodSelect;
let examView;
let mainElement;

let selectionRequestId = 0;

const $ = (selector, root = document) => root.querySelector(selector);

function escapeHTML(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function showMessage(message, type = "info") {
    const area = $("#student-exam-message");
    if (!area) {
        alert(message);
        return;
    }

    area.textContent = message;
    area.className = `student-exam-message ${type}`;
    area.hidden = false;
}

function clearMessage() {
    const area = $("#student-exam-message");
    if (area) {
        area.hidden = true;
        area.textContent = "";
    }
}

function formatDate(value) {
    if (!value) return "Chưa có thông tin";

    const date = parseDate(value);
    if (!date) return String(value);

    return date.toLocaleString("vi-VN");
}


function parseDate(value) {
    if (!value) return null;

    if (typeof value === "number") {
        return new Date(value < 1e12 ? value * 1000 : value);
    }

    if (typeof value === "string") {
        const normalized = value.trim();

        // Định dạng: 11:54:00 20/12/2026
        const vietnamDateTime = normalized.match(
            /^(\d{1,2}):(\d{2}):(\d{2})\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/
        );

        if (vietnamDateTime) {
            const [, hour, minute, second, day, month, year] =
                vietnamDateTime;

            return new Date(
                Number(year),
                Number(month) - 1,
                Number(day),
                Number(hour),
                Number(minute),
                Number(second)
            );
        }

        // Định dạng: 20/12/2026
        const vietnamDate = normalized.match(
            /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/
        );

        if (vietnamDate) {
            const [, day, month, year] = vietnamDate;

            return new Date(
                Number(year),
                Number(month) - 1,
                Number(day)
            );
        }

        if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
            return new Date(`${normalized}T00:00:00`);
        }

        const result = new Date(normalized);
        return Number.isNaN(result.getTime()) ? null : result;
    }

    return null;
}


function getExamStart() {
    return parseDate(currentExam?.ngayThi);
}

function getExamEnd() {
    return parseDate(currentExam?.ngayKetThuc);
}

function getRemainingSeconds() {
    const end = getExamEnd();
    if (!end) return 0;

    return Math.max(0, Math.floor((end.getTime() - Date.now()) / 1000));
}

function formatDuration(seconds) {
    const safe = Math.max(0, seconds);
    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;

    return [
        String(hours).padStart(2, "0"),
        String(minutes).padStart(2, "0"),
        String(secs).padStart(2, "0")
    ].join(":");
}

async function apiRequest(endpoint, method = "GET", body = null) {
    if (!auth.currentUser) {
        throw new Error("Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.");
    }

    const token = await auth.currentUser.getIdToken();

    const response = await fetch(`${API_BASE}/${endpoint}`, {
        method,
        headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { "Content-Type": "application/json" } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
    });

    let result;

    try {
        result = await response.json();
    } catch {
        throw new Error("Máy chủ trả về dữ liệu không hợp lệ.");
    }

    if (!response.ok || result.success === false) {
        throw new Error(
            result.message || `Lỗi máy chủ (${response.status}).`
        );
    }

    return result;
}

// =====================================================
// TẢI ẢNH ĐỀ THI TỪ GOOGLE DRIVE
// =====================================================
const examMediaObjectUrls = new Map();

function releaseExamMediaUrls() {
    examMediaObjectUrls.forEach(url => URL.revokeObjectURL(url));
    examMediaObjectUrls.clear();
}

async function loadExamDriveMedia(container) {
    if (!container || !auth.currentUser) return;

    const elements = [
        ...container.querySelectorAll(
            "img[data-drive-file-id],audio[data-drive-file-id],video[data-drive-file-id]"
        )
    ];

    if (!elements.length) return;

    const token = await auth.currentUser.getIdToken();

    await Promise.all(elements.map(async element => {
        const fileId = element.dataset.driveFileId;
        const role = element.dataset.driveRole;
        const category = element.dataset.driveCategory;
        const kind = element.dataset.driveKind ||
            (element.tagName === "IMG" ? "image" :
                element.tagName === "AUDIO" ? "audio" : "video");

        if (!fileId || role !== "Teacher") return;

        const cacheKey = `${category}/${fileId}`;
        try {
            let objectUrl = examMediaObjectUrls.get(cacheKey);

            if (!objectUrl) {
                let requestUrl;

                if (category === "Exam") {
                    const params = new URLSearchParams({
                        teacherUid: currentExam?.teacherUid || "",
                        examId: currentExam?.examId || "",
                        monhoc: currentExam?.monhoc || "",
                        kythi: currentExam?.kythi || "",
                        examForm: currentExam?.examForm || "regular",
                        fileId
                    });
                    requestUrl = `${API_BASE}/student-exam-media-download?${params}`;
                } else if (category === "Imageslession" && kind === "image") {
                    const params = new URLSearchParams({
                        role,
                        category,
                        fileId,
                        disposition: "inline"
                    });
                    requestUrl = `${API_BASE}/google-drive/download?${params}`;
                } else {
                    return;
                }

                const response = await fetch(requestUrl, {
                    method: "GET",
                    headers: { Authorization: `Bearer ${token}` },
                    cache: "no-store"
                });

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                const blob = await response.blob();
                if (
                    (kind === "image" && !blob.type.startsWith("image/")) ||
                    (kind === "audio" && !blob.type.startsWith("audio/")) ||
                    (kind === "video" && !blob.type.startsWith("video/"))
                ) {
                    throw new Error("Loại tệp tải về không khớp với nội dung media.");
                }

                objectUrl = URL.createObjectURL(blob);
                examMediaObjectUrls.set(cacheKey, objectUrl);
            }

            if (!element.isConnected) return;
            element.src = objectUrl;

            if (element.tagName === "AUDIO" || element.tagName === "VIDEO") {
                element.load();
            }
        } catch (error) {
            console.error("[STUDENT EXAM MEDIA] Không tải được media:", fileId, error);
            if (element.tagName === "IMG") {
                element.alt = "Không tải được ảnh đề thi";
            }
        }
    }));
}

function showDefault() {
    if (avatar) {
        avatar.removeAttribute("src");
        avatar.style.display = "none";
    }

    if (placeholder) {
        placeholder.textContent = DEFAULT_AVATAR;
        placeholder.style.display = "block";
    }

    if (nameElement) nameElement.textContent = "Khu vực sinh viên";
    if (studentName) studentName.textContent = "Xin chào, bạn!";

    if (classElement) {
        classElement.textContent = "";
        classElement.hidden = true;
    }

    if (authActions) authActions.hidden = false;
    if (logoutButton) logoutButton.hidden = true;
}

function showProfile(profile, username = "") {
    const fullName =
        profile?.fullName?.trim() || username || "Sinh viên";

    const avatarUrl =
        profile?.avatar?.secureUrl ||
        profile?.avatar?.url ||
        profile?.avatarUrl ||
        "";

    const className = profile?.className?.trim() || "";
    const userUid = currentUser?.uid;

    if (nameElement) nameElement.textContent = fullName;
    if (studentName) studentName.textContent = fullName;

    if (classElement) {
        classElement.textContent = className
            ? `Lớp: ${className}`
            : "Lớp: Chưa cập nhật";
        classElement.hidden = false;
    }

    if (avatar) {
        avatar.removeAttribute("src");
        avatar.style.display = "none";
    }

    if (placeholder) {
        placeholder.textContent =
            fullName.charAt(0).toUpperCase() || DEFAULT_AVATAR;
        placeholder.style.display = "block";
    }

    if (avatarUrl && avatar) {
        resolveMediaUrl(avatarUrl)
            .then(displayUrl => {
                // Không hiển thị ảnh cũ nếu tài khoản đã đăng xuất
                // hoặc chuyển sang tài khoản khác.
                if (!currentUser || currentUser.uid !== userUid) return;

                if (!displayUrl) return;

                avatar.src = displayUrl;
                avatar.style.display = "block";

                if (placeholder) {
                    placeholder.style.display = "none";
                }
            })
            .catch(error => {
                console.error(
                    "Không thể tải avatar sinh viên trên trang chủ:",
                    error
                );
            });

        avatar.onerror = () => {
            avatar.style.display = "none";

            if (placeholder) {
                placeholder.textContent =
                    fullName.charAt(0).toUpperCase() || DEFAULT_AVATAR;
                placeholder.style.display = "block";
            }
        };
    }

    if (authActions) authActions.hidden = true;
    if (logoutButton) logoutButton.hidden = false;
}


function createExamView() {
    if (examView) return;

    mainElement = document.querySelector(".center-stage");
    if (!mainElement) return;
    examView = document.createElement("section");
    examView.id = "student-exam-view";
    examView.className = "student-exam-view";
    examView.hidden = true;

    examView.innerHTML = `
        <div class="student-exam-header">
            <div>
                <h2>KIỂM TRA TRẮC NGHIỆM - TỔNG HỢP</h2>
                <p>Chọn giảng viên, môn thi và kỳ thi để bắt đầu</p>
            </div>
            <button type="button" class="student-exam-btn secondary"
                id="student-exam-home">Về trang chủ</button>
        </div>

        <div id="student-exam-message" class="student-exam-message"
            hidden></div>

        <div id="student-exam-selection" class="student-exam-card">
            <h3>Thông tin kỳ thi</h3>
            <div class="student-exam-fields">
                <div>
                    <label for="student-exam-teacher">Giảng viên</label>
                    <select id="student-exam-teacher">
                        <option value="">Đang tải...</option>
                    </select>
                </div>
                <div>
                    <label for="student-exam-subject">Môn thi</label>
                    <select id="student-exam-subject" disabled>
                        <option value="">Chọn môn thi</option>
                    </select>
                </div>
                <div>
                    <label for="student-exam-period">Kỳ thi</label>
                    <select id="student-exam-period" disabled>
                        <option value="">Chọn kỳ thi</option>
                    </select>
                </div>
            </div>

            <div class="student-exam-actions">
                <button type="button" class="student-exam-btn"
                    id="student-exam-refresh">Tải danh sách kỳ thi</button>
            </div>
        </div>

        <div id="student-exam-draw-area" class="student-exam-card"
            hidden>
            <h3>Bốc thăm mã đề</h3>
	<p id="student-exam-draw-info"></p>
	<div id="student-exam-pre-countdown"
    class="student-exam-pre-countdown" hidden>
    <span class="student-exam-pre-label">
        THỜI GIAN ĐẾN KHI BẮT ĐẦU
    </span>
    <strong id="student-exam-pre-timer">00:00:00</strong>
    <span id="student-exam-pre-note">
        Mã đề đã được xác nhận. Khi đến giờ thi, nhấn Vào thi.
    </span>
</div>

<div class="student-exam-actions">
    <button type="button" class="student-exam-btn"
        id="student-exam-draw">Bốc thăm mã đề</button>

    <button type="button" class="student-exam-btn secondary"
        id="student-exam-choose" hidden>Chọn đề</button>

    <button type="button" class="student-exam-btn"
        id="student-exam-enter" hidden>Vào thi</button>
</div>
        </div>

        <div id="student-exam-paper" hidden></div>
    `;

    mainElement.appendChild(examView);

    $("#student-exam-home").addEventListener("click", closeExamView);
    $("#student-exam-refresh").addEventListener("click", loadExamOptions);

    $("#student-exam-teacher").addEventListener("change", event => {
        selectedTeacher = event.target.value;
        selectedSubject = "";
        selectedPeriod = "";
        renderSubjects();
        updateSelection();
    });

    $("#student-exam-subject").addEventListener("change", event => {
        selectedSubject = event.target.value;
        selectedPeriod = "";
        renderPeriods();
        updateSelection();
    });

    $("#student-exam-period").addEventListener("change", event => {
        selectedPeriod = event.target.value;
        updateSelection();
    });

	$("#student-exam-draw").addEventListener("click", drawExam);
	$("#student-exam-choose").addEventListener("click", selectExam);
	$("#student-exam-enter").addEventListener("click", enterExam);

    examViewInitialized = true;
}

async function startCurrentExamIntegrity() {
    if (!currentExam || examLocked || integrityController) return;
    if (integrityStartPromise) return integrityStartPromise;

    integrityStartPromise = startStudentIntegritySession({
        activityType: "exam",
        activityId: currentState?.currentExamId,
        teacherUid: selectedTeacher,
        root: examView
    }).then(controller => {
        // Đóng/mở giao diện thi không làm thay đổi vòng đời SIEP.
        integrityController = controller;
        return controller;
    }).finally(() => {
        integrityStartPromise = null;
    });

    return integrityStartPromise;
}

async function endCurrentExamIntegrity(reason = "unknown") {
    let controller = integrityController;

    if (!controller && integrityStartPromise) {
        try {
            controller = await integrityStartPromise;
        } catch (error) {
            console.warn("[SIEP] Không chờ được phiên giám sát:", error);
        }
    }

    controller = controller || integrityController;
    if (!controller) return false;

    const ended = await controller.end(reason);

    // Chỉ bỏ controller sau khi Worker xác nhận phiên đã ended.
    if (ended && integrityController === controller) {
        integrityController = null;
    }

    return ended;
}

function openExamView() {
    createExamView();
    if (!examView) return;

    setMainDefaultView(false);

    const hero = mainElement.querySelector(".hero-slider");
    const welcome = mainElement.querySelector(".welcome-card");
    const heading = mainElement.querySelector(".stage-heading");

    if (hero) hero.hidden = true;
    if (welcome) welcome.hidden = true;
    if (heading) heading.hidden = true;

    examView.hidden = false;
    if (currentExam && !examLocked) {
    void startCurrentExamIntegrity();
    }

    if (currentUser) loadExamOptions();
}

function closeExamView() {
    if (!examView || !mainElement) return;
    releaseExamMediaUrls();

    // Đóng giao diện không kết thúc phiên SIEP; chỉ nộp bài mới kết thúc.
     examView.hidden = true;

    const hero = mainElement.querySelector(".hero-slider");
    const welcome = mainElement.querySelector(".welcome-card");
    const heading = mainElement.querySelector(".stage-heading");

    if (hero) hero.hidden = false;
    if (welcome) welcome.hidden = false;
    if (heading) heading.hidden = false;

    setMainDefaultView(true);
}

async function loadExamOptions() {
    if (!currentUser) {
        showMessage("Anh/chị cần đăng nhập tài khoản sinh viên.", "error");
        return;
    }

    clearMessage();

    const refreshButton = $("#student-exam-refresh");
    refreshButton.disabled = true;
    refreshButton.textContent = "Đang tải...";

    try {
        const result = await apiRequest("student-exam-options");

        examOptions = result;

// Kiểm tra lại các lựa chọn cũ sau khi tải danh sách.
const teacherExists = (result.teachers || []).some(
    item => item.teacherUid === selectedTeacher
);

if (!teacherExists) {
    selectedTeacher = "";
    selectedSubject = "";
    selectedPeriod = "";
}

const subjectExists = (result.subjects || []).some(
    item =>
        item.teacherUid === selectedTeacher &&
        item.id === selectedSubject
);

if (!subjectExists) {
    selectedSubject = "";
    selectedPeriod = "";
}

const periodExists = (result.exams || []).some(
    item =>
        item.teacherUid === selectedTeacher &&
        item.monhoc === selectedSubject &&
        item.kythi === selectedPeriod
);

if (!periodExists) {
    selectedPeriod = "";
}

renderTeachers();
renderSubjects();
renderPeriods();

        $("#student-exam-draw-area").hidden = true;
        $("#student-exam-paper").hidden = true;

        if (!result.exams?.length) {
            showMessage(
                "Hiện chưa có kỳ thi phù hợp với lớp của sinh viên.",
                "info"
            );
        }
    } catch (error) {
        showMessage(error.message, "error");
    } finally {
        refreshButton.disabled = false;
        refreshButton.textContent = "Tải danh sách kỳ thi";
    }
}

function renderTeachers() {
    const select = $("#student-exam-teacher");
    if (!select) return;

    const teachers = examOptions?.teachers || [];

    select.innerHTML =
        `<option value="">-- Chọn giảng viên --</option>` +
        teachers.map(item => `
            <option value="${escapeHTML(item.teacherUid)}">
                ${escapeHTML(item.teacherName)}
            </option>
        `).join("");

    select.value = selectedTeacher;
}

function renderSubjects() {
    const select = $("#student-exam-subject");
    if (!select) return;

    const subjects = (examOptions?.subjects || []).filter(
        item => item.teacherUid === selectedTeacher
    );

    select.innerHTML =
        `<option value="">-- Chọn môn thi --</option>` +
        subjects.map(item => `
            <option value="${escapeHTML(item.id)}">
                ${escapeHTML(item.name)}
            </option>
        `).join("");

    select.disabled = !selectedTeacher;
    select.value = selectedSubject;
}

function renderPeriods() {
    const select = $("#student-exam-period");
    if (!select) return;

    const exams = getSelectedExams(false);

    const periods = new Map();

    exams.forEach(exam => {
        if (!periods.has(exam.kythi)) {
            periods.set(exam.kythi, exam.kythi_name || exam.kythi);
        }
    });

    select.innerHTML =
        `<option value="">-- Chọn kỳ thi --</option>` +
        [...periods.entries()].map(([id, name]) => `
            <option value="${escapeHTML(id)}">
                ${escapeHTML(name)}
            </option>
        `).join("");

    select.disabled = !selectedSubject;
    select.value = selectedPeriod;
}

function getSelectedExams(includePeriod = false) {
    return (examOptions?.exams || []).filter(exam => {
        const matchesTeacher =
            exam.teacherUid === selectedTeacher;

        const matchesSubject =
            exam.monhoc === selectedSubject;

        const matchesPeriod =
            !includePeriod || exam.kythi === selectedPeriod;

        return matchesTeacher && matchesSubject && matchesPeriod;
    });
}

function getSelectionBody() {
    return {
        teacherUid: selectedTeacher,
        monhoc: selectedSubject,
        kythi: selectedPeriod
    };
}


function getSelectedExamInfo() {
    return getSelectedExams(true)[0] || null;
}

function hidePreExamCountdown() {
    const box = $("#student-exam-pre-countdown");
    if (box) box.hidden = true;

    clearInterval(preExamTimer);
    preExamTimer = null;
}

function scheduleReceiveRetry() {
    if (examLocked || currentExam || receiveRetryTimer) return;

    clearTimeout(receiveRetryTimer);

    receiveRetryTimer = setTimeout(() => {
        receiveRetryTimer = null;
        receiveExam(true);
    }, 5000);
}

function startPreExamCountdown(startValue) {
    if (examLocked || currentExam) return;

    const box = $("#student-exam-pre-countdown");
    const timer = $("#student-exam-pre-timer");
    const note = $("#student-exam-pre-note");
    const label = box?.querySelector(".student-exam-pre-label");

    const drawButton = $("#student-exam-draw");
    const chooseButton = $("#student-exam-choose");
    const enterButton = $("#student-exam-enter");

    if (!box || !timer) return;

    const start = parseDate(
        startValue || getSelectedExamInfo()?.ngayThi
    );

    if (!start) {
        box.hidden = false;
        timer.textContent = "--:--:--";

        if (note) {
            note.textContent = "Không xác định được giờ bắt đầu kỳ thi.";
        }

        return;
    }

    clearInterval(preExamTimer);
    preExamTimer = null;

    const update = () => {
        if (examLocked || currentExam) {
            hidePreExamCountdown();
            return;
        }

        const now = Date.now();
        const startTime = start.getTime();
        const end = parseDate(
            getSelectedExamInfo()?.ngayKetThuc
        );

        const remaining = Math.ceil((startTime - now) / 1000);

        // Chưa đến giờ thi.
        if (remaining > 0) {
            box.hidden = false;
            timer.textContent = formatDuration(remaining);

            if (label) {
                label.textContent = "THỜI GIAN ĐẾN KHI BẮT ĐẦU";
            }

            if (note) {
                note.textContent =
                    "Mã đề đã được xác nhận. Khi đến giờ thi, nhấn Vào thi.";
            }

            if (drawButton) drawButton.hidden = true;
            if (chooseButton) chooseButton.hidden = true;
            if (enterButton) enterButton.hidden = true;

            return;
        }

        // Đã đến giờ thi.
        timer.textContent = "00:00:00";

        if (label) {
            label.textContent = "ĐÃ ĐẾN GIỜ THI";
        }

        box.hidden = false;

        if (drawButton) drawButton.hidden = true;
        if (chooseButton) chooseButton.hidden = true;

        const tooLate = now > startTime + 30 * 60 * 1000;
        const ended = end && now > end.getTime();

        if (tooLate || ended) {
            if (enterButton) enterButton.hidden = true;

            if (note) {
                note.textContent = ended
                    ? "Kỳ thi đã kết thúc."
                    : "Quá thời gian quy định để làm bài thi.";
            }

            showMessage(
                ended
                    ? "Kỳ thi đã kết thúc."
                    : "Quá thời gian quy định để làm bài thi.",
                "error"
            );

            clearInterval(preExamTimer);
            preExamTimer = null;
            return;
        }

        if (enterButton) {
            enterButton.hidden = false;
            enterButton.disabled = false;
            enterButton.textContent = "Vào thi";
        }

        if (note) {
            note.textContent =
                "Đã đến giờ thi. Nhấn Vào thi để nhận nội dung đề.";
        }

        clearInterval(preExamTimer);
        preExamTimer = null;
    };

    box.hidden = false;
    update();

    if (!currentExam && !examLocked && preExamTimer === null) {
        preExamTimer = setInterval(update, 1000);
    }
}


function updateSelection() {
    releaseExamMediaUrls();
    // Hủy hiệu lực các yêu cầu tải trạng thái trước đó.
    selectionRequestId++;

    // Không giữ đề hoặc bài làm của lựa chọn cũ.
    currentState = null;
    currentExam = null;
    answers = {};
    essayAnswers = {};
    examLocked = false;

    clearTimeout(saveTimer);
    clearInterval(clockTimer);
    clearInterval(preExamTimer);
    preExamTimer = null;

    clearTimeout(receiveRetryTimer);
    receiveRetryTimer = null;
    receiveInFlight = false;

    const paper = $("#student-exam-paper");
    const drawArea = $("#student-exam-draw-area");
    const selection = $("#student-exam-selection");

    if (paper) {
        paper.innerHTML = "";
        paper.hidden = true;
    }

    if (selection) selection.hidden = false;

    const valid = Boolean(
        selectedTeacher &&
        selectedSubject &&
        selectedPeriod &&
        getSelectedExams(true).length
    );

    if (drawArea) drawArea.hidden = !valid;

    if (!valid) {
        clearMessage();
        return;
    }

    loadCurrentState();
}


async function loadCurrentState() {
    const requestId = selectionRequestId;
    clearMessage();

    try {
        const result = await apiRequest(
            "student-exam-state",
            "POST",
            getSelectionBody()
        );

        if (requestId !== selectionRequestId) return;

        currentState = result.exists ? result.state : null;

        const drawInfo = $("#student-exam-draw-info");
        const drawButton = $("#student-exam-draw");
        const chooseButton = $("#student-exam-choose");
        const enterButton = $("#student-exam-enter");

        if (!currentState) {
            hidePreExamCountdown();

            drawInfo.textContent =
                "Sinh viên chưa bốc thăm mã đề trong kỳ thi này.";

            drawButton.hidden = false;
            drawButton.disabled = false;
            drawButton.textContent = "Bốc thăm mã đề";

            chooseButton.hidden = true;
            enterButton.hidden = true;
            return;
        }

        const count = Number(currentState.drawCount || 0);
        const code = currentState.currentMaDe || "Chưa có";

        drawInfo.textContent =
            `Mã đề hiện tại: ${code}. Đã bốc ${count}/3 lần.`;

        // Bài thi đã nộp.
        if (currentState.status === "submitted") {
            hidePreExamCountdown();

            drawButton.hidden = true;
            chooseButton.hidden = true;
            enterButton.hidden = true;

            currentExam = currentState.examSnapshot || null;

            restoreAnswers(currentState);
            examLocked = true;

            if (currentExam) {
                renderExamPaper();
                showSubmissionResult(currentState.submission);
            } else {
                showMessage(
                    "Bài thi đã được nộp nhưng không tìm thấy bản lưu đề thi. Vui lòng liên hệ giáo viên.",
                    "error"
                );
            }

            return;
        }

       
        // Đã có bản chụp đề: khôi phục bài thi và phiên SIEP.
if (currentState.examSnapshot) {
    hidePreExamCountdown();

    drawButton.hidden = true;
    chooseButton.hidden = true;
    enterButton.hidden = true;

    currentExam = currentState.examSnapshot;

    restoreAnswers(currentState);
    renderExamPaper();

    examLocked = false;

    // Refresh: kết nối lại phiên SIEP cũ.
    await startCurrentExamIntegrity();

    return;
}

        const selected = Boolean(
            currentState.selectedAt ||
            currentState.status === "selected" ||
            currentState.status === "received"
        );

        // Chưa xác nhận mã đề: vẫn được bốc lại và chọn đề.
        if (!selected) {
            hidePreExamCountdown();

            drawButton.hidden = false;
            drawButton.disabled = count >= 3;
            drawButton.textContent = count >= 3
                ? "Đã hết lượt bốc"
                : count > 0
                    ? "Bốc thăm lại mã đề"
                    : "Bốc thăm mã đề";

            chooseButton.hidden = !currentState.currentExamId;
            chooseButton.disabled = false;
            chooseButton.textContent = "Chọn đề";

            enterButton.hidden = true;
            return;
        }

        // Đã xác nhận: khóa bốc lại và khóa chọn lần nữa.
        drawButton.hidden = true;
        chooseButton.hidden = true;

        const selectedExam = getSelectedExamInfo();

        if (!selectedExam) {
            enterButton.hidden = true;
            showMessage(
                "Không tìm thấy thông tin kỳ thi đã chọn.",
                "error"
            );
            return;
        }

        const start = parseDate(selectedExam.ngayThi);
        const end = parseDate(selectedExam.ngayKetThuc);

        if (!start || !end) {
            enterButton.hidden = true;
            showMessage("Thời gian thi chưa hợp lệ.", "error");
            return;
        }

        const now = Date.now();
        const startTime = start.getTime();

        // Đã xác nhận trước giờ thi: tiếp tục đếm ngược.
        if (now < startTime) {
            enterButton.hidden = true;
            startPreExamCountdown(selectedExam.ngayThi);
            return;
        }

        hidePreExamCountdown();

        // Quá 30 phút hoặc đã hết giờ.
        if (
            now > startTime + 30 * 60 * 1000 ||
            now > end.getTime()
        ) {
            enterButton.hidden = true;

            showMessage(
                now > end.getTime()
                    ? "Kỳ thi đã kết thúc."
                    : "Quá thời gian quy định để làm bài thi.",
                "error"
            );

            return;
        }

        // Đã xác nhận và đang trong thời gian được phép vào thi.
        enterButton.hidden = false;
        enterButton.disabled = false;
        enterButton.textContent = "Vào thi";

    } catch (error) {
        if (requestId !== selectionRequestId) return;
        showMessage(error.message, "error");
    }
}

async function drawExam() {
    const button = $("#student-exam-draw");

    if (!button || button.disabled) return;

    button.disabled = true;
    button.textContent = "Đang bốc thăm...";

    try {
        const result = await apiRequest(
            "student-exam-draw",
            "POST",
            getSelectionBody()
        );

        currentState = {
            ...(currentState || {}),
            drawCount: result.drawCount,
            currentMaDe: result.maDe,
            currentExamId: result.examId,
            selectedAt: null,
            status: result.status
        };

        $("#student-exam-draw-info").textContent =
            `Mã đề được chọn: ${result.maDe}. ` +
            `Lượt bốc: ${result.drawCount}/${result.maxDraws}.`;

        showMessage(
            result.message || "Bốc thăm mã đề thành công.",
            "success"
        );

        await loadCurrentState();

    } catch (error) {
        showMessage(error.message, "error");

    } finally {
        const count = Number(currentState?.drawCount || 0);

        const canRedraw =
            !currentState?.selectedAt &&
            currentState?.status !== "selected" &&
            currentState?.status !== "received" &&
            currentState?.status !== "submitted" &&
            count < 3;

        button.disabled = !canRedraw;

        button.textContent = count >= 3
            ? "Đã hết lượt bốc"
            : "Bốc thăm lại mã đề";
    }
}

async function selectExam() {
    if (!currentState?.currentExamId) {
        showMessage("Anh/chị cần bốc thăm mã đề trước.", "error");
        return;
    }

    if (
        currentState.selectedAt ||
        currentState.status === "selected" ||
        currentState.status === "received"
    ) {
        showMessage("Mã đề đã được xác nhận.", "info");
        return;
    }

    await receiveExam("select");
}

async function enterExam() {
    if (!currentState?.selectedAt &&
        currentState?.status !== "selected" &&
        currentState?.status !== "received") {
        showMessage("Anh/chị cần xác nhận mã đề trước.", "error");
        return;
    }

    await receiveExam("receive");
}

async function receiveExam(action = "receive") {
    const button = action === "select"
        ? $("#student-exam-choose")
        : $("#student-exam-enter");

    const requestId = selectionRequestId;

    if (
        receiveInFlight ||
        examLocked ||
        currentExam ||
        !currentState?.currentExamId
    ) {
        return;
    }

    clearTimeout(receiveRetryTimer);
    receiveRetryTimer = null;

    receiveInFlight = true;

    if (button) {
        button.disabled = true;
        button.textContent = action === "select"
            ? "Đang xác nhận..."
            : "Đang nhận đề...";
    }

    try {
        const result = await apiRequest(
            "student-exam-receive",
            "POST",
            {
                ...getSelectionBody(),
                action
            }
        );

        if (requestId !== selectionRequestId) return;

        // Đã xác nhận mã đề nhưng chưa đến giờ thi.
        if (result.status === "not_started") {
            currentState = {
                ...(currentState || {}),
                status: "selected",
                selectedAt: result.selectedAt ||
                    currentState?.selectedAt ||
                    new Date().toISOString()
            };

            $("#student-exam-draw").hidden = true;
            $("#student-exam-choose").hidden = true;
            $("#student-exam-enter").hidden = true;

            showMessage(
                "Đã xác nhận mã đề. Anh/chị chờ đến giờ thi để vào thi.",
                "success"
            );

            startPreExamCountdown(result.ngayThi);
            return;
        }

        // Quá 30 phút kể từ giờ bắt đầu.
        if (result.status === "too_late") {
            hidePreExamCountdown();

            $("#student-exam-draw").hidden = true;
            $("#student-exam-choose").hidden = true;
            $("#student-exam-enter").hidden = true;

            showMessage("Quá thời gian quy định để làm bài thi.", "error");
            return;
        }

        // Kỳ thi đã kết thúc.
        if (result.status === "ended") {
            hidePreExamCountdown();

            $("#student-exam-draw").hidden = true;
            $("#student-exam-choose").hidden = true;
            $("#student-exam-enter").hidden = true;

            showMessage(
                "Kỳ thi đã kết thúc, không thể bắt đầu làm bài.",
                "error"
            );
            return;
        }

        // Bài thi đã nộp.
        if (result.status === "submitted") {
            hidePreExamCountdown();
            await loadCurrentState();
            return;
        }

        if (!result.exam) {
            throw new Error("Máy chủ chưa trả về nội dung đề thi.");
        }

        hidePreExamCountdown();

        currentExam = result.exam;
		
        currentState = {
            ...(currentState || {}),
            status: "received",
            selectedAt: currentState?.selectedAt ||
                new Date().toISOString(),
            examSnapshot: result.exam
        };

        // Giữ nguyên logic khôi phục đáp án đã kiểm thử.
        restoreAnswers(currentState);

        examLocked = false;
	await startCurrentExamIntegrity();
        renderExamPaper();

        showMessage(
            "Đã nhận đề thi. Chúc anh/chị làm bài tốt!",
            "success"
        );

    } catch (error) {
        if (requestId === selectionRequestId) {
            console.error("Lỗi xác nhận hoặc nhận đề:", error);
            showMessage(error.message, "error");
        }

    } finally {
        receiveInFlight = false;

        if (requestId === selectionRequestId && button) {
            button.disabled = false;

            if (action === "select") {
                button.textContent = "Chọn đề";
            } else {
                button.textContent = "Vào thi";
            }
        }
    }
}


function restoreAnswers(state) {
    const savedAnswers = state?.answers || {};

    answers = {};

    // Firebase RTDB có thể trả object khóa số thành array.
    // Ví dụ: [null, "A", "B", "C"]
    if (Array.isArray(savedAnswers)) {
        savedAnswers.forEach((value, index) => {
            if (
                index > 0 &&
                typeof value === "string" &&
                value.trim() !== ""
            ) {
                answers[String(index)] = value.trim().toUpperCase();
            }
        });
    } else if (
        savedAnswers &&
        typeof savedAnswers === "object"
    ) {
        Object.entries(savedAnswers).forEach(([questionNo, value]) => {
            if (
                questionNo &&
                typeof value === "string" &&
                value.trim() !== ""
            ) {
                answers[questionNo] = value.trim().toUpperCase();
            }
        });
    }

    // Khôi phục bài tự luận.
    const savedEssays = state?.essayAnswers || {};

    essayAnswers = {};

    if (
        savedEssays &&
        typeof savedEssays === "object" &&
        !Array.isArray(savedEssays)
    ) {
        essayAnswers = { ...savedEssays };
    }

    examLocked = state?.status === "submitted";

    console.log(
        "[DEBUG RESTORE] Đáp án sau khi khôi phục:",
        JSON.stringify({
            answers,
            essayAnswers,
            examLocked
        })
    );
}



function getEssays() {
    return Array.isArray(currentExam?.essays)
        ? currentExam.essays
        : [];
}

function getEssayId(item, index) {
    if (typeof item === "string") {
        return `legacy_essay_${index + 1}`;
    }

    return item?.id || `essay_${index + 1}`;
}

function getEssayContent(item) {
    return typeof item === "string"
        ? item
        : item?.content || "";
}

function getQuestionResults() {
    const results = currentState?.submission?.questionResults;

    if (!Array.isArray(results)) return [];

    return results;
}

function getQuestionResultMap() {
    return new Map(
        getQuestionResults().map(item => [
            String(item.questionNo),
            item
        ])
    );
}

function buildOriginalExamHTML() {
    const wrapper = document.createElement("div");
    wrapper.className = "student-exam-original";

    // Giữ nguyên nội dung HTML đề gốc.
    wrapper.innerHTML = currentExam?.noidung || "";

    const resultMap = getQuestionResultMap();
    const paragraphs = [...wrapper.querySelectorAll("p")];

    let currentQuestion = null;

    paragraphs.forEach(paragraph => {
        const paragraphText = paragraph.textContent || "";

        const questionMatch = paragraphText.match(
            /^\s*Câu\s*(\d+)\s*[:.]/i
        );

        if (questionMatch) {
            currentQuestion = questionMatch[1];

            const questionResult = resultMap.get(currentQuestion);

            if (questionResult) {
                const isCorrect = questionResult.isCorrect === true;

                paragraph.classList.add(
                    isCorrect
                        ? "student-question-correct"
                        : "student-question-wrong"
                );

                const marker = document.createElement("span");
                marker.className =
                    `student-answer-result ${isCorrect ? "correct" : "wrong"}`;
                marker.textContent = isCorrect ? "✓" : "✕";
                marker.title = isCorrect ? "Trả lời đúng" : "Trả lời sai";

                paragraph.appendChild(marker);
            }

            return;
        }

        const optionMatch = paragraphText.match(
            /^\s*([A-D])\s*[.)]\s*/
        );

        if (!currentQuestion || !optionMatch) return;

        // Chụp lại số câu ở thời điểm tạo radio.
        // Không dùng trực tiếp biến currentQuestion trong callback.
        const questionNo = currentQuestion;
        const letter = optionMatch[1].toUpperCase();

        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = `student-answer-${questionNo}`;
        radio.value = letter;
        radio.checked = answers[questionNo] === letter;
        radio.disabled = examLocked;

        const label = document.createElement("label");
        label.className = "student-mcq-option";

        if (radio.checked) {
            label.classList.add("is-selected");
        }

        const questionResult = resultMap.get(questionNo);

        if (
            examLocked &&
            questionResult &&
            questionResult.selectedAnswer === letter
        ) {
            const isCorrect = questionResult.isCorrect === true;

            label.classList.add(
                isCorrect ? "is-correct" : "is-wrong"
            );

            const marker = document.createElement("span");
            marker.className =
                `student-answer-result ${isCorrect ? "correct" : "wrong"}`;
            marker.textContent = isCorrect ? "✓" : "✕";

            label.appendChild(radio);

            const originalContent = document.createElement("span");

            while (paragraph.firstChild) {
                originalContent.appendChild(paragraph.firstChild);
            }

            label.append(originalContent, marker);
            paragraph.appendChild(label);
            return;
        }

        // Chuyển nội dung gốc vào nhãn, không viết lại câu hỏi hay đáp án.
        const originalContent = document.createElement("span");

        while (paragraph.firstChild) {
            originalContent.appendChild(paragraph.firstChild);
        }

        label.append(radio, originalContent);
        paragraph.appendChild(label);

        radio.addEventListener("change", () => {
            if (examLocked) return;

            answers[questionNo] = letter;
console.log("[DEBUG ANSWER] Đã chọn đáp án:", {
        questionNo,
        letter,
        answers: { ...answers }
    });
            wrapper.querySelectorAll(
                `input[name="student-answer-${CSS.escape(questionNo)}"]`
            ).forEach(input => {
                input.closest(".student-mcq-option")
                    ?.classList.toggle("is-selected", input.checked);
            });

            scheduleSave();
        });
    });

    return wrapper;
}

function renderEssays(container) {
    const essays = getEssays();

    if (!essays.length) return;

    const heading = document.createElement("h3");
    heading.textContent = "Phần tự luận";
    heading.style.marginTop = "22px";
    container.appendChild(heading);

    essays.forEach((item, index) => {
        const id = getEssayId(item, index);
        const content = getEssayContent(item);

        const card = document.createElement("div");
        card.className = "student-essay-card";

        const title = document.createElement("strong");
        title.textContent = `Câu tự luận ${index + 1}`;

        const copyButton = document.createElement("button");
        copyButton.type = "button";
        copyButton.className = "student-essay-copy";
        copyButton.textContent = "Copy";

        copyButton.addEventListener("click", async () => {
    try {
        // Chuyển nội dung HTML thành văn bản thuần.
        const temp = document.createElement("div");
        temp.innerHTML = content;

        const plainText = temp.innerText || temp.textContent || "";

        await navigator.clipboard.writeText(plainText.trim());

        copyButton.textContent = "Đã copy";

        setTimeout(() => {
            copyButton.textContent = "Copy";
        }, 1500);
    } catch {
        showMessage(
            "Không thể sao chép. Vui lòng chọn và sao chép thủ công.",
            "error"
        );
    }
});

        const question = document.createElement("div");
        question.className = "student-essay-question";
	question.innerHTML = content;

        const textarea = document.createElement("textarea");
        textarea.placeholder = "Nhập nội dung bài làm...";
        textarea.value = essayAnswers[id] || "";
        textarea.dataset.essayId = id;
        textarea.disabled = examLocked;

        textarea.addEventListener("input", () => {
            if (examLocked) return;

            essayAnswers[id] = textarea.value;
            scheduleSave();
        });

        card.append(title, copyButton, question, textarea);

        if (examLocked) {
            const pending = document.createElement("div");
            pending.className = "student-essay-pending";
            pending.textContent =
                "Câu tự luận đang chờ giáo viên chấm.";
            card.appendChild(pending);
        }

        container.appendChild(card);
    });
}

function getExamTeacherName() {
    const teacher = (examOptions?.teachers || []).find(
        item => item.teacherUid === selectedTeacher
    );

    return teacher?.teacherName || currentExam?.teacherName || "Chưa có thông tin";
}

function getExamStudentName() {
    return (
        currentStudent?.fullName ||
        examOptions?.student?.fullName ||
        "Chưa có thông tin"
    );
}

function getExamClassName() {
    return (
        currentStudent?.className ||
        examOptions?.student?.className ||
        "Chưa có thông tin"
    );
}

function getExamTypeName() {
    const type = String(currentExam?.examType || "").toLowerCase();

    if (type.includes("practice") || type.includes("luyen")) {
        return "LUYỆN TẬP";
    }

    return "KIỂM TRA";
}

function appendInfoItem(container, label, value) {
    const item = document.createElement("div");
    item.className = "student-exam-info-item";

    const caption = document.createElement("span");
    caption.textContent = label;

    const strong = document.createElement("strong");
    strong.textContent =
        value === undefined || value === null || value === ""
            ? "Chưa có thông tin"
            : String(value);

    item.append(caption, strong);
    container.appendChild(item);
}

function renderExamPaper() {
    if (!examView || !currentExam) return;

    const paper = $("#student-exam-paper");
    paper.hidden = false;

    $("#student-exam-selection").hidden = true;
    $("#student-exam-draw-area").hidden = true;

    releaseExamMediaUrls();
    paper.innerHTML = "";

    const header = document.createElement("div");
    header.className = "student-exam-card";

    const title = document.createElement("h2");
    title.textContent = "THÔNG TIN BÀI THI";

    const type = document.createElement("p");
    type.textContent = getExamTypeName();
    type.style.fontWeight = "800";
    type.style.fontSize = "19px";

    const infoGrid = document.createElement("div");
    infoGrid.className = "student-exam-info-grid";

    appendInfoItem(infoGrid, "Họ tên thí sinh", getExamStudentName());
    appendInfoItem(infoGrid, "Giáo viên", getExamTeacherName());
    appendInfoItem(infoGrid, "Lớp", getExamClassName());

    appendInfoItem(
        infoGrid,
        "Môn thi",
        currentExam.monhoc_name || currentExam.monhoc || selectedSubject
    );

    appendInfoItem(
        infoGrid,
        "Kỳ thi",
        currentExam.kythi_name || currentExam.kythi || selectedPeriod
    );

    appendInfoItem(
        infoGrid,
        "Mã đề",
        currentExam.maDe || currentState?.currentMaDe
    );

    appendInfoItem(
        infoGrid,
        "Ngày thi",
        formatDate(currentExam.ngayThi)
    );

        // Điểm theo cấu hình của giáo viên.
    const submission = currentState?.submission || {};

    const diemTN = Number(currentExam.diemTN || 0);
    const diemTL = Number(currentExam.diemTL || 0);

    // Xác định bài tự luận còn chờ chấm hay không.
    // Không dựa riêng vào diemTL vì máy chủ có thể trả về 0
    // trong khi bài vẫn đang chờ giáo viên chấm.
    const hasEssays = getEssays().length > 0;

    const waitingEssay = Boolean(
        examLocked &&
        hasEssays &&
        (
            submission.gradingStatus === "waiting_essay" ||
            submission.diemTL === null ||
            submission.diemTL === undefined
        )
    );

    appendInfoItem(
        infoGrid,
        "Điểm trắc nghiệm (TN)",
        examLocked
            ? (submission.diemTN ?? "Chưa có thông tin")
            : diemTN
    );

    appendInfoItem(
        infoGrid,
        "Điểm tự luận (TL)",
        !examLocked
            ? diemTL
            : waitingEssay
                ? "Chờ giáo viên chấm"
                : (submission.diemTL ?? 0)
    );

    // Trước khi nộp: hiển thị tổng điểm tối đa.
    // Sau khi nộp, nếu TL chưa chấm: chỉ tính điểm TN.
    // Sau khi chấm TL: tính TN + TL.
    const totalScore = !examLocked
        ? diemTN + diemTL
        : waitingEssay
            ? Number(submission.diemTN || 0)
            : (
                submission.tongDiem ??
                (
                    Number(submission.diemTN || 0) +
                    Number(submission.diemTL || 0)
                )
            );

    appendInfoItem(
        infoGrid,
        "Tổng điểm",
        totalScore
    );

    const timerRow = document.createElement("div");
    timerRow.className = "student-exam-status";
    timerRow.style.marginTop = "18px";

    const timerLabel = document.createElement("span");
    timerLabel.textContent = examLocked
        ? "Trạng thái bài thi:"
        : "Thời gian còn lại:";

    const timer = document.createElement("span");
    timer.className = "student-exam-timer";
    timer.id = "student-exam-countdown";

    if (examLocked) {
        timer.textContent = "Đã nộp bài";
        timer.style.color = "#15803d";
    }

    timerRow.append(timerLabel, timer);

    header.append(title, type, infoGrid, timerRow);

    const endText = document.createElement("p");
    endText.textContent =
        `Thời gian kết thúc: ${formatDate(currentExam.ngayKetThuc)}`;
    endText.style.marginTop = "12px";

    header.appendChild(endText);
    paper.appendChild(header);

    const originalHeading = document.createElement("h3");
    originalHeading.textContent = "NỘI DUNG ĐỀ THI";
    originalHeading.style.margin = "20px 0 12px";

    paper.appendChild(originalHeading);

    const original = buildOriginalExamHTML();
	paper.appendChild(original);

	renderEssays(paper);

	// Tải ảnh trong cả nội dung trắc nghiệm và tự luận.
	loadExamDriveMedia(paper);

    const actions = document.createElement("div");
    actions.className = "student-exam-actions";

    const saveStatus = document.createElement("span");
    saveStatus.id = "student-exam-save-status";
    saveStatus.textContent = examLocked
        ? "Bài thi đã được nộp và khóa chỉnh sửa."
        : "Bài làm được tự động lưu.";

    actions.appendChild(saveStatus);

    if (!examLocked) {
        const saveButton = document.createElement("button");
        saveButton.type = "button";
        saveButton.className = "student-exam-btn secondary";
        saveButton.textContent = "Lưu bài";
        saveButton.addEventListener("click", () => saveAnswers(true));

        const submitButton = document.createElement("button");
        submitButton.type = "button";
        submitButton.className = "student-exam-btn danger";
        submitButton.textContent = "Nộp bài";
submitButton.addEventListener("click", () => submitExam(false));

        actions.append(saveButton, submitButton);
    }

    paper.appendChild(actions);

    if (!examLocked) {
        startClock();
    } else {
        clearInterval(clockTimer);
    }
}

function scheduleSave() {
    if (examLocked || !currentExam) return;

    clearTimeout(saveTimer);

    const status = $("#student-exam-save-status");
    if (status) status.textContent = "Đang chờ lưu...";

    saveTimer = setTimeout(() => {
        saveAnswers(false);
    }, AUTO_SAVE_DELAY);
}


async function saveAnswers(showResult = false) {
    if (examLocked || !currentExam || isSaving) return;

    clearTimeout(saveTimer);
    isSaving = true;

    const status = $("#student-exam-save-status");
    if (status) status.textContent = "Đang lưu...";

    try {
        const payload = {
            ...getSelectionBody(),
            answers: { ...answers },
            essayAnswers: { ...essayAnswers }
        };

        console.log("[DEBUG SAVE] Dữ liệu chuẩn bị gửi:", {
            answers: payload.answers,
            essayAnswers: payload.essayAnswers
        });

        const result = await apiRequest(
            "student-exam-save",
            "POST",
            payload
        );

        console.log("[DEBUG SAVE] Máy chủ xác nhận:", result);

        if (status) status.textContent = "Đã lưu bài làm";

        if (showResult) {
            showMessage("Đã lưu bài làm thành công.", "success");
        }
    } catch (error) {
        if (status) status.textContent = "Lưu chưa thành công";

        if (showResult) {
            showMessage(error.message, "error");
        }

        console.error("Lỗi lưu bài thi:", error);
    } finally {
        isSaving = false;
    }
}



async function submitExam(autoSubmit = false) {
    if (examLocked || !currentExam) return;

    // Xác nhận trước khi sinh viên chủ động nộp bài
    if (!autoSubmit) {
        const confirmed = confirm(
            "Hãy kiểm tra lại thật kỹ trước khi nhấn OK nộp bài - Bài đã nộp không thể đính chính - Bạn nên dò lại một lần nữa trước khi nhân OK nha !"
        );

        if (!confirmed) return;
    }

    clearTimeout(saveTimer);
    clearInterval(clockTimer);
    clockTimer = null;

    const buttons = $("#student-exam-paper")
        ?.querySelectorAll("button");

    buttons?.forEach(button => {
        button.disabled = true;
    });

    try {

	// Chờ cả trường hợp phiên giám sát vẫn đang khởi tạo.
	await endCurrentExamIntegrity("submitted");

        const result = await apiRequest("student-exam-submit", "POST", {
            ...getSelectionBody(),
            answers,
            essayAnswers
        });

        examLocked = true;

        currentState = {
            ...(currentState || {}),
            status: "submitted",
            answers,
            essayAnswers,
            submission: {
                diemTN: result.diemTN,
                diemTL: result.diemTL,
                tongDiem: result.tongDiem,
                correctCount: result.correctCount ?? 0,
                questionCount: result.questionCount ?? 0,
                questionResults: result.questionResults || [],
                gradingStatus: result.gradingStatus
            }
        };

        renderExamPaper();
        showSubmissionResult(currentState.submission);
        showMessage(
            autoSubmit
                ? "Đã tự động nộp bài khi hết giờ."
                : (result.message || "Nộp bài thành công."),
            "success"
        );

    } catch (error) {
        showMessage(error.message, "error");

        // Cho phép thao tác lại nếu máy chủ chưa nhận bài
        buttons?.forEach(button => {
            button.disabled = false;
        });
    }
}



function showSubmissionResult(submission) {
    if (!submission) return;

    const paper = $("#student-exam-paper");
    if (!paper) return;

    paper.hidden = false;

    let resultBox = $("#student-exam-result", paper);

    if (!resultBox) {
        resultBox = document.createElement("div");
        resultBox.id = "student-exam-result";
        resultBox.className = "student-exam-card";
        paper.prepend(resultBox);
    }

    resultBox.innerHTML = "";

    const heading = document.createElement("h3");
    heading.textContent = "KẾT QUẢ BÀI THI";

    const questionResults = Array.isArray(submission.questionResults)
        ? submission.questionResults
        : [];

    const correctCount = Number(
        submission.correctCount ??
        questionResults.filter(item => item.isCorrect === true).length
    );

    const questionCount = Number(
        submission.questionCount ?? questionResults.length
    );

    const wrongCount = Math.max(0, questionCount - correctCount);

    const correctItem = document.createElement("div");
    correctItem.className = "student-exam-summary-item";
    correctItem.textContent = "Số câu đúng";

    const correctValue = document.createElement("strong");
    correctValue.textContent = `${correctCount}/${questionCount}`;
    correctValue.style.color = "#15803d";
    correctItem.appendChild(correctValue);

    const wrongItem = document.createElement("div");
    wrongItem.className = "student-exam-summary-item";
    wrongItem.textContent = "Số câu sai";

    const wrongValue = document.createElement("strong");
    wrongValue.textContent = String(wrongCount);
    wrongValue.style.color = "#b91c1c";
    wrongItem.appendChild(wrongValue);

    const scoreItem = document.createElement("div");
    scoreItem.className = "student-exam-summary-item";
    scoreItem.textContent = "Điểm trắc nghiệm";

    const scoreValue = document.createElement("strong");
    scoreValue.textContent = submission.diemTN ?? "Chưa có";
    scoreItem.appendChild(scoreValue);

    const summary = document.createElement("div");
    summary.className = "student-exam-summary";
    summary.append(correctItem, wrongItem, scoreItem);

    const statement = document.createElement("p");
    statement.style.fontWeight = "700";
    statement.textContent =
        `Bạn làm đúng ${correctCount} câu, làm sai ${wrongCount} câu.`;

    const waitingEssay = Boolean(
        getEssays().length > 0 &&
        (
            submission.gradingStatus === "waiting_essay" ||
            submission.diemTL === null ||
            submission.diemTL === undefined
        )
    );

    const diemTN = Number(submission.diemTN || 0);
    const diemTL = Number(submission.diemTL || 0);

    const totalScore = waitingEssay
        ? diemTN
        : (
            submission.tongDiem ??
            (diemTN + diemTL)
        );

    const scoreDetails = document.createElement("div");
    scoreDetails.className = "student-exam-info-grid";

    appendInfoItem(
        scoreDetails,
        "Điểm trắc nghiệm",
        submission.diemTN ?? "Chưa có"
    );

    appendInfoItem(
        scoreDetails,
        "Điểm tự luận",
        waitingEssay
            ? "Chờ giáo viên chấm"
            : (submission.diemTL ?? 0)
    );

    appendInfoItem(
        scoreDetails,
        "Tổng điểm",
        totalScore
    );

    const essayStatus = document.createElement("div");
    essayStatus.className = "student-essay-pending";

    if (waitingEssay) {
        essayStatus.textContent =
            "Các câu tự luận đang chờ giáo viên chấm.";
    } else if (
        submission.gradingStatus === "graded" ||
        submission.gradingStatus === "completed"
    ) {
        essayStatus.textContent =
            "Phần tự luận đã được giáo viên chấm.";
    } else {
        essayStatus.textContent =
            "Bài thi đã được nộp.";
    }

    resultBox.append(
        heading,
        summary,
        statement,
        scoreDetails,
        essayStatus
    );
}



function startClock() {
    console.log("[DEBUG EXAM]", {
        ngayThi: currentExam?.ngayThi,
        ngayKetThuc: currentExam?.ngayKetThuc,
        parsedStart: getExamStart(),
        parsedEnd: getExamEnd(),
        now: new Date(),
        nowTimestamp: Date.now()
    });

    clearInterval(clockTimer);
    clockTimer = null;

    if (examLocked) return;

    const start = getExamStart();
    const end = getExamEnd();

    const timer = $("#student-exam-countdown");
    const timerLabel = timer?.parentElement?.querySelector("span:first-child");

    if (!timer || !end) {
        if (timer) timer.textContent = "--:--:--";
        return;
    }

    let ended = false;

    const update = () => {
        const now = Date.now();

        // Chưa đến giờ bắt đầu
        if (start && now < start.getTime()) {
            const remaining = Math.max(
                0,
                Math.ceil((start.getTime() - now) / 1000)
            );

            if (timerLabel) {
                timerLabel.textContent = "Thời gian đến khi bắt đầu:";
            }

            timer.textContent = formatDuration(remaining);
            timer.style.color = "#d97706";
            return;
        }

        // Đã đến giờ kết thúc
        if (now >= end.getTime()) {
            timer.textContent = "00:00:00";

            if (timerLabel) {
                timerLabel.textContent = "Đã hết thời gian:";
            }

            timer.style.color = "#dc2626";

            if (!ended) {
                ended = true;
                clearInterval(clockTimer);
                clockTimer = null;

                submitExam(true);
            }

            return;
        }

        // Đang trong thời gian làm bài
        const remaining = Math.max(
            0,
            Math.ceil((end.getTime() - now) / 1000)
        );

        if (timerLabel) {
            timerLabel.textContent = "Thời gian còn lại:";
        }

        timer.textContent = formatDuration(remaining);
        timer.style.color = "#15803d";
    };

    update();
    clockTimer = setInterval(update, 1000);
}


function bindStudentNavigation() {
    const examLink = document.querySelector(
        ".student-nav .nav-special"
    );

    examLink?.addEventListener("click", event => {
        event.preventDefault();

        if (!currentUser) {
            alert("Vui lòng đăng nhập tài khoản sinh viên trước khi vào kiểm tra.");
            return;
        }

        openExamView();
    });
}

function bindStudentSelects() {
    teacherSelect = document.getElementById("teacher-select");
    subjectSelect = document.getElementById("subject-select");

    // Giữ nguyên hai select hiện có trên sidebar.
    // Select kỳ thi được tạo thêm trong giao diện kiểm tra.
}

export function initStudent() {
    panel = document.querySelector(".student-panel");
    if (!panel) return;

    avatar = document.getElementById("student-avatar");
    placeholder = document.getElementById("student-avatar-placeholder");
    nameElement = document.getElementById("student-display-name");
    studentName = document.getElementById("student-name");
    classElement = document.getElementById("student-class-display");
    authActions = document.getElementById("student-auth-actions");
    logoutButton = document.getElementById("student-logout");

    bindStudentSelects();
    bindStudentNavigation();

    showDefault();

    onAuthStateChanged(auth, async user => {
        currentUser = user || null;
        currentStudent = null;

        if (!user) {
            showDefault();
            return;
        }

        try {
            const accountSnapshot = await get(
                ref(db, `users/student/${user.uid}`)
            );

            if (!accountSnapshot.exists()) {
                showDefault();
                return;
            }

            const account = accountSnapshot.val();

            if (
                account.role !== "student" ||
                account.status !== "active"
            ) {
                showDefault();
                return;
            }

            const profileSnapshot = await get(
                ref(db, `student/${user.uid}/profile`)
            );

            const profile = profileSnapshot.exists()
                ? profileSnapshot.val()
                : {};

            currentStudent = {
                uid: user.uid,
                ...profile
            };

            showProfile(profile, account.username || "");

            if (examView && !examView.hidden) {
                loadExamOptions();
            }
        } catch (error) {
            console.error("Lỗi tải thông tin sinh viên:", error);
            showDefault();
        }
    });

    logoutButton?.addEventListener("click", async () => {
        try {
            clearTimeout(saveTimer);
            clearInterval(clockTimer);

            await signOut(auth);
            window.location.reload();
        } catch (error) {
            console.error("Lỗi đăng xuất sinh viên:", error);
            alert("Không thể đăng xuất. Vui lòng thử lại.");
        }
    });
}

function stopClock() {
    if (clockTimer) {
        clearInterval(clockTimer);
        clockTimer = null;
    }
}