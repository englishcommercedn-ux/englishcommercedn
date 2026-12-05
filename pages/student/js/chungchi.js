
import {
    ref,
    query,
    orderByChild,
    equalTo,
    onValue,
    get
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

import {
    getAuth,
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

import { db } from "../../../scripts/firebaseConfig.js";

export async function initChungChi(container) {
    const $ = selector => container.querySelector(selector);

    const select = $('[data-role="certificate-select"]');
    const message = $('[data-role="message"]');
    const paper = $('[data-role="paper"]');
    const printBtn = $('[data-role="print"]');

    const avatar = $('[data-role="avatar"]');
    const avatarPlaceholder = $('[data-role="avatar-placeholder"]');

    const studentName = $('[data-role="student-name"]');
    const className = $('[data-role="class-name"]');
    const subjectName = $('[data-role="subject-name"]');
    const achievement = $('[data-role="achievement"]');
    const date = $('[data-role="date"]');

    let records = {};
    let currentUid = null;
    let unsubscribeRecords = null;
    let disposed = false;

    function showMessage(text, type = "") {
        message.textContent = text;
        message.className = `student-certificate-message ${type}`;
        message.hidden = false;
    }

    function hideMessage() {
        message.hidden = true;
    }

    function formatDate(value) {
        if (!value) return "—";

        const parts = String(value).split("-");

        if (parts.length === 3) {
            return `${parts[2]}/${parts[1]}/${parts[0]}`;
        }

        return value;
    }

    function getCurrentUser() {
        const auth = getAuth();

        if (auth.currentUser) {
            return Promise.resolve(auth.currentUser);
        }

        return new Promise(resolve => {
            const unsubscribe = onAuthStateChanged(auth, user => {
                unsubscribe();
                resolve(user);
            });
        });
    }

    function updateAvatar(url) {
        if (url) {
            avatar.src = url;
            avatar.hidden = false;
            avatarPlaceholder.hidden = true;
        } else {
            avatar.removeAttribute("src");
            avatar.hidden = true;
            avatarPlaceholder.hidden = false;
        }
    }

    function renderCertificate(item) {
        studentName.textContent = item.studentName || "—";
        className.textContent = item.className || "—";
        subjectName.textContent = item.subjectName || "—";
        achievement.textContent = item.achievement || "—";
        date.textContent = formatDate(item.date);

        paper.hidden = false;
        hideMessage();
    }

    function renderSelect() {
        select.replaceChildren(
            new Option("-- Chọn chứng chỉ --", "")
        );

        const list = Object.entries(records)
            .map(([id, item]) => ({ id, ...item }))
            .sort((a, b) =>
                String(b.date || "").localeCompare(String(a.date || ""))
            );

        list.forEach((item, index) => {
            const label = [
                item.subjectName || "Chứng chỉ",
                formatDate(item.date),
                item.achievement || ""
            ].filter(Boolean).join(" - ");

            select.add(
                new Option(`${index + 1}. ${label}`, item.id)
            );
        });

        if (!list.length) {
            paper.hidden = true;
            showMessage("Bạn hiện chưa được cấp chứng chỉ.");
            return;
        }

        select.value = list[0].id;
        renderCertificate(list[0]);
    }

    function onSelectChange() {
        const item = records[select.value];

        if (!item) {
            paper.hidden = true;
            return;
        }

        renderCertificate(item);
    }

    function onPrint() {
        if (!paper.hidden) {
            window.print();
        }
    }

    select.addEventListener("change", onSelectChange);
    printBtn.addEventListener("click", onPrint);

    try {
        showMessage("Đang tải chứng chỉ của bạn...");

        const user = await getCurrentUser();

        if (disposed) return () => {};

        if (!user) {
            showMessage("Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.", "error");
            select.disabled = true;
            printBtn.disabled = true;
            return cleanup;
        }

        currentUid = user.uid;

        // Lấy ảnh đại diện trong hồ sơ của chính sinh viên.
        const profileSnapshot = await get(
            ref(db, `student/${currentUid}/profile`)
        );

        if (disposed) return cleanup;

        const profile = profileSnapshot.val() || {};
        updateAvatar(profile.avatar?.secureUrl || "");

        // Chỉ truy vấn các chứng nhận thuộc UID hiện tại.
        const certificateQuery = query(
            ref(db, "chungchi"),
            orderByChild("studentId"),
            equalTo(currentUid)
        );

        unsubscribeRecords = onValue(
            certificateQuery,
            snapshot => {
                if (disposed) return;

                records = snapshot.val() || {};
                renderSelect();
            },
            error => {
                if (disposed) return;

                console.error("Lỗi tải chứng chỉ:", error);
                paper.hidden = true;
                showMessage(
                    "Không thể tải chứng chỉ. Vui lòng kiểm tra quyền truy cập Firebase.",
                    "error"
                );
            }
        );

    } catch (error) {
        console.error("Lỗi khởi tạo tab chứng chỉ:", error);

        if (!disposed) {
            paper.hidden = true;
            showMessage(
                error.message || "Không thể tải dữ liệu chứng chỉ.",
                "error"
            );
        }
    }

    function cleanup() {
        disposed = true;

        if (typeof unsubscribeRecords === "function") {
            unsubscribeRecords();
            unsubscribeRecords = null;
        }

        select.removeEventListener("change", onSelectChange);
        printBtn.removeEventListener("click", onPrint);
    }

    return cleanup;
}
