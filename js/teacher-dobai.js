
import { auth, db } from "../scripts/firebaseConfig.js";
import { onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get, query, orderByChild, equalTo} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { setMainDefaultView } from "./main.js";

let currentUser = null;
let authReadyResolve;

const authReady = new Promise((resolve) => {
    authReadyResolve = resolve;
});

onAuthStateChanged(auth, (user) => {
    currentUser = user;
    authReadyResolve(user);
});

let modal = null;
let classSelect = null;
let spinButton = null;
let nameDisplay = null;
let statusDisplay = null;

let studentsByClass = new Map();
let spinInterval = null;
let spinTimeout = null;
let isSpinning = false;

function addStyles() {
    if (document.getElementById("teacher-dobai-styles")) return;

    const style = document.createElement("style");
    style.id = "teacher-dobai-styles";

    style.textContent = `
        .dobai-modal-overlay {
            position: fixed;
            inset: 0;
            z-index: 9999;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 18px;
            background: rgba(8, 25, 48, .68);
            backdrop-filter: blur(5px);
        }

        .dobai-modal-overlay[hidden] {
            display: none;
        }

        .dobai-modal {
            width: min(100%, 520px);
            padding: 28px;
            border-radius: 20px;
            background: #fff;
            box-shadow: 0 24px 70px rgba(0, 0, 0, .25);
            text-align: center;
        }

        .dobai-modal h2 {
            margin: 0 0 8px;
            color: #0756a5;
            font-size: 25px;
            font-weight: 800;
        }

        .dobai-description {
            margin: 0 0 24px;
            color: #64748b;
            line-height: 1.6;
        }

        .dobai-field {
            display: block;
            margin-bottom: 18px;
            text-align: left;
        }

        .dobai-field label {
            display: block;
            margin-bottom: 8px;
            color: #334155;
            font-weight: 700;
        }

        .dobai-field select {
            width: 100%;
            min-height: 46px;
            padding: 10px 12px;
            border: 1px solid #cbd5e1;
            border-radius: 10px;
            background: #fff;
            color: #1e293b;
            font: inherit;
        }

        .dobai-result {
            display: flex;
            min-height: 125px;
            align-items: center;
            justify-content: center;
            margin: 20px 0;
            padding: 20px;
            border: 2px dashed #93c5fd;
            border-radius: 16px;
            background: #eff6ff;
            color: #0756a5;
            font-size: clamp(21px, 5vw, 30px);
            font-weight: 800;
            overflow-wrap: anywhere;
        }

        .dobai-result.is-winner {
            border-style: solid;
            border-color: #16a34a;
            background: #f0fdf4;
            color: #15803d;
            animation: dobai-winner .5s ease;
        }

        @keyframes dobai-winner {
            0% { transform: scale(.96); }
            60% { transform: scale(1.04); }
            100% { transform: scale(1); }
        }

        .dobai-status {
            min-height: 22px;
            margin: 0 0 16px;
            color: #64748b;
            font-size: 14px;
        }

        .dobai-actions {
            display: flex;
            justify-content: center;
            gap: 12px;
            flex-wrap: wrap;
        }

        .dobai-actions button {
            min-height: 44px;
            padding: 10px 22px;
            border: 0;
            border-radius: 10px;
            font: inherit;
            font-weight: 700;
            cursor: pointer;
        }

        .dobai-spin-button {
            background: #0756a5;
            color: #fff;
        }

        .dobai-home-button {
            background: #e2e8f0;
            color: #334155;
        }

        .dobai-actions button:disabled {
            cursor: not-allowed;
            opacity: .55;
        }

        @media (max-width: 480px) {
            .dobai-modal {
                padding: 22px 16px;
            }
        }
    `;

    document.head.appendChild(style);
}

function createModal() {
    if (modal) return;

    addStyles();

    modal = document.createElement("div");
    modal.className = "dobai-modal-overlay";
    modal.hidden = true;

    modal.innerHTML = `
        <section class="dobai-modal"
                 role="dialog"
                 aria-modal="true"
                 aria-labelledby="dobai-title">

            <h2 id="dobai-title">DÒ BÀI</h2>

            <p class="dobai-description">
                Nhấn nút bên dưới để quay ngẫu nhiên tên sinh viên.
            </p>

            <div class="dobai-field">
                <label for="dobai-class-select">Lớp</label>
                <select id="dobai-class-select">
                    <option value="">Đang tải danh sách lớp...</option>
                </select>
            </div>

            <div class="dobai-result"
                 id="dobai-name-display"
                 aria-live="polite">
                Chưa có sinh viên
            </div>

            <p class="dobai-status"
               id="dobai-status"
               aria-live="polite">
                Vui lòng chọn lớp.
            </p>

            <div class="dobai-actions">
                <button type="button"
                        class="dobai-spin-button"
                        id="dobai-spin-button"
                        disabled>
                    Chọn sinh viên
                </button>

                <button type="button"
                        class="dobai-home-button"
                        id="dobai-home-button">
                    Home
                </button>
            </div>
        </section>
    `;

    document.body.appendChild(modal);

    classSelect = modal.querySelector("#dobai-class-select");
    spinButton = modal.querySelector("#dobai-spin-button");
    nameDisplay = modal.querySelector("#dobai-name-display");
    statusDisplay = modal.querySelector("#dobai-status");

    classSelect.addEventListener("change", updateSelectedClass);
    spinButton.addEventListener("click", spinStudent);

    modal.querySelector("#dobai-home-button")
        .addEventListener("click", closeModal);

    modal.addEventListener("click", (event) => {
        if (event.target === modal) closeModal();
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !modal.hidden) {
            closeModal();
        }
    });
}

