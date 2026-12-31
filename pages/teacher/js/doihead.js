
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { ref, get, update} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const DEFAULT_HEADER = Object.freeze({
  tieuDe: "CHƯƠNG TRÌNH MÔN HỌC TIẾNG ANH",
  tenNganh: "LOGISTICS & SUPPLY CHAIN",
  slogan: "Program Editor: Nguyễn Huỳnh Ngọc Thanh – Trần Thị Ngọc Dư"
});

function waitForUser() {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);

  return new Promise((resolve, reject) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      if (user) resolve(user);
      else reject(new Error("Vui lòng đăng nhập tài khoản giáo viên."));
    }, (error) => {
      unsubscribe();
      reject(error);
    });
  });
}

export async function initDoiHead(container) {
  const root = container?.matches?.("[data-teacher-doihead]")
    ? container
    : container?.querySelector?.("[data-teacher-doihead]");

  if (!root) return () => {};

  const $ = (selector) => root.querySelector(selector);
  const cleanups = [];
  let destroyed = false;
  let uid = "";
  let editing = false;

  const titleInput = $("[data-dh-title]");
  const nameInput = $("[data-dh-name]");
  const sloganInput = $("[data-dh-slogan]");
  const editButton = $("[data-dh-edit]");
  const saveButton = $("[data-dh-save]");
  const defaultButton = $("[data-dh-default]");
  const messageBox = $("[data-dh-message]");

  const listen = (element, event, callback) => {
    if (!element) return;
    element.addEventListener(event, callback);
    cleanups.push(() => element.removeEventListener(event, callback));
  };

  function showMessage(message, type = "info") {
    messageBox.textContent = message;
    messageBox.className = `teacher-doihead-message teacher-doihead-${type}`;
    messageBox.hidden = !message;
  }

  function getFormData() {
    return {
      tieuDe: titleInput.value.trim(),
      tenNganh: nameInput.value.trim(),
      slogan: sloganInput.value.trim()
    };
  }

  function renderPreview(data = getFormData()) {
    $("[data-dh-preview-title]").textContent = data.tieuDe;
    $("[data-dh-preview-name]").textContent = data.tenNganh;
    $("[data-dh-preview-slogan]").textContent = data.slogan;
  }

  function fillForm(data = DEFAULT_HEADER) {
    titleInput.value = data.tieuDe || DEFAULT_HEADER.tieuDe;
    nameInput.value = data.tenNganh || DEFAULT_HEADER.tenNganh;
    sloganInput.value = data.slogan || DEFAULT_HEADER.slogan;
    renderPreview();
  }

  function setEditing(value) {
    editing = value;
    titleInput.disabled = !value;
    nameInput.disabled = !value;
    sloganInput.disabled = !value;
    editButton.disabled = value;
    saveButton.disabled = !value;
  }

  async function loadData() {
    const snapshot = await get(ref(db, `users/teacher/${uid}`));
    const account = snapshot.exists() ? snapshot.val() : null;

    if (!account || account.role !== "teacher" || account.status !== "active") {
      throw new Error("Tài khoản không có quyền Giáo viên hoặc đã bị khóa.");
    }

    const dataSnapshot = await get(ref(db, `hanhchinh/doihead/${uid}`));

    if (dataSnapshot.exists()) {
      const saved = dataSnapshot.val() || {};
      fillForm({
        tieuDe: saved.tieuDe,
        tenNganh: saved.tenNganh,
        slogan: saved.slogan
      });
    } else {
      fillForm(DEFAULT_HEADER);
    }

    setEditing(false);
  }

  listen(editButton, "click", () => {
    setEditing(true);
    showMessage("Anh/chị có thể chỉnh sửa 3 nội dung tiêu đề.", "info");
    titleInput.focus();
  });

  [titleInput, nameInput, sloganInput].forEach((input) => {
    listen(input, "input", () => renderPreview());
  });

  listen(defaultButton, "click", () => {
    fillForm(DEFAULT_HEADER);
    setEditing(true);
    showMessage(
      "Đã đưa nội dung về mặc định trên giao diện. Nhấn Lưu cập nhật nếu muốn lưu nội dung này.",
      "info"
    );
  });

  listen(saveButton, "click", async () => {
    if (!uid || !editing) return;

    const data = getFormData();

    if (!data.tieuDe || !data.tenNganh || !data.slogan) {
      showMessage("Vui lòng nhập đầy đủ cả 3 nội dung.", "error");
      return;
    }

    saveButton.disabled = true;

    try {
      await update(ref(db, `hanhchinh/doihead/${uid}`), {
        ...data,
        updatedAt: Date.now()
      });

      if (destroyed) return;

      fillForm(data);
	setEditing(false);

	// Báo cho trang chủ cập nhật tiêu đề sau khi Firebase đã lưu thành công.
	window.dispatchEvent(new CustomEvent("site-header-updated", {
  	detail: {
    	uid,
    	...data
 	 }
	}));

showMessage("Đã lưu cập nhật tiêu đề web.", "success");
    } catch (error) {
      console.error("ĐỔI TIÊU ĐỀ: Lỗi lưu Firebase", error);
      showMessage(
        error.message || "Không thể lưu cập nhật. Vui lòng thử lại.",
        "error"
      );
      saveButton.disabled = false;
    }
  });

  try {
    const user = await waitForUser();
    if (destroyed) return () => cleanups.forEach((fn) => fn());

    uid = user.uid;
    await loadData();

    if (!destroyed) {
      showMessage("Đã tải thông tin tiêu đề của tài khoản giáo viên.", "success");
    }
  } catch (error) {
    console.error("ĐỔI TIÊU ĐỀ: Lỗi khởi tạo", error);
    showMessage(error.message || "Không thể tải thông tin tiêu đề.", "error");
    setEditing(false);
    editButton.disabled = true;
    defaultButton.disabled = true;
  }

  return () => {
    destroyed = true;
    cleanups.forEach((fn) => fn());
  };
}
