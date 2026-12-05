import "../scripts/mediaService.js";

// Chỉ tải module khi trang thực sự có chức năng tương ứng.
// Giữ nguyên thứ tự khởi tạo của phiên bản trước để hạn chế thay đổi hành vi.
document.addEventListener("DOMContentLoaded", async () => {
    const has = (selector) => Boolean(document.querySelector(selector));

    // Header và giao diện trang chính.
    if (has(".site-header")) {
        const { initHead } = await import("./head.js");
        initHead();
    }

    if (has(".center-stage .hero-slider")) {
        const { initMain } = await import("./main.js");
        initMain();
    }

    // Khu vực Giáo viên.
    if (has(".teacher-panel")) {
        const { initTeacher } = await import("./teacher.js");
        initTeacher();
    }

    if (has('[data-teacher-content="baigiang"]')) {
        const { initTeacherBaigiang } = await import("./teacher-baigiang.js");
        initTeacherBaigiang();
    }

    if (has('[data-teacher-content="baitap"]')) {
        const { initTeacherBaitap } = await import("./teacher-baitap.js");
        initTeacherBaitap();
    }

    if (has("[data-dobai-open]")) {
        const { initTeacherDobai } = await import("./teacher-dobai.js");
        initTeacherDobai();
    }

    if (has("[data-teacher-chuyende]")) {
        const { initTeacherChuyenDe } = await import("./teacher-chuyende.js");
        initTeacherChuyenDe();
    }

    if (has('[data-teacher-content="phongthigv"]')) {
        const { initTeacherOralExam } = await import("./teacher-oral-exam.js");
        initTeacherOralExam();
    }

    // Khu vực Sinh viên.
    if (has(".student-panel")) {
        const { initStudent } = await import("./student.js");
        initStudent();
    }

    if (has("#btnThiTuLuan")) {
        const { initStudentEssayExam } = await import("./student-exam.js");
        initStudentEssayExam();
    }

    if (has("#btnThiVanDap")) {
        const { initStudentOralExam } = await import("./student-oral-exam.js");
        initStudentOralExam();
    }

    // Báo cáo thực hành chỉ được nạp khi menu chức năng có trên trang.
    if (has("[data-student-report-open]")) {
        await import("./student-report.js");
    }

    // Footer và điều hướng mobile.
    if (has(".site-footer [data-footer-ratings]")) {
        const { initFooter } = await import("./footer.js");
        initFooter();
    }

    if (has(".footer-nav [data-footer-info-item]")) {
        const { initFooterInfor } = await import("./footer-infor.js");
        initFooterInfor();
    }

    if (has("[data-footer-translate]")) {
        const { initFooterTranslate } = await import("./footer-translate.js");
        initFooterTranslate();
    }

    if (has("[data-mobile-view]")) {
        const { initNavigation } = await import("./common/navigation.js");
        initNavigation();
    }
});