function closeModal() {
    if (!modal) return;

    stopSpinning();

    modal.hidden = true;
    document.body.style.overflow = "";

    setMainDefaultView(true);
}

function stopSpinning() {
    if (spinInterval) {
        clearInterval(spinInterval);
        spinInterval = null;
    }

    if (spinTimeout) {
        clearTimeout(spinTimeout);
        spinTimeout = null;
    }

    isSpinning = false;
}

function getClassIds(data) {
    if (!data || typeof data !== "object") return [];

    return Object.values(data)
        .map((item) => item?.classId)
        .filter((classId) => typeof classId === "string" && classId.trim());
}

async function loadStudentRoster() {
    const accountsSnapshot = await get(query(ref(db, "users/student"), orderByChild("status"),equalTo("active")));
    const accounts = accountsSnapshot.exists() ? accountsSnapshot.val() || {} : {};

    const students = await Promise.all(
        Object.entries(accounts).map(async ([studentUid, account]) => {
            if (account?.role !== "student" || account?.status !== "active") {
                return null;
            }

            const [nameSnapshot, classIdSnapshot, classNameSnapshot] = await Promise.all([
                get(ref(db, `student/${studentUid}/profile/fullName`)),
                get(ref(db, `student/${studentUid}/profile/classId`)),
                get(ref(db, `student/${studentUid}/profile/className`))
            ]);

            const fullName = String(nameSnapshot.val() || "").trim();
            const classId = String(classIdSnapshot.val() || "").trim();
            if (!fullName || !classId) return null;

            return {
                uid: studentUid,
                classId,
                className: String(classNameSnapshot.val() || classId),
                fullName
            };
        })
    );

    return students.filter(Boolean);
}


async function loadDobaiData() {
    const user = await authReady;

    if (!user) {
        throw new Error("Vui lòng đăng nhập tài khoản giáo viên.");
    }

    // 1. Kiểm tra tài khoản giáo viên
    const accountSnapshot = await get(
        ref(db, `users/teacher/${user.uid}`)
    );

    if (!accountSnapshot.exists()) {
        throw new Error("Không tìm thấy tài khoản giáo viên.");
    }

    const account = accountSnapshot.val();

    if (
        account.role !== "teacher" ||
        account.status !== "active"
    ) {
        throw new Error(
            "Tài khoản giáo viên không hợp lệ hoặc chưa được kích hoạt."
        );
    }

    // 2. Lấy bài giảng, bài tập và danh mục lớp
    const [
        lessonSnapshot,
        assignmentSnapshot,
        classCatalogSnapshot
    ] = await Promise.all([
        get(ref(db, `teacher/${user.uid}/baigiang`)),
        get(ref(db, `teacher/${user.uid}/baitap`)),
        get(ref(db, "catalog/lop"))
    ]);

    // 3. Xác định các lớp có bài giảng hoặc bài tập
    const classIds = new Set([
        ...getClassIds(lessonSnapshot.val()),
        ...getClassIds(assignmentSnapshot.val())
    ]);

    // 4. Lấy danh sách sinh viên theo quyền Rules
    // loadStudentRoster() phải đọc users/student để lấy UID,
    // sau đó đọc riêng fullName, classId, className.
    const students = await loadStudentRoster();

    // 5. Lấy danh mục tên lớp
    const classCatalog = classCatalogSnapshot.exists()
        ? classCatalogSnapshot.val()
        : {};

    // 6. Khởi tạo danh sách sinh viên theo lớp
    studentsByClass = new Map();

    classIds.forEach((classId) => {
        studentsByClass.set(classId, []);
    });

    // 7. Phân loại sinh viên vào từng lớp
    students.forEach((student) => {
        if (!student?.classId) return;

        if (!classIds.has(student.classId)) return;

        if (!studentsByClass.has(student.classId)) {
            studentsByClass.set(student.classId, []);
        }

        studentsByClass.get(student.classId).push(student);
    });

    // 8. Trả về danh sách lớp, hiển thị tên thay vì ID
    return [...classIds].map((classId) => {
        const classStudents = studentsByClass.get(classId) || [];

        const savedClassName = classStudents.find(
            student =>
                typeof student.className === "string" &&
                student.className.trim()
        )?.className;

        const catalogClass = classCatalog[classId];

        const catalogClassName =
            typeof catalogClass === "string"
                ? catalogClass
                : catalogClass?.name ||
                  catalogClass?.className ||
                  catalogClass?.tenLop;

        return {
            classId,
            className:
                savedClassName ||
                catalogClassName ||
                classId,
            studentCount: classStudents.length
        };
    }).sort((a, b) =>
        a.className.localeCompare(b.className, "vi")
    );
}


