
import { ref, push, get, set, update, remove, serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { db } from "../../../scripts/firebaseConfig.js";
import { setAdminMessage } from "./admin-utils.js";

export function initDanhMuc(container) {
    const category = container.dataset.category;
    const title = container.dataset.title || "Danh mục";
    const hasDuration = container.dataset.hasDuration === "true";

    const form = container.querySelector("#catalogForm");
    const nameInput = container.querySelector("#catalogName");
    const durationInput = container.querySelector("#catalogDuration");
    const submitButton = container.querySelector("#catalogSubmit");
    const cancelButton = container.querySelector("#catalogCancel");
    const tableBody = container.querySelector("#catalogTableBody");
    const message = container.querySelector("#catalogMessage");

    if (!category || !form || !nameInput || !tableBody) {
        console.error("Thiếu cấu trúc HTML danh mục:", category);
        return null;
    }

    const catalogRef = ref(db, `catalog/${category}`);

    let editingId = null;
    let records = {};

    function showMessage(text, type = "error") {
        setAdminMessage(message, text, type);
    }

    function clearForm() {
        form.reset();
        editingId = null;
        submitButton.textContent = "Thêm";
        cancelButton.hidden = true;
    }

    function createCell(text) {
        const cell = document.createElement("td");
        cell.textContent = text;
        return cell;
    }

    function renderTable() {
        tableBody.replaceChildren();

        const entries = Object.entries(records);

        if (entries.length === 0) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = hasDuration ? 4 : 3;
            cell.textContent = "Chưa có dữ liệu.";
            cell.className = "catalog-empty";

            row.appendChild(cell);
            tableBody.appendChild(row);
            return;
        }

        entries.forEach(([id, item], index) => {
            const row = document.createElement("tr");

            row.appendChild(createCell(index + 1));
            row.appendChild(createCell(item.name || ""));

            if (hasDuration) {
                row.appendChild(
                    createCell(
                        item.duration != null
                            ? `${item.duration} phút`
                            : ""
                    )
                );
            }

            const actionCell = document.createElement("td");
            actionCell.className = "catalog-actions";

            const editButton = document.createElement("button");
            editButton.type = "button";
            editButton.textContent = "Sửa";
            editButton.className = "catalog-edit-btn";

            editButton.addEventListener("click", () => {
                editingId = id;
                nameInput.value = item.name || "";

                if (hasDuration) {
                    durationInput.value = item.duration ?? "";
                }

                submitButton.textContent = "Lưu";
                cancelButton.hidden = false;
                message.textContent = "";

                nameInput.focus();
            });

            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.textContent = "Xóa";
            deleteButton.className = "catalog-delete-btn";

            deleteButton.addEventListener("click", async () => {
                const confirmed = confirm(
                    `Anh có chắc muốn xóa "${item.name}" không?`
                );

                if (!confirmed) return;

                try {
                    await remove(ref(db, `catalog/${category}/${id}`));

                    // Cập nhật giao diện ngay sau khi Firebase xóa thành công
                    delete records[id];

                    if (editingId === id) {
                        clearForm();
                    }

                    renderTable();
                    showMessage("Đã xóa dữ liệu thành công.", "success");
                } catch (error) {
                    console.error(error);
                    showMessage("Không thể xóa dữ liệu. Vui lòng thử lại.");
                }
            });

            actionCell.append(editButton, deleteButton);
            row.appendChild(actionCell);

            tableBody.appendChild(row);
        });
    }

    // Chỉ đọc Firebase một lần khi mở module
    async function loadCatalog() {
        try {
            const snapshot = await get(catalogRef);
            records = snapshot.val() || {};
            renderTable();
        } catch (error) {
            console.error("Lỗi đọc danh mục:", error);
            showMessage(
                "Không thể tải danh sách. Anh kiểm tra quyền Firebase nhé."
            );
        }
    }

    // Bắt đầu tải dữ liệu
    loadCatalog();

    // Thêm mới hoặc lưu chỉnh sửa
    form.addEventListener("submit", async (event) => {
        event.preventDefault();

        const name = nameInput.value.trim();

        if (!name) {
            showMessage("Vui lòng nhập tên.");
            nameInput.focus();
            return;
        }

        let duration = null;

        if (hasDuration) {
            duration = Number(durationInput.value);

            if (
                !Number.isInteger(duration) ||
                duration <= 0
            ) {
                showMessage(
                    "Thời gian làm bài phải là số nguyên dương tính bằng phút."
                );
                durationInput.focus();
                return;
            }
        }

        try {
            submitButton.disabled = true;

            if (editingId) {
                const data = {
                    name,
                    updatedAt: serverTimestamp()
                };

                if (hasDuration) {
                    data.duration = duration;
                }

                await update(
                    ref(db, `catalog/${category}/${editingId}`),
                    data
                );

                // Cập nhật dữ liệu cục bộ sau khi Firebase ghi thành công
                records[editingId] = {
                    ...records[editingId],
                    ...data,
                    name,
                    ...(hasDuration ? { duration } : {})
                };

                renderTable();

                showMessage(
                    `Đã cập nhật ${title.toLowerCase()} thành công.`,
                    "success"
                );

            } else {
                const newRef = push(catalogRef);

                const data = {
                    name,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp()
                };

                if (hasDuration) {
                    data.duration = duration;
                }

                await set(newRef, data);

                // Bổ sung bản ghi mới vào danh sách cục bộ
                records[newRef.key] = {
                    ...data,
                    name,
                    ...(hasDuration ? { duration } : {})
                };

                renderTable();

                showMessage(
                    `Đã thêm ${title.toLowerCase()} thành công.`,
                    "success"
                );
            }

            clearForm();

        } catch (error) {
            console.error("Lỗi lưu danh mục:", error);
            showMessage("Không thể lưu dữ liệu. Vui lòng thử lại.");
        } finally {
            submitButton.disabled = false;
        }
    });

    cancelButton.addEventListener("click", () => {
        clearForm();
        message.textContent = "";
    });

    // Không còn listener Firebase cần unsubscribe
    return () => {
        // Giữ nguyên điểm gọi cleanup của hệ thống tab hiện tại
    };
}
