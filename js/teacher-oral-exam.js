
import { auth, db } from "../scripts/firebaseConfig.js";
import { ref, get} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { setMainDefaultView } from "./main.js";

let teacherOralInitialized = false;
let savedMainVisibility = null;

function setOralViewVisible(visible) {
    const main = document.querySelector(".center-stage");
    if (!main) return;

    const host = document.getElementById("teacher-oral-exam-host");

    const mainItems = [
        ...main.querySelectorAll(
            ".hero-slider, .welcome-card, .stage-heading"
        )
    ];

    if (visible) {
        if (!savedMainVisibility) {
            savedMainVisibility = mainItems.map(element => ({
                element,
                hidden: element.hidden
            }));
        }

        mainItems.forEach(element => {
            element.hidden = true;
        });

        setMainDefaultView(false);

        if (host) host.hidden = false;

        main.classList.add("is-teacher-oral-exam-view");
        return;
    }

    if (host) {
        host.hidden = true;
        host.replaceChildren();
    }

    main.classList.remove("is-teacher-oral-exam-view");

    if (savedMainVisibility) {
        savedMainVisibility.forEach(({ element, hidden }) => {
            if (element.isConnected) {
                element.hidden = hidden;
            }
        });

        savedMainVisibility = null;
    }

    setMainDefaultView(true);
}

function ensureTeacherOralHost() {
    const main = document.querySelector(".center-stage");
    if (!main) return null;

    let host = document.getElementById("teacher-oral-exam-host");

    if (!host) {
        host = document.createElement("div");
        host.id = "teacher-oral-exam-host";
        host.hidden = true;
        main.appendChild(host);
    }

    return host;
}

async function verifyTeacher() {
    const user = auth.currentUser;

    if (!user) {
        throw new Error(
            "Vui lòng đăng nhập tài khoản giáo viên trước khi vào phòng thi."
        );
    }

    const snapshot = await get(
        ref(db, `users/teacher/${user.uid}`)
    );

    if (!snapshot.exists()) {
        throw new Error("Không tìm thấy tài khoản giáo viên.");
    }

    const account = snapshot.val() || {};

    if (
        account.role !== "teacher" ||
        account.status !== "active"
    ) {
        throw new Error(
            "Tài khoản giáo viên không hợp lệ hoặc chưa được kích hoạt."
        );
    }

    return user;
}

async function openTeacherOralExam() {
    const menuLink = document.querySelector(
        '[data-teacher-content="phongthigv"]'
    );

    try {
        await verifyTeacher();

        const host = ensureTeacherOralHost();

        if (!host) {
            throw new Error("Không tìm thấy vùng hiển thị phòng thi.");
        }

        host.innerHTML = `
            <p class="oral-message">
                Đang tải phòng thi vấn đáp giáo viên...
            </p>
        `;

        setOralViewVisible(true);

        document.querySelectorAll("[data-teacher-content]")
            .forEach(link => {
                link.classList.toggle("active", link === menuLink);
            });

        const response = await fetch(
            "./pages/teacher/tab/phongthigv.html",
            { cache: "no-cache" }
        );

        if (!response.ok) {
            throw new Error(
                `Không tải được giao diện phòng thi (${response.status}).`
            );
        }

host.innerHTML = await response.text();

const oralExamModule = await import(
    "../pages/teacher/js/phongthigv.js"
);

await oralExamModule.initPhongThiGV(host);

    } catch (error) {
        console.error("[teacher-oral-exam]", error);

        const host = ensureTeacherOralHost();

        if (host) {
            host.innerHTML = `
                <p class="oral-message is-error">
                    ${String(error.message || "Không thể mở phòng thi.")}
                </p>
                <button type="button" data-oral-teacher-home>
                    ← Trang chủ
                </button>
            `;

            setOralViewVisible(true);
        } else {
            alert(error.message || "Không thể mở phòng thi.");
        }
    }
}

export function initTeacherOralExam() {
    if (teacherOralInitialized) return;

    const menuLink = document.querySelector(
        '[data-teacher-content="phongthigv"]'
    );

    if (!menuLink) {
        console.warn(
            "[teacher-oral-exam] Không tìm thấy nút Thi vấn đáp giáo viên."
        );
        return;
    }

    teacherOralInitialized = true;

    menuLink.addEventListener("click", event => {
        event.preventDefault();
        openTeacherOralExam();
    });

    const main = document.querySelector(".center-stage");

    main?.addEventListener("click", event => {
        if (!event.target.closest("[data-oral-teacher-home]")) return;

        document.querySelectorAll("[data-teacher-content]")
            .forEach(link => link.classList.remove("active"));

        setOralViewVisible(false);
    });
}
