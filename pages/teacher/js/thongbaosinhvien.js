import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get, set, remove} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { onAuthStateChanged} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

export async function initThongBaoSinhVien(container) {

    const root = container.matches("[data-teacher-thongbao]")
        ? container
        : container.querySelector("[data-teacher-thongbao]");

    if (!root) return () => {};

    const $ = selector => root.querySelector(selector);

    const tieude = $("#tieude");
    const tbLop = $("#tbLop");
    const tbNoiDung = $("#tbNoiDung");

    const btnAdd = $("#btnAdd");
    const btnSave = $("#btnSave");
    const btnCancel = $("#btnCancel");

    const testList = $("#test_list");
    const thongbaoCount = $("#thongbaoCount");
    const toast = $("#thongbaoToast");

    let teacherId = null;
    let currentEditId = null;

    let lopNameMap = {};
    let thongbaoData = {};

    let toastTimer = null;
    let destroyed = false;

    const listeners = [];

    function on(element, event, callback) {
        if (!element) return;

        element.addEventListener(event, callback);

        listeners.push(() => {
            element.removeEventListener(event, callback);
        });
    }

    function showToast(message, type = "success") {
        if (!toast || destroyed) return;

        toast.textContent = message;
        toast.className = `thongbao-toast show ${type}`;

        clearTimeout(toastTimer);

        toastTimer = setTimeout(() => {
            toast.classList.remove("show");
        }, 3000);
    }

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        })[char]);
    }

    function getTeacherPath() {
        return `teacher/${teacherId}/thongbao`;
    }

    function waitForUser() {
        if (auth.currentUser) {
            return Promise.resolve(auth.currentUser);
        }

        return new Promise(resolve => {
            let unsubscribe = null;

            unsubscribe = onAuthStateChanged(
                auth,
                user => {
                    if (unsubscribe) unsubscribe();
                    resolve(user);
                },
                () => {
                    if (unsubscribe) unsubscribe();
                    resolve(null);
                }
            );
        });
    }

    // ================= LOAD DANH SÁCH LỚP =================

    async function loadThongBaoLop() {
        const snapshot = await get(ref(db, "catalog/lop"));

        const data = snapshot.exists() ? snapshot.val() : {};

        lopNameMap = {};

        tbLop.innerHTML = '<option value="">Chọn lớp</option>';

        Object.entries(data).forEach(([id, item]) => {
            const name = item?.name || id;

            lopNameMap[id] = name;

            const option = document.createElement("option");
            option.value = id;
            option.textContent = name;

            tbLop.appendChild(option);
        });
    }

    // ================= FORM DATA =================

    function getFormData() {
        return {
            tieude: tieude.value.trim(),
            noidung: tbNoiDung.innerHTML.trim(),
            lop: tbLop.value,
            updatedAt: Date.now()
        };
    }

    function clearForm() {
        currentEditId = null;

        tieude.value = "";
        tbLop.value = "";
        tbNoiDung.innerHTML = "";

        btnAdd.hidden = false;
        btnSave.hidden = true;
        btnCancel.hidden = true;
    }

    // ================= LẤY NỘI DUNG RÚT GỌN =================

    function getPlainText(html) {
        const element = document.createElement("div");
        element.innerHTML = html || "";

        return (element.textContent || element.innerText || "")
            .replace(/\s+/g, " ")
            .trim();
    }

    // ================= LOAD DANH SÁCH =================

    async function loadList() {
        const snapshot = await get(ref(db, getTeacherPath()));

        thongbaoData = snapshot.exists() ? snapshot.val() : {};

        renderList();
    }

    function renderList() {
        const entries = Object.entries(thongbaoData || {})
            .sort((a, b) =>
                (b[1].updatedAt || 0) - (a[1].updatedAt || 0)
            );

        thongbaoCount.textContent = `${entries.length} thông báo`;

        if (!entries.length) {
            testList.innerHTML = `
                <tr>
                    <td colspan="6" class="thongbao-empty">
                        Chưa có thông báo nào.
                    </td>
                </tr>
            `;
            return;
        }

        testList.innerHTML = entries.map(([id, item], index) => {

            const ngay = item.updatedAt
                ? new Date(item.updatedAt).toLocaleDateString("vi-VN")
                : "";

            const tenLop = lopNameMap[item.lop] || item.lop || "";

            const noiDung = getPlainText(item.noidung).substring(0, 100);

            return `
                <tr>
                    <td>${index + 1}</td>

                    <td>${escapeHTML(ngay)}</td>

                    <td>${escapeHTML(tenLop)}</td>

                    <td class="thongbao-title-cell">
                        ${escapeHTML(item.tieude || "")}
                    </td>

                    <td class="thongbao-content-cell">
                        ${escapeHTML(noiDung)}
                        ${noiDung.length >= 100 ? "..." : ""}
                    </td>

                    <td class="thongbao-action-cell">
                        <button
                            type="button"
                            class="thongbao-action edit"
                            data-action="edit"
                            data-id="${escapeHTML(id)}"
                        >✏️ Sửa</button>

                        <button
                            type="button"
                            class="thongbao-action delete"
                            data-action="delete"
                            data-id="${escapeHTML(id)}"
                        >🗑 Xóa</button>
                    </td>
                </tr>
            `;
        }).join("");
    }

    // ================= THÊM THÔNG BÁO =================

    async function addThongBao() {
        try {
            const data = getFormData();

            if (!data.lop) {
                return showToast("Anh chưa chọn lớp.", "error");
            }

            if (!data.tieude) {
                return showToast("Anh chưa nhập tiêu đề.", "error");
            }

            if (!getPlainText(data.noidung)) {
                return showToast("Anh chưa nhập nội dung thông báo.", "error");
            }

            const duplicate = Object.values(thongbaoData).some(
                item =>
                    item.tieude?.trim().toLowerCase() ===
                    data.tieude.toLowerCase()
            );

            if (duplicate) {
                return showToast("Tiêu đề thông báo đã tồn tại.", "error");
            }

            const id = `tb_${Date.now()}`;

            await set(ref(db, `${getTeacherPath()}/${id}`), data);

            showToast("Đã thêm thông báo.");

            clearForm();
            await loadList();

        } catch (error) {
            console.error("Lỗi thêm thông báo:", error);
            showToast("Không thể thêm thông báo.", "error");
        }
    }

    // ================= SỬA THÔNG BÁO =================

    function editThongBao(id) {
        const item = thongbaoData[id];

        if (!item) return;

        currentEditId = id;

        tieude.value = item.tieude || "";
        tbLop.value = item.lop || "";
        tbNoiDung.innerHTML = item.noidung || "";

        btnAdd.hidden = true;
        btnSave.hidden = false;
        btnCancel.hidden = false;

        tieude.focus();
    }

    // ================= LƯU THAY ĐỔI =================

    async function saveThongBao() {
        if (!currentEditId) {
            return showToast("Chưa chọn thông báo cần sửa.", "error");
        }

        try {
            const data = getFormData();

            if (!data.lop) {
                return showToast("Anh chưa chọn lớp.", "error");
            }

            if (!data.tieude) {
                return showToast("Anh chưa nhập tiêu đề.", "error");
            }

            if (!getPlainText(data.noidung)) {
                return showToast("Anh chưa nhập nội dung.", "error");
            }

            const duplicate = Object.entries(thongbaoData).some(
                ([id, item]) =>
                    id !== currentEditId &&
                    item.tieude?.trim().toLowerCase() ===
                    data.tieude.toLowerCase()
            );

            if (duplicate) {
                return showToast("Tiêu đề thông báo đã tồn tại.", "error");
            }

            await set(
                ref(db, `${getTeacherPath()}/${currentEditId}`),
                data
            );

            showToast("Đã lưu thay đổi.");

            clearForm();
            await loadList();

        } catch (error) {
            console.error("Lỗi lưu thông báo:", error);
            showToast("Không thể lưu thông báo.", "error");
        }
    }

    // ================= XÓA THÔNG BÁO =================

    async function deleteThongBao(id) {
        if (!thongbaoData[id]) return;

        if (!confirm("Anh có chắc muốn xóa thông báo này không?")) {
            return;
        }

        try {
            await remove(ref(db, `${getTeacherPath()}/${id}`));

            if (currentEditId === id) {
                clearForm();
            }

            showToast("Đã xóa thông báo.");

            await loadList();

        } catch (error) {
            console.error("Lỗi xóa thông báo:", error);
            showToast("Không thể xóa thông báo.", "error");
        }
    }

    // ================= THANH CÔNG CỤ EDITOR =================



    root.querySelectorAll(".thongbao-editor-toolbar button").forEach(button => {
        on(button, "click", () => {
            tbNoiDung.focus();

            document.execCommand(button.dataset.command, false, null);
        });
    });

    // ================= EVENT =================

    on(btnAdd, "click", addThongBao);
    on(btnSave, "click", saveThongBao);
    on(btnCancel, "click", clearForm);

    on(testList, "click", event => {
        const button = event.target.closest("[data-action]");
        if (!button) return;

        const { action, id } = button.dataset;

        if (action === "edit") editThongBao(id);
        if (action === "delete") deleteThongBao(id);
    });

    // ================= KHỞI TẠO =================

    try {
        const loginURL = new URL("logingv.html", window.location.href).href;
        const allowed = await requireRole("teacher", loginURL);

        if (allowed === false || destroyed) return cleanup;

        const user = await waitForUser();

        if (!user) {
            showToast("Không xác định được tài khoản giáo viên.", "error");
            return cleanup;
        }

        teacherId = user.uid;

        await loadThongBaoLop();

        if (destroyed) return cleanup;

        await loadList();

    } catch (error) {
        console.error("Lỗi khởi tạo thông báo:", error);

        testList.innerHTML = `
            <tr>
                <td colspan="6" class="thongbao-empty">
                    Không thể tải dữ liệu thông báo.
                </td>
            </tr>
        `;

        showToast("Lỗi tải dữ liệu. Vui lòng thử lại.", "error");
    }

    return cleanup;

    function cleanup() {
        destroyed = true;

        clearTimeout(toastTimer);

        listeners.forEach(removeListener => removeListener());
    }
}