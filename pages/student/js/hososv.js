
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get, set} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { uploadMedia, deleteMedia} from "../../../scripts/mediaService.js";

const $ = (id) => document.getElementById(id);

const form = $("studentProfileForm");
const avatarInput = $("studentAvatar");
const avatarPreview = $("studentAvatarPreview");
const avatarPlaceholder = $("studentAvatarPlaceholder");
const deleteAvatarButton = $("studentDeleteAvatar");
const classSelect = $("studentClass");
const saveButton = form?.querySelector(".student-profile-save");

let currentUid = null;
let currentAvatar = null;
let selectedAvatarFile = null;
let isSaving = false;

function showMessage(message, type = "info") {
  // Dùng thông báo đơn giản, không phụ thuộc thư viện bên ngoài.
  alert(message);
}

function setAvatarPreview(url) {
  if (url) {
    avatarPreview.src = url;
    avatarPreview.style.display = "block";
    avatarPlaceholder.style.display = "none";
  } else {
    avatarPreview.removeAttribute("src");
    avatarPreview.style.display = "none";
    avatarPlaceholder.style.display = "";
  }
}

function setFormDisabled(disabled) {
  if (!form) return;

  form.querySelectorAll("input, select, button").forEach((element) => {
    if (element.id === "studentProfileId") return;
    element.disabled = disabled;
  });
}

function getAvatarMetadata(result) {
  const media = result?.media || result;

  const secureUrl =
    media?.secureUrl ||
    media?.url ||
    "";

  const publicId =
    media?.publicId ||
    "";

  const resourceType =
    media?.resourceType ||
    media?.resource_type ||
    "image";

  if (!secureUrl || !publicId) {
    throw new Error("Không nhận được thông tin ảnh từ máy chủ Google Drive.");
  }

  return {
    secureUrl,
    publicId,
    fileId: media?.fileId || media?.assetId || "",
    role: media?.role || "Student",
    category: media?.category || "Avatar",
    resourceType,
    uploadedAt: Date.now()
  };
}

async function loadClasses() {
  if (!classSelect) return;

  classSelect.innerHTML = '<option value="">-- Chọn lớp --</option>';

  try {
    const snapshot = await get(ref(db, "catalog/lop"));

    if (!snapshot.exists()) return;

    const classes = snapshot.val();

    Object.entries(classes).forEach(([classId, item]) => {
      if (!item || !item.name) return;

      const option = document.createElement("option");
      option.value = classId;
      option.textContent = item.name;
      classSelect.appendChild(option);
    });
  } catch (error) {
    console.error("Lỗi tải danh sách lớp:", error);
    showMessage("Không tải được danh sách lớp. Anh vui lòng thử tải lại trang.");
  }
}

async function loadStudentProfile(uid) {
  const profileRef = ref(db, `student/${uid}/profile`);
  const snapshot = await get(profileRef);

  if (!snapshot.exists()) {
    currentAvatar = null;
    setAvatarPreview("");
    return;
  }

  const profile = snapshot.val();

  $("studentFullName").value = profile.fullName || "";
  $("studentGender").value = profile.gender || "";
  $("studentBirthDate").value = profile.birthDate || "";
  $("studentPhone").value = profile.phone || "";
  $("studentGmail").value = profile.gmail || "";
  $("studentFacebook").value = profile.facebook || "";
  $("studentZalo").value = profile.zalo || "";
  $("studentSchool").value = profile.school || "";

  currentAvatar = profile.avatar || null;
  setAvatarPreview(currentAvatar?.secureUrl || "");

  if (classSelect && profile.classId) {
    const exists = [...classSelect.options].some(
      (option) => option.value === profile.classId
    );

    if (exists) {
      classSelect.value = profile.classId;
    } else if (profile.className) {
      // Giữ lại lớp đã lưu nếu lớp đó hiện không còn trong danh mục.
      const option = document.createElement("option");
      option.value = profile.classId;
      option.textContent = profile.className;
      classSelect.appendChild(option);
      classSelect.value = profile.classId;
    }
  }
}

function getProfileData() {
  const classId = classSelect?.value || "";
  const selectedOption = classSelect?.selectedOptions?.[0];

  return {
    fullName: $("studentFullName").value.trim(),
    gender: $("studentGender").value,
    birthDate: $("studentBirthDate").value,
    phone: $("studentPhone").value.trim(),
    gmail: $("studentGmail").value.trim(),
    facebook: $("studentFacebook").value.trim(),
    zalo: $("studentZalo").value.trim(),
    school: $("studentSchool").value.trim(),
    classId,
    className: classId ? selectedOption?.textContent || "" : ""
  };
}

async function uploadSelectedAvatar() {
  if (!selectedAvatarFile) return currentAvatar;

  const result = await uploadMedia(selectedAvatarFile, {
    folder: "Englishcommercedn/avata"
  });

  return getAvatarMetadata(result);
}