function renderClasses(classes) {
    classSelect.replaceChildren();

    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = "Chọn lớp";
    classSelect.appendChild(defaultOption);

    classes.forEach((item) => {
        const option = document.createElement("option");
        option.value = item.classId;
        option.textContent = `${item.className} (${item.studentCount} sinh viên)`;
        classSelect.appendChild(option);
    });

    spinButton.disabled = true;
    nameDisplay.textContent = "Chưa có sinh viên";
    nameDisplay.classList.remove("is-winner");

    statusDisplay.textContent = classes.length
        ? "Vui lòng chọn lớp."
        : "Chưa tìm thấy lớp trong bài giảng hoặc bài tập.";
}

function updateSelectedClass() {
    stopSpinning();

    const classId = classSelect.value;
    const students = studentsByClass.get(classId) || [];

    nameDisplay.textContent = "Sinh viên được chọn ngẫu nhiên";
    nameDisplay.classList.remove("is-winner");

    spinButton.disabled = !students.length;

    if (!classId) {
        statusDisplay.textContent = "Vui lòng chọn lớp.";
    } else if (!students.length) {
        statusDisplay.textContent = "Lớp này chưa có sinh viên.";
    } else {
        statusDisplay.textContent =
            `Có ${students.length} sinh viên trong lớp. Nhấn nút để bắt đầu quay.`;
    }
}

function spinStudent() {
    if (isSpinning) return;

    const classId = classSelect.value;
    const students = studentsByClass.get(classId) || [];

    if (!students.length) {
        statusDisplay.textContent = "Không có sinh viên để quay.";
        return;
    }

    isSpinning = true;
    spinButton.disabled = true;
    classSelect.disabled = true;

    nameDisplay.classList.remove("is-winner");
    statusDisplay.textContent = "Đang quay tên sinh viên...";

    const winnerIndex = Math.floor(Math.random() * students.length);
    const winner = students[winnerIndex];

    spinInterval = setInterval(() => {
        const randomStudent =
            students[Math.floor(Math.random() * students.length)];

        nameDisplay.textContent = randomStudent.fullName;
    }, 75);

    spinTimeout = setTimeout(() => {
        if (spinInterval) {
            clearInterval(spinInterval);
            spinInterval = null;
        }

        nameDisplay.textContent = winner.fullName;
        nameDisplay.classList.add("is-winner");

        statusDisplay.textContent = "Sinh viên được gọi trả lời trong lượt này.";

        isSpinning = false;
        spinButton.disabled = false;
        classSelect.disabled = false;
        spinTimeout = null;
    }, 3000);
}

async function openModal() {
    createModal();

    modal.hidden = false;
    document.body.style.overflow = "hidden";

    classSelect.disabled = true;
    spinButton.disabled = true;
    nameDisplay.textContent = "Đang tải dữ liệu...";
    nameDisplay.classList.remove("is-winner");
    statusDisplay.textContent = "Đang tải danh sách lớp và sinh viên...";

    try {
        const classes = await loadDobaiData();
        renderClasses(classes);
    } catch (error) {
        console.error("Lỗi tải dữ liệu Dò bài:", error);

        classSelect.replaceChildren();

        const option = document.createElement("option");
        option.value = "";
        option.textContent = "Không tải được danh sách lớp";
        classSelect.appendChild(option);

        nameDisplay.textContent = "Chưa có dữ liệu";
        statusDisplay.textContent = error.message || "Không thể tải dữ liệu.";

        spinButton.disabled = true;
    } finally {
        classSelect.disabled = false;
    }
}

export function initTeacherDobai() {
    const menuLink = document.querySelector("[data-dobai-open]");

    if (!menuLink) {
        console.warn("Không tìm thấy nút mở chức năng Dò bài.");
        return;
    }

    menuLink.addEventListener("click", (event) => {
        event.preventDefault();
        openModal();
    });
}
