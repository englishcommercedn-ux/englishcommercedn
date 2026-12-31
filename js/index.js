import "../scripts/mediaService.js";

document.addEventListener("DOMContentLoaded", async () => {
    const has = (selector) => Boolean(document.querySelector(selector));

    // Chỉ import các module thực sự cần dùng trên trang hiện tại.
    // Các import độc lập được tải song song.
    const loaders = [];

    // Header và giao diện trang chính.
    if (has(".site-header")) {
        loaders.push(
            import("./head.js").then(m => () => m.initHead())
        );
    }

    // Khởi tạo quảng cáo độc lập, không chờ các module khác.
	if (has(".center-stage .hero-slider")) {
    	import("./main.js")
        .then(m => m.initMain())
        .catch(error => {
            console.error("Không thể khởi tạo quảng cáo trang chủ:", error);
        });
	}

    // Khu vực Giáo viên.
    if (has(".teacher-panel")) {
        loaders.push(
            import("./teacher.js").then(m => () => m.initTeacher())
        );
    }

    if (has('[data-teacher-content="baigiang"]')) {
        loaders.push(
            import("./teacher-baigiang.js").then(m => () => m.initTeacherBaigiang())
        );
    }

    if (has('[data-teacher-content="baitap"]')) {
        loaders.push(
            import("./teacher-baitap.js").then(m => () => m.initTeacherBaitap())
        );
    }

    if (has("[data-dobai-open]")) {
        loaders.push(
            import("./teacher-dobai.js").then(m => () => m.initTeacherDobai())
        );
    }

    if (has("[data-teacher-chuyende]")) {
        loaders.push(
            import("./teacher-chuyende.js").then(m => () => m.initTeacherChuyenDe())
        );
    }

    if (has('[data-teacher-content="phongthigv"]')) {
        loaders.push(
            import("./teacher-oral-exam.js").then(m => () => m.initTeacherOralExam())
        );
    }

    // Khu vực Sinh viên.
    if (has(".student-panel")) {
        loaders.push(
            import("./student.js").then(m => () => m.initStudent())
        );
    }

    if (has("#btnThiTuLuan")) {
        loaders.push(
            import("./student-exam.js").then(m => () => m.initStudentEssayExam())
        );
    }

    if (has("#btnThiVanDap")) {
        loaders.push(
            import("./student-oral-exam.js").then(m => () => m.initStudentOralExam())
        );
    }

    // Báo cáo thực hành: chỉ cần tải module.
    if (has("[data-student-report-open]")) {
        loaders.push(
            import("./student-report.js").then(() => () => {})
        );
    }

    // Footer và điều hướng mobile.
    if (has(".site-footer [data-footer-ratings]")) {
        loaders.push(
            import("./footer.js").then(m => () => m.initFooter())
        );
    }

    if (has(".footer-nav [data-footer-info-item]")) {
        loaders.push(
            import("./footer-infor.js").then(m => () => m.initFooterInfor())
        );
    }

    if (has("[data-footer-translate]")) {
        loaders.push(
            import("./footer-translate.js").then(m => () => m.initFooterTranslate())
        );
    }

    if (has("[data-mobile-view]")) {
        loaders.push(
            import("./common/navigation.js").then(m => () => m.initNavigation())
        );
    }

    // Chờ tất cả module tải xong rồi mới khởi tạo theo thứ tự cũ.
    const initializers = await Promise.all(loaders);

    for (const initialize of initializers) {
        initialize();
    }
});
