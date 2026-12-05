
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

export async function initHoSoSVView(container) {
  const root = container?.matches?.("[data-hoso-sv]")
    ? container
    : container?.querySelector?.("[data-hoso-sv]");

  if (!root) return () => {};

  let destroyed = false;

  const $ = (selector) => root.querySelector(selector);

  // Chờ Firebase Auth khôi phục phiên đăng nhập.
  const waitForUser = () => new Promise((resolve) => {
    if (auth.currentUser) {
      resolve(auth.currentUser);
      return;
    }

    const unsubscribe = onAuthStateChanged(
      auth,
      (user) => {
        unsubscribe();
        resolve(user);
      },
      () => {
        unsubscribe();
        resolve(null);
      }
    );
  });

  const setText = (selector, value) => {
    const node = $(selector);

    if (node) {
      node.textContent =
        value == null || value === ""
          ? "—"
          : String(value);
    }
  };

  const showMessage = (message, isError = false) => {
    const node = $("#svProfileMessage");

    if (!node) return;

    node.hidden = !message;
    node.textContent = message || "";
    node.classList.toggle("is-error", isError);
  };

  // Chuyển YYYY-MM-DD thành DD/MM/YYYY.
  const formatDate = (value) => {
    if (!value) return "—";

    const match = String(value)
      .trim()
      .match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

    return match
      ? `${match[3].padStart(2, "0")}/${match[2].padStart(2, "0")}/${match[1]}`
      : String(value);
  };

  // Hiển thị ảnh đại diện, nếu không có ảnh thì hiển thị chữ viết tắt.
  const setAvatar = (profile, fullName) => {
    const image = $("#svProfileAvatarImage");
    const fallback = $("#svProfileAvatarFallback");

    if (!image || !fallback) return;

    const avatar = profile?.avatar || {};

    const url =
      avatar.url ||
      avatar.secureUrl ||
      profile?.avatarUrl ||
      "";

    fallback.textContent =
      String(fullName || "SV")
        .trim()
        .split(/\s+/)
        .slice(-2)
        .map((part) => part[0] || "")
        .join("")
        .toLocaleUpperCase("vi") || "SV";

    image.hidden = true;
    fallback.hidden = false;
    image.removeAttribute("src");

    if (!url) return;

    image.onload = () => {
      if (destroyed) return;

      image.hidden = false;
      fallback.hidden = true;
    };

    image.onerror = () => {
      image.hidden = true;
      fallback.hidden = false;
    };

    image.src = url;
  };

  try {
    const currentUser = await waitForUser();

    if (!currentUser) {
      throw new Error(
        "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
      );
    }

    // Kiểm tra đúng vai trò sinh viên.
    const allowed = await requireRole("student", "loginsv.html");

    if (allowed === false || destroyed) {
      return () => {};
    }

    const uid = currentUser.uid;

    // Chỉ đọc hồ sơ của chính sinh viên đang đăng nhập.
    const snapshot = await get(
      ref(db, `student/${uid}/profile`)
    );

    if (destroyed) return () => {};

    if (!snapshot.exists()) {
      throw new Error(
        "Chưa tìm thấy hồ sơ sinh viên trong hệ thống."
      );
    }

    const profile = snapshot.val() || {};

    // Lấy tên lớp từ hồ sơ trước.
    let className = profile.className || "";

    // Nếu hồ sơ chưa có className thì đọc danh mục lớp.
    if (!className && profile.classId) {
      const classSnapshot = await get(
        ref(db, `catalog/lop/${profile.classId}/name`)
      );

      if (destroyed) return () => {};

      if (classSnapshot.exists()) {
        className = classSnapshot.val() || "";
      }
    }

    const fullName = profile.fullName || "";

    // Đổ dữ liệu vào giao diện.
    setText("#svProfileUid", uid);
    setText("#svProfileId", uid);

    setText("#svProfileFullName", fullName);
    setText("#svProfileName", fullName);

    setText("#svProfileGender", profile.gender);
    setText("#svProfileBirthDate", formatDate(profile.birthDate));

    setText("#svProfilePhone", profile.phone);

    setText(
      "#svProfileGmail",
      profile.gmail || currentUser.email || ""
    );

    setText("#svProfileFacebook", profile.facebook);
    setText("#svProfileZalo", profile.zalo);

    setText("#svProfileSchool", profile.school);

    setText(
      "#svProfileClass",
      className || profile.classId || ""
    );

    setAvatar(profile, fullName);

    showMessage("");

  } catch (error) {
    console.error("Tải hồ sơ sinh viên lỗi:", error);

    showMessage(
      error?.message || "Không thể tải hồ sơ sinh viên.",
      true
    );

    setText(
      "#svProfileFullName",
      "Không tải được hồ sơ"
    );
  }

  // Hàm dọn dẹp khi chuyển sang tab khác.
  return () => {
    destroyed = true;
  };
}