async function saveProfile(event) {
  event.preventDefault();

  if (!currentUid || isSaving) return;

  const profileData = getProfileData();

  if (!profileData.fullName) {
    showMessage("Anh vui lòng nhập họ và tên sinh viên.");
    $("studentFullName").focus();
    return;
  }

  if (!profileData.classId) {
  showMessage("Anh vui lòng chọn lớp trước khi cập nhật hồ sơ.");
  classSelect?.focus();
  return;
  }

  isSaving = true;
  if (saveButton) {
    saveButton.disabled = true;
    saveButton.textContent = "Đang lưu...";
  }

  let newAvatar = currentAvatar;
let uploadedNewAvatar = null;

try {
  const profileRef = ref(db, `student/${currentUid}/profile`);

  // BƯỚC 1: Lưu thông tin hồ sơ và classId trước.
  // Giữ nguyên avatar hiện tại trong lúc chờ upload ảnh mới.
  const profileBeforeUpload = {
    ...profileData,
    avatar: currentAvatar || null,
    updatedAt: Date.now()
  };

  await set(profileRef, profileBeforeUpload);

  // BƯỚC 2: Upload avatar mới sau khi classId đã được lưu.
  if (selectedAvatarFile) {
    newAvatar = await uploadSelectedAvatar();

    if (newAvatar !== currentAvatar) {
      uploadedNewAvatar = newAvatar;
    }
  }

  // BƯỚC 3: Cập nhật metadata avatar.
  const profile = {
    ...profileData,
    avatar: newAvatar || null,
    updatedAt: Date.now()
  };

  await set(profileRef, profile);

    const oldAvatar = currentAvatar;

    currentAvatar = newAvatar;
    selectedAvatarFile = null;
    if (avatarInput) avatarInput.value = "";

    setAvatarPreview(currentAvatar?.secureUrl || "");

    // Chỉ xóa ảnh cũ sau khi hồ sơ mới đã lưu thành công.
    if (
      oldAvatar?.publicId &&
      newAvatar?.publicId &&
      oldAvatar.publicId !== newAvatar.publicId
    ) {
      try {
        await deleteMedia(
          oldAvatar.publicId,
          oldAvatar.resourceType || "image"
        );
      } catch (deleteError) {
        console.warn("Không xóa được ảnh đại diện cũ:", deleteError);
      }
    }

    showMessage("Cập nhật hồ sơ sinh viên thành công!", "success");
  } catch (error) {
    console.error("Lỗi lưu hồ sơ sinh viên:", error);

    // Nếu tải ảnh mới thành công nhưng lưu hồ sơ thất bại,
    // cố gắng xóa ảnh mới để tránh ảnh thừa trên Google Drive.
    if (uploadedNewAvatar?.publicId) {
      try {
        await deleteMedia(
          uploadedNewAvatar.publicId,
          uploadedNewAvatar.resourceType || "image"
        );
      } catch (cleanupError) {
        console.warn("Không dọn được ảnh vừa tải lên:", cleanupError);
      }
    }

    showMessage(
      error?.message || "Không thể lưu hồ sơ. Anh vui lòng thử lại."
    );
  } finally {
    isSaving = false;

    if (saveButton) {
      saveButton.disabled = false;
      saveButton.textContent = "Cập nhật";
    }
  }
}

async function removeAvatar() {
  if (!currentUid) return;

  if (!currentAvatar?.publicId && !selectedAvatarFile) {
    showMessage("Sinh viên chưa có ảnh đại diện.");
    return;
  }

  if (!confirm("Anh có chắc muốn xóa ảnh đại diện?")) return;

  // Nếu ảnh mới chỉ đang chọn ở máy, chưa tải lên,
  // chỉ cần hủy lựa chọn.
  if (selectedAvatarFile && !currentAvatar?.publicId) {
    selectedAvatarFile = null;
    if (avatarInput) avatarInput.value = "";
    setAvatarPreview("");
    return;
  }

  try {
    // Xóa metadata trong RTDB trước.
    const profileRef = ref(db, `student/${currentUid}/profile`);
    const snapshot = await get(profileRef);

    if (snapshot.exists()) {
      const profile = snapshot.val();
      profile.avatar = null;
      profile.updatedAt = Date.now();
      await set(profileRef, profile);
    }

    const oldAvatar = currentAvatar;
    currentAvatar = null;
    selectedAvatarFile = null;

    if (avatarInput) avatarInput.value = "";
    setAvatarPreview("");

    if (oldAvatar?.publicId) {
      try {
        await deleteMedia(
          oldAvatar.publicId,
          oldAvatar.resourceType || "image"
        );
      } catch (error) {
        console.warn("Metadata đã xóa nhưng Google Drive chưa xóa được ảnh:", error);
        showMessage(
          "Đã xóa ảnh khỏi hồ sơ, nhưng chưa xóa được tệp trên Google Drive. Cần kiểm tra quyền xóa ảnh."
        );
        return;
      }
    }

    showMessage("Đã xóa ảnh đại diện.");
  } catch (error) {
    console.error("Lỗi xóa ảnh đại diện:", error);
    showMessage("Không thể xóa ảnh đại diện. Anh vui lòng thử lại.");
  }
}

function bindEvents() {
  form?.addEventListener("submit", saveProfile);

  avatarInput?.addEventListener("change", () => {
    const file = avatarInput.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      showMessage("Vui lòng chọn tệp hình ảnh.");
      avatarInput.value = "";
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      showMessage("Ảnh đại diện không được vượt quá 10 MB.");
      avatarInput.value = "";
      return;
    }

    selectedAvatarFile = file;
    setAvatarPreview(URL.createObjectURL(file));
  });

  deleteAvatarButton?.addEventListener("click", removeAvatar);
}

function initStudentProfile() {
  if (!form) {
    console.error("Không tìm thấy studentProfileForm.");
    return;
  }

  bindEvents();

  onAuthStateChanged(auth, async (user) => {
    if (!user) return;

    currentUid = user.uid;

    $("studentProfileId").value = user.uid;
    setFormDisabled(true);

    try {
      await loadClasses();
      await loadStudentProfile(user.uid);
    } catch (error) {
      console.error("Lỗi khởi tạo hồ sơ sinh viên:", error);
      showMessage("Không thể tải hồ sơ sinh viên.");
    } finally {
      setFormDisabled(false);
    }
  });
}

initStudentProfile();
