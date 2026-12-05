
import { auth, db } from "../../../scripts/firebaseConfig.js";
import {onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {ref, get, update, serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import {uploadMedia, deleteMedia, formatFileSize} from "../../../scripts/mediaService.js";
import {requireRole} from "../../../scripts/authService.js";

// =====================================================
// 1. CẤU HÌNH
// =====================================================

const PROFILE_PATH = "teacher";

const AVATAR_FOLDER = "Englishcommercedn/avata";
const SIGNATURE_FOLDER = "Englishcommercedn/images";

const MAX_IMAGE_SIZE = 15 * 1024 * 1024;

// =====================================================
// 2. LẤY CÁC PHẦN TỬ HTML
// =====================================================

const form = document.getElementById("teacherProfileForm");

if (form) {
    const avatarInput = document.getElementById("teacherAvatar");
    const avatarPreview = document.getElementById("teacherAvatarPreview");
    const avatarPlaceholder = document.getElementById("teacherAvatarPlaceholder");
    const avatarDeleteButton = document.getElementById("teacherDeleteAvatar");

    const signatureInput = document.getElementById("teacherSignature");
    const signatureBox = document.querySelector(".teacher-profile-signature-box");

	const uidInput = document.getElementById("teacherProfileId");

	const saveButton = form.querySelector(".teacher-profile-save");

	let currentUser = null;
	let currentProfile = {};

    let selectedAvatarFile = null;
    let selectedSignatureFile = null;

    let deleteAvatarPending = false;
    let deleteSignaturePending = false;

    let avatarPreviewObjectUrl = null;
    let signaturePreviewObjectUrl = null;

    let signaturePreview = null;
    let signaturePlaceholder = null;
    let signatureDeleteButton = null;

console.log("Kiểm tra phần tử hồ sơ:", {
    avatarInput,
    avatarPreview,
    avatarPlaceholder,
    avatarDeleteButton,
    signatureInput,
    signatureBox,
    uidInput,
    saveButton
});
    // =====================================================
    // 3. THÔNG BÁO
    // =====================================================

    let messageBox = document.getElementById("teacherProfileMessage");

    if (!messageBox) {
        messageBox = document.createElement("div");
        messageBox.id = "teacherProfileMessage";
        messageBox.setAttribute("role", "status");
        messageBox.setAttribute("aria-live", "polite");

        messageBox.style.margin = "15px 0";
        messageBox.style.padding = "10px 12px";
        messageBox.style.borderRadius = "6px";
        messageBox.style.display = "none";

        form.insertBefore(messageBox, form.firstElementChild.nextElementSibling);
    }

    function showMessage(message, success = false) {
        messageBox.textContent = message;
        messageBox.style.display = "block";
        messageBox.style.color = success ? "#166534" : "#b91c1c";
        messageBox.style.background = success ? "#dcfce7" : "#fee2e2";
    }

    function clearMessage() {
        messageBox.textContent = "";
        messageBox.style.display = "none";
    }

    // =====================================================
    // 4. CHỜ FIREBASE XÁC ĐỊNH TÀI KHOẢN
    // =====================================================

    function waitForCurrentUser() {
        return new Promise((resolve, reject) => {
            let unsubscribe = () => {};

            unsubscribe = onAuthStateChanged(
                auth,
                user => {
                    unsubscribe();
                    resolve(user);
                },
                error => {
                    unsubscribe();
                    reject(error);
                }
            );
        });
    }

    // =====================================================
    // 5. HỖ TRỢ HIỂN THỊ ẢNH
    // =====================================================

    function releaseObjectUrl(type) {
        if (type === "avatar" && avatarPreviewObjectUrl) {
            URL.revokeObjectURL(avatarPreviewObjectUrl);
            avatarPreviewObjectUrl = null;
        }

        if (type === "signature" && signaturePreviewObjectUrl) {
            URL.revokeObjectURL(signaturePreviewObjectUrl);
            signaturePreviewObjectUrl = null;
        }
    }

    function showAvatar(url = "") {
        releaseObjectUrl("avatar");

        if (url) {
            avatarPreview.src = url;
            avatarPreview.style.display = "block";
            avatarPlaceholder.style.display = "none";
        } else {
            avatarPreview.removeAttribute("src");
            avatarPreview.style.display = "none";
            avatarPlaceholder.style.display = "block";
        }
    }

    function showSignature(url = "") {
        if (!signaturePreview) return;

        releaseObjectUrl("signature");

        if (url) {
            signaturePreview.src = url;
            signaturePreview.style.display = "block";
            signaturePlaceholder.style.display = "none";
        } else {
            signaturePreview.removeAttribute("src");
            signaturePreview.style.display = "none";
            signaturePlaceholder.style.display = "block";
        }
    }

    function showLocalPreview(file, type) {
        const url = URL.createObjectURL(file);

        if (type === "avatar") {
            releaseObjectUrl("avatar");
            avatarPreviewObjectUrl = url;

            avatarPreview.src = url;
            avatarPreview.style.display = "block";
            avatarPlaceholder.style.display = "none";
        }

        if (type === "signature") {
            releaseObjectUrl("signature");
            signaturePreviewObjectUrl = url;

            signaturePreview.src = url;
            signaturePreview.style.display = "block";
            signaturePlaceholder.style.display = "none";
        }
    }

    // =====================================================
    // 6. TẠO KHU VỰC XEM TRƯỚC CHỮ KÝ
    // =====================================================

    function setupSignaturePreview() {
        if (!signatureBox) return;

        signaturePreview = document.createElement("img");
        signaturePreview.id = "teacherSignaturePreview";
        signaturePreview.alt = "Chữ ký giáo viên";
        signaturePreview.style.display = "none";
        signaturePreview.style.maxWidth = "100%";
        signaturePreview.style.maxHeight = "150px";
        signaturePreview.style.objectFit = "contain";
        signaturePreview.style.marginTop = "12px";

        signaturePlaceholder = document.createElement("p");
        signaturePlaceholder.id = "teacherSignaturePlaceholder";
        signaturePlaceholder.textContent = "Chưa có chữ ký";

        signatureDeleteButton = document.createElement("button");
        signatureDeleteButton.type = "button";
        signatureDeleteButton.id = "teacherDeleteSignature";
        signatureDeleteButton.className = "teacher-profile-delete";
        signatureDeleteButton.textContent = "Xóa chữ ký";
        signatureDeleteButton.style.display = "none";
        signatureDeleteButton.style.marginTop = "10px";

        signatureBox.appendChild(signaturePreview);
        signatureBox.appendChild(signaturePlaceholder);
        signatureBox.appendChild(signatureDeleteButton);
    }
	setupSignaturePreview();

// =====================================================
// 6A. TẢI DANH SÁCH HỌC HÀM VÀ CHUYÊN MÔN
// =====================================================

async function loadCatalogOptions(selectElement, path, placeholder) {
    if (!selectElement) return;

    const snapshot = await get(ref(db, path));

    selectElement.innerHTML = "";

    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = placeholder;
    selectElement.appendChild(defaultOption);

    if (!snapshot.exists()) return;

    const items = snapshot.val();

    Object.entries(items)
        .sort((a, b) =>
            String(a[1]?.name || "").localeCompare(
                String(b[1]?.name || ""),
                "vi"
            )
        )
        .forEach(([id, item]) => {
            if (!item?.name) return;

            const option = document.createElement("option");
            option.value = id;
            option.textContent = item.name;

            selectElement.appendChild(option);
        });
}

    // =====================================================
    // 7. ĐỌC VÀ HIỂN THỊ HỒ SƠ
    // =====================================================

    async function loadProfile() {
        const snapshot = await get(
            ref(db, `${PROFILE_PATH}/${currentUser.uid}/profile`)
        );

        currentProfile = snapshot.exists() ? snapshot.val() : {};

        uidInput.value = currentUser.uid;

        const fields = [
            "fullName",
            "gender",
            "birthDate",
            "phone",
            "gmail",
            "facebook",
            "zalo",
            "workplace",
            "academicTitle",
            "specialization"
        ];

        fields.forEach(name => {
            const input = form.elements.namedItem(name);

            if (input) {
                input.value = currentProfile[name] || "";
            }
        });

        showAvatar(currentProfile.avatar?.secureUrl || "");

        showSignature(currentProfile.signature?.secureUrl || "");

        avatarDeleteButton.style.display =
            currentProfile.avatar?.publicId ? "inline-block" : "none";

        signatureDeleteButton.style.display =
            currentProfile.signature?.publicId ? "inline-block" : "none";

        selectedAvatarFile = null;
        selectedSignatureFile = null;

        deleteAvatarPending = false;
        deleteSignaturePending = false;

        avatarInput.value = "";
        signatureInput.value = "";
    }

    // =====================================================
    // 8. KIỂM TRA FILE ẢNH
    // =====================================================

    function validateImage(file) {
        if (!file) return false;

        if (!file.type.startsWith("image/")) {
            showMessage("Vui lòng chọn file hình ảnh.");
            return false;
        }

        if (file.size <= 0 || file.size > MAX_IMAGE_SIZE) {
            showMessage("Ảnh phải có dung lượng tối đa 15 MB.");
            return false;
        }

        return true;
    }

    // =====================================================
    // 9. CHỌN ẢNH ĐẠI DIỆN
    // =====================================================

    avatarInput.addEventListener("change", () => {
        clearMessage();

        const file = avatarInput.files?.[0];

        if (!file) return;

        if (!validateImage(file)) {
            avatarInput.value = "";
            return;
        }

        selectedAvatarFile = file;
        deleteAvatarPending = false;

        showLocalPreview(file, "avatar");

        avatarDeleteButton.style.display = "inline-block";
    });

    // =====================================================
    // 10. CHỌN CHỮ KÝ
    // =====================================================

    signatureInput.addEventListener("change", () => {
        clearMessage();

        const file = signatureInput.files?.[0];

        if (!file) return;

        if (!validateImage(file)) {
            signatureInput.value = "";
            return;
        }

        selectedSignatureFile = file;
        deleteSignaturePending = false;

        showLocalPreview(file, "signature");

        signatureDeleteButton.style.display = "inline-block";
    });

    // =====================================================
    // 11. ĐÁNH DẤU XÓA ẢNH
    // =====================================================

    avatarDeleteButton.addEventListener("click", () => {
        if (!currentProfile.avatar?.publicId && !selectedAvatarFile) {
            return;
        }

        selectedAvatarFile = null;
        deleteAvatarPending = true;

        avatarInput.value = "";

        showAvatar("");

        showMessage(
            "Ảnh đại diện được đánh dấu xóa. Bấm Cập nhật để xác nhận.",
            true
        );
    });

    signatureDeleteButton.addEventListener("click", () => {
        if (!currentProfile.signature?.publicId && !selectedSignatureFile) {
            return;
        }

        selectedSignatureFile = null;
        deleteSignaturePending = true;

        signatureInput.value = "";

        showSignature("");

        showMessage(
            "Chữ ký được đánh dấu xóa. Bấm Cập nhật để xác nhận.",
            true
        );
    });

    // =====================================================
    // 12. CHUYỂN KẾT QUẢ UPLOAD THÀNH METADATA
    // =====================================================

    function getMediaMetadata(media) {
        return {
            assetId: media.assetId || "",
            fileId: media.fileId || media.assetId || "",
            role: media.role || "Teacher",
            category: media.category || "",
            publicId: media.publicId,
            resourceType: media.resourceType || "image",
            secureUrl: media.secureUrl,
            folder: media.folder || "",
            format: media.format || "",
            bytes: media.bytes || 0,
            width: media.width || null,
            height: media.height || null,
            originalFilename: media.originalFilename || "",
            uploadedBy: media.uploadedBy || currentUser.uid
        };
    }

    // =====================================================
    // 13. UPLOAD ẢNH
    // =====================================================

    async function uploadProfileImage(file, folder) {
        const media = await uploadMedia(file, { folder });

        if (!media?.secureUrl || !media?.publicId) {
            throw new Error("Google Drive không trả về đầy đủ thông tin ảnh.");
        }

        return getMediaMetadata(media);
    }

    // =====================================================
    // 14. LƯU HỒ SƠ
    // =====================================================

    form.addEventListener("submit", async event => {
        event.preventDefault();
        clearMessage();

        if (!currentUser) {
            showMessage("Không tìm thấy tài khoản đăng nhập.");
            return;
        }

        const originalButtonText = saveButton.textContent;
        const newlyUploaded = [];
	let profileSaved = false;
        saveButton.disabled = true;
        saveButton.textContent = "Đang cập nhật...";

        try {
            // 1. Lấy thông tin từ form
            const profileData = {
                uid: currentUser.uid,
                fullName: form.elements.fullName.value.trim(),
                gender: form.elements.gender.value,
                birthDate: form.elements.birthDate.value,
                phone: form.elements.phone.value.trim(),
                gmail: form.elements.gmail.value.trim(),
                facebook: form.elements.facebook.value.trim(),
                zalo: form.elements.zalo.value.trim(),
                workplace: form.elements.workplace.value.trim(),
                academicTitle: form.elements.academicTitle.value,
                specialization: form.elements.specialization.value,
                updatedAt: serverTimestamp()
            };

            // Giữ nguyên ảnh hiện tại nếu không chọn thay hoặc xóa
            let avatarData = currentProfile.avatar || null;
            let signatureData = currentProfile.signature || null;

            // 2. Upload ảnh đại diện mới
            if (selectedAvatarFile) {
                avatarData = await uploadProfileImage(
                    selectedAvatarFile,
                    AVATAR_FOLDER
                );

                newlyUploaded.push(avatarData);
            }

            // 3. Upload chữ ký mới
            if (selectedSignatureFile) {
                signatureData = await uploadProfileImage(
                    selectedSignatureFile,
                    SIGNATURE_FOLDER
                );

                newlyUploaded.push(signatureData);
            }

            // 4. Xử lý yêu cầu xóa ảnh
            if (deleteAvatarPending) {
                avatarData = null;
            }

            if (deleteSignaturePending) {
                signatureData = null;
            }

            profileData.avatar = avatarData;
            profileData.signature = signatureData;

            // 5. Lưu RTDB
            const profileRef = ref(
                db,
                `${PROFILE_PATH}/${currentUser.uid}/profile`
            );

            await update(profileRef, profileData);
	    profileSaved = true;
            // 6. Lưu thành công: xóa ảnh cũ không còn sử dụng
            const oldMedia = [];

            if (
                currentProfile.avatar?.publicId &&
                currentProfile.avatar.publicId !== avatarData?.publicId
            ) {
                oldMedia.push(currentProfile.avatar);
            }

            if (
                currentProfile.signature?.publicId &&
                currentProfile.signature.publicId !== signatureData?.publicId
            ) {
                oldMedia.push(currentProfile.signature);
            }

            let deleteWarning = false;

            for (const media of oldMedia) {
                try {
                    await deleteMedia(
                        media.publicId,
                        media.resourceType || "image"
                    );
                } catch (error) {
                    console.error("Không xóa được ảnh cũ:", error);
                    deleteWarning = true;
                }
            }

            // 7. Cập nhật trạng thái hồ sơ trên giao diện
            currentProfile = {
                ...currentProfile,
                ...profileData,
                updatedAt: Date.now()
            };

            selectedAvatarFile = null;
            selectedSignatureFile = null;

            deleteAvatarPending = false;
            deleteSignaturePending = false;

            avatarInput.value = "";
            signatureInput.value = "";

            if (avatarPreviewObjectUrl) {
                URL.revokeObjectURL(avatarPreviewObjectUrl);
                avatarPreviewObjectUrl = null;
            }

            if (signaturePreviewObjectUrl) {
                URL.revokeObjectURL(signaturePreviewObjectUrl);
                signaturePreviewObjectUrl = null;
            }

            showAvatar(avatarData?.secureUrl || "");
            showSignature(signatureData?.secureUrl || "");

            avatarDeleteButton.style.display =
                avatarData?.publicId ? "inline-block" : "none";

            signatureDeleteButton.style.display =
                signatureData?.publicId ? "inline-block" : "none";

            if (deleteWarning) {
                showMessage(
                    "Hồ sơ đã cập nhật, nhưng có ảnh cũ chưa xóa được trên Google Drive. Anh vui lòng kiểm tra lại.",
                    false
                );
            } else {
                showMessage("Cập nhật hồ sơ giáo viên thành công!", true);
            }

        } catch (error) {
    console.error("Lỗi cập nhật hồ sơ giáo viên:", error);

    // Chỉ xóa ảnh mới nếu RTDB chưa lưu thành công
    if (!profileSaved) {
        for (const media of newlyUploaded) {
            try {
                await deleteMedia(
                    media.publicId,
                    media.resourceType || "image"
                );
            } catch (deleteError) {
                console.error(
                    "Không thể xóa ảnh upload tạm:",
                    deleteError
                );
            }
        }
    }

    showMessage(
        error.message || "Không thể cập nhật hồ sơ giáo viên."
    );

        } finally {
            saveButton.disabled = false;
            saveButton.textContent = originalButtonText;
        }
    });

    // =====================================================
    // 15. KHỞI ĐỘNG HỒ SƠ
    // =====================================================

    async function initTeacherProfile() {
    try {

        const allowed = await requireRole("teacher", "logingv.html");

        if (!allowed) return;

        currentUser = await waitForCurrentUser();

        if (!currentUser) {
            window.location.replace("logingv.html");
            return;
        }

        // Gắn UID Firebase vào ô ID
        uidInput.value = currentUser.uid;

// Tải danh sách học hàm
await loadCatalogOptions(
    form.elements.academicTitle,
    "catalog/hocham",
    "-- Chọn học hàm --"
);

// Tải danh sách chuyên môn
await loadCatalogOptions(
    form.elements.specialization,
    "catalog/chuyenmon",
    "-- Chọn chuyên môn --"
);

// Sau khi có danh sách mới tải hồ sơ đã lưu
await loadProfile();

    } catch (error) {
        console.error("Lỗi tải hồ sơ giáo viên:", error);

        showMessage(
            "Không thể tải hồ sơ. Anh vui lòng tải lại trang."
        );
    }
}

initTeacherProfile();
}