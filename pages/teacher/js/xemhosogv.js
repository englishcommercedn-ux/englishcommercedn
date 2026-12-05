
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {ref, get} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import {requireRole} from "../../../scripts/authService.js";


// =====================================================
// 1. HỖ TRỢ
// =====================================================

// Chờ Firebase xác định tài khoản đang đăng nhập
function waitForCurrentUser() {
    return new Promise((resolve, reject) => {

        let unsubscribe = null;

        unsubscribe = onAuthStateChanged(
            auth,

            user => {
                if (unsubscribe) unsubscribe();
                resolve(user);
            },

            error => {
                if (unsubscribe) unsubscribe();
                reject(error);
            }
        );

    });
}


// Hiển thị nội dung văn bản
function setText(container, id, value) {

    const element = container.querySelector(`#${id}`);

    if (!element) return;

    const text = value === null || value === undefined
        ? ""
        : String(value).trim();

    element.textContent = text || "Chưa cập nhật";

    element.classList.toggle(
        "teacher-view-empty",
        !text
    );
}


// Hiển thị ảnh đại diện hoặc chữ ký
function setImage(container, id, placeholderId, url) {

    const image = container.querySelector(`#${id}`);
    const placeholder = container.querySelector(`#${placeholderId}`);

    if (!image || !placeholder) return;

    if (url) {
        image.src = url;
        image.hidden = false;
        placeholder.hidden = true;
        placeholder.style.display = "none";
    } else {
        image.removeAttribute("src");
        image.hidden = true;
        placeholder.hidden = false;
        placeholder.style.display = "flex";
    }
}


// =====================================================
// 2. TẢI TÊN HỌC HÀM / CHUYÊN MÔN
// =====================================================

async function getCatalogName(path, id) {

    if (!id) return "";

    const snapshot = await get(ref(db, path));

    if (!snapshot.exists()) return "";

    const item = snapshot.child(id);

    if (!item.exists()) return "";

    return item.val()?.name || "";
}


// =====================================================
// 3. HIỂN THỊ HỒ SƠ
// =====================================================

async function displayTeacherProfile(container, profile, uid) {

    // -------------------------------------------------
    // ẢNH ĐẠI DIỆN
    // -------------------------------------------------

    setImage(
        container,
        "viewTeacherAvatar",
        "viewTeacherAvatarPlaceholder",
        profile.avatar?.secureUrl || ""
    );


    // -------------------------------------------------
    // CHỮ KÝ
    // -------------------------------------------------

    setImage(
        container,
        "viewTeacherSignature",
        "viewSignaturePlaceholder",
        profile.signature?.secureUrl || ""
    );


    // -------------------------------------------------
    // THÔNG TIN CƠ BẢN
    // -------------------------------------------------

    setText(container, "viewTeacherName", profile.fullName);

    setText(container, "viewFullName", profile.fullName);

    setText(container, "viewGender", profile.gender);

    setText(container, "viewBirthDate", profile.birthDate);

    setText(container, "viewPhone", profile.phone);

    setText(container, "viewGmail", profile.gmail);

    setText(container, "viewFacebook", profile.facebook);

    setText(container, "viewZalo", profile.zalo);

    setText(container, "viewWorkplace", profile.workplace);

    setText(container, "viewTeacherWorkplace", profile.workplace);

    setText(container, "viewTeacherUid", `UID: ${uid}`);


    // -------------------------------------------------
    // HỌC HÀM VÀ CHUYÊN MÔN
    // -------------------------------------------------

    const [academicTitle, specialization] = await Promise.all([

        getCatalogName(
            "catalog/hocham",
            profile.academicTitle
        ),

        getCatalogName(
            "catalog/chuyenmon",
            profile.specialization
        )

    ]);

    setText(
        container,
        "viewAcademicTitle",
        academicTitle
    );

    setText(
        container,
        "viewSpecialization",
        specialization
    );

    setText(
        container,
        "viewTeacherTitle",
        academicTitle || "Giáo viên"
    );

}


// =====================================================
// 4. KHỞI ĐỘNG TAB XEM HỒ SƠ GIÁO VIÊN
// =====================================================

export async function initXemHoSoGV(container) {

    if (!container) {
        console.error("Không tìm thấy vùng hiển thị hồ sơ giáo viên.");
        return function cleanup() {};
    }

    try {

        // Kiểm tra quyền giáo viên
        const allowed = await requireRole(
            "teacher",
            new URL("logingv.html", window.location.href).href
        );

        if (!allowed) {
            return function cleanup() {};
        }


        // Lấy tài khoản đang đăng nhập
        const currentUser = await waitForCurrentUser();

        if (!currentUser) {
            throw new Error("Không tìm thấy tài khoản đăng nhập.");
        }


        // Đọc hồ sơ giáo viên từ RTDB
        const snapshot = await get(
            ref(db, `teacher/${currentUser.uid}/profile`)
        );


        // Trường hợp chưa có hồ sơ
        if (!snapshot.exists()) {

            setText(
                container,
                "viewTeacherName",
                "Chưa có hồ sơ giáo viên"
            );

            setText(
                container,
                "viewTeacherUid",
                `UID: ${currentUser.uid}`
            );

            return function cleanup() {};
        }


        // Lấy dữ liệu hồ sơ
        const profile = snapshot.val();


        // Hiển thị thông tin
        await displayTeacherProfile(
            container,
            profile,
            currentUser.uid
        );


    } catch (error) {

        console.error("Lỗi tải hồ sơ giáo viên:", error);

        const nameElement = container.querySelector(
            "#viewTeacherName"
        );

        if (nameElement) {
            nameElement.textContent = "Không thể tải hồ sơ";
        }

        alert(
            "Không thể tải thông tin hồ sơ giáo viên. Anh vui lòng thử lại."
        );

    }


    // Hàm dọn dẹp khi chuyển sang tab khác
    return function cleanup() {
        // Tab này chỉ sử dụng get(), không tạo Firebase listener.
    };

}
