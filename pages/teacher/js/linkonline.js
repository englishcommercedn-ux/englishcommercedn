import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";

import {
    ref,
    get,
    set,
    remove
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";


export async function initLinkOnline(container) {

    const root = container.matches("[data-teacher-linkonline]")
        ? container
        : container.querySelector("[data-teacher-linkonline]");

    if (!root) return () => {};

    const $ = selector => root.querySelector(selector);

    const linkMade = $("#link_made");
    const linkLop = $("#linkLop");
    const btnAdd = $("#btnAdd");
    const btnSave = $("#btnSave");
    const btnCancel = $("#btnCancel");
    const testList = $("#test_list");
    const linkCount = $("#linkCount");
    const toast = $("#linkToast");

    let teacherId = null;
    let currentEditId = null;
    let lopNameMap = {};
    let linkData = {};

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
        toast.className = `linkonline-toast show ${type}`;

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
        return `teacher/${teacherId}/linkday`;
    }

    function validateLink(value) {
        try {
            const url = new URL(value);

            if (url.protocol !== "https:") return false;

            const host = url.hostname.toLowerCase();

            return (
                host === "zoom.us" ||
                host.endsWith(".zoom.us") ||
                host === "meet.google.com"
            );

        } catch {
            return false;
        }
    }

    function getFormData() {
        return {
            made: linkMade.value.trim(),
            lop: linkLop.value,
            updatedAt: Date.now()
        };
    }

    function clearForm() {
        currentEditId = null;

        linkMade.value = "";
        linkLop.value = "";

        btnAdd.hidden = false;
        btnSave.hidden = true;
        btnCancel.hidden = true;
    }

    // Chờ Firebase Authentication xác định tài khoản
    function waitForUser() {
        if (auth.currentUser) {
            return Promise.resolve(auth.currentUser);
        }

        return new Promise(resolve => {
            const unsubscribe = onAuthStateChanged(auth, user => {
                unsubscribe();
                resolve(user);
            }, () => {
                resolve(null);
            });
        });
    }

    // ================= LOAD DANH MỤC LỚP =================

    async function loadLinkLop() {
        const snapshot = await get(ref(db, "catalog/lop"));

        const data = snapshot.exists() ? snapshot.val() : {};

        lopNameMap = {};

        linkLop.innerHTML = '<option value="">Chọn lớp</option>';

        Object.entries(data).forEach(([id, item]) => {
            const name = item?.name || id;

            lopNameMap[id] = name;

            const option = document.createElement("option");
            option.value = id;
            option.textContent = name;

            linkLop.appendChild(option);
        });
    }

    // ================= LOAD DANH SÁCH LINK =================

    async function loadList() {
        const snapshot = await get(ref(db, getTeacherPath()));

        linkData = snapshot.exists() ? snapshot.val() : {};

        renderList();
    }

    function renderList() {
        const entries = Object.entries(linkData || {});

        linkCount.textContent = `${entries.length} link`;

        if (!entries.length) {
            testList.innerHTML = `
                <tr>
                    <td colspan="4" class="linkonline-empty">
                        Chưa có link dạy online.
                    </td>
                </tr>
            `;
            return;
        }

        testList.innerHTML = entries.map(([id, item], index) => {
            const tenLop = lopNameMap[item.lop] || item.lop || "";

            return `
                <tr>
                    <td>${index + 1}</td>

                    <td class="linkonline-url">
                        <a
                            href="${escapeHTML(item.made)}"
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            ${escapeHTML(item.made)}
                        </a>
                    </td>

                    <td>${escapeHTML(tenLop)}</td>

                    <td class="linkonline-actions-cell">
                        <button
                            type="button"
                            class="linkonline-action edit"
                            data-action="edit"
                            data-id="${escapeHTML(id)}"
                        >✏️ Sửa</button>

                        <button
                            type="button"
                            class="linkonline-action preview"
                            data-action="preview"
                            data-id="${escapeHTML(id)}"
                        >👁 Xem</button>

                        <button
                            type="button"
                            class="linkonline-action delete"
                            data-action="delete"
                            data-id="${escapeHTML(id)}"
                        >🗑 Xóa</button>
                    </td>
                </tr>
            `;
        }).join("");
    }

    // ================= THÊM LINK =================

    async function addLink() {
        try {
            const data = getFormData();

            if (!data.lop) {
                return showToast("Anh chưa chọn lớp.", "error");
            }

            if (!data.made) {
                return showToast("Anh chưa nhập link.", "error");
            }

            if (!validateLink(data.made)) {
                return showToast(
                    "Link không hợp lệ. Chỉ chấp nhận Zoom hoặc Google Meet.",
                    "error"
                );
            }

            const duplicate = Object.values(linkData).some(
                item => item.made === data.made
            );

            if (duplicate) {
                return showToast("Link này đã tồn tại.", "error");
            }

            const id = `link_${Date.now()}`;

            await set(ref(db, `${getTeacherPath()}/${id}`), data);

            showToast("Đã thêm link dạy online.");

            clearForm();
            await loadList();

        } catch (error) {
            console.error("Lỗi thêm link:", error);
            showToast("Không thể thêm link. Vui lòng thử lại.", "error");
        }
    }

    // ================= SỬA LINK =================

    function editLink(id) {
        const item = linkData[id];

        if (!item) return;

        currentEditId = id;

        linkMade.value = item.made || "";
        linkLop.value = item.lop || "";

        btnAdd.hidden = true;
        btnSave.hidden = false;
        btnCancel.hidden = false;

        linkMade.focus();
    }

    // ================= LƯU THAY ĐỔI =================

    async function saveLink() {
        if (!currentEditId) {
            return showToast("Chưa chọn link cần sửa.", "error");
        }

        try {
            const data = getFormData();

            if (!data.lop) {
                return showToast("Anh chưa chọn lớp.", "error");
            }

            if (!data.made || !validateLink(data.made)) {
                return showToast("Link Zoom hoặc Google Meet không hợp lệ.", "error");
            }

            const duplicate = Object.entries(linkData).some(
                ([id, item]) =>
                    id !== currentEditId && item.made === data.made
            );

            if (duplicate) {
                return showToast("Link này đã tồn tại.", "error");
            }

            await set(
                ref(db, `${getTeacherPath()}/${currentEditId}`),
                data
            );

            showToast("Đã lưu thay đổi.");

            clearForm();
            await loadList();

        } catch (error) {
            console.error("Lỗi lưu link:", error);
            showToast("Không thể lưu thay đổi.", "error");
        }
    }

    // ================= XÓA LINK =================

    async function deleteLink(id) {
        if (!linkData[id]) return;

        if (!confirm("Anh có chắc muốn xóa link này không?")) return;

        try {
            await remove(ref(db, `${getTeacherPath()}/${id}`));

            if (currentEditId === id) {
                clearForm();
            }

            showToast("Đã xóa link.");

            await loadList();

        } catch (error) {
            console.error("Lỗi xóa link:", error);
            showToast("Không thể xóa link.", "error");
        }
    }

    // ================= XEM LINK =================

    function previewLink(id) {
        const item = linkData[id];

        if (!item?.made || !validateLink(item.made)) {
            return showToast("Link không hợp lệ hoặc đã bị xóa.", "error");
        }

        window.open(item.made, "_blank", "noopener,noreferrer");
    }

    // ================= EVENT =================

    on(btnAdd, "click", addLink);
    on(btnSave, "click", saveLink);
    on(btnCancel, "click", clearForm);

    on(testList, "click", event => {
        const button = event.target.closest("[data-action]");
        if (!button) return;

        const { action, id } = button.dataset;

        if (action === "edit") editLink(id);
        if (action === "preview") previewLink(id);
        if (action === "delete") deleteLink(id);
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

        await loadLinkLop();

        if (destroyed) return cleanup;

        await loadList();

    } catch (error) {
        console.error("Lỗi khởi tạo link dạy online:", error);

        testList.innerHTML = `
            <tr>
                <td colspan="4" class="linkonline-empty">
                    Không thể tải dữ liệu. Vui lòng tải lại trang.
                </td>
            </tr>
        `;

        showToast("Lỗi tải dữ liệu link dạy online.", "error");
    }

    return cleanup;

    function cleanup() {
        destroyed = true;

        clearTimeout(toastTimer);

        listeners.forEach(removeListener => removeListener());
    }
}