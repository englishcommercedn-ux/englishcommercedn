
import { ref,push, get, set, update, remove,serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { db } from "../../../scripts/firebaseConfig.js";
import { isValidLink, setAdminMessage } from "./admin-utils.js";

export function initToaDam(container) {
    const form = container.querySelector("#toaDamForm");
    const idInput = container.querySelector("#toaDamId");
    const chuDeInput = container.querySelector("#toaDamChuDe");
    const ngayInput = container.querySelector("#toaDamNgay");
    const thanhPhanEditor = container.querySelector("#toaDamThanhPhan");
    const noiDungEditor = container.querySelector("#toaDamNoiDung");
    const meetInput = container.querySelector("#toaDamMeet");
    const zoomInput = container.querySelector("#toaDamZoom");
    const submitButton = container.querySelector("#toaDamSubmit");
    const cancelButton = container.querySelector("#toaDamCancel");
    const message = container.querySelector("#toaDamMessage");
    const tableBody = container.querySelector("#toaDamTableBody");

    if (
        !form || !idInput || !chuDeInput || !ngayInput ||
        !thanhPhanEditor || !noiDungEditor ||
        !meetInput || !zoomInput || !submitButton ||
        !cancelButton || !message || !tableBody
    ) {
        console.error("Thiếu thành phần HTML trong tab Lịch tọa đàm.");
        return null;
    }

    const toaDamRef = ref(db, "toadam/lichtoadam");

    let records = {};
    let editingId = null;
    let isSaving = false;
    let disposed = false;

    function sanitizeHTML(html) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(String(html || ""), "text/html");

        const allowedTags = new Set([
            "P", "DIV", "SPAN",
            "STRONG", "B", "EM", "I", "U", "S",
            "UL", "OL", "LI",
            "TABLE", "THEAD", "TBODY", "TFOOT",
            "TR", "TD", "TH",
            "BR", "HR",
            "H1", "H2", "H3", "H4", "H5", "H6",
            "BLOCKQUOTE", "A", "IMG"
        ]);

        const allowedStyles = new Set([
            "color",
            "background-color",
            "font-weight",
            "font-style",
            "font-size",
            "font-family",
            "text-decoration",
            "text-align",
            "vertical-align",
            "border",
            "border-collapse",
            "width",
            "height"
        ]);

        function cleanNode(node) {
            [...node.childNodes].forEach(child => {
                if (child.nodeType === Node.COMMENT_NODE) {
                    child.remove();
                    return;
                }

                if (child.nodeType !== Node.ELEMENT_NODE) return;

                if (!allowedTags.has(child.tagName)) {
                    if ([
                        "SCRIPT", "STYLE", "IFRAME",
                        "OBJECT", "EMBED", "FORM",
                        "SVG", "MATH"
                    ].includes(child.tagName)) {
                        child.remove();
                    } else {
                        child.replaceWith(...child.childNodes);
                    }
                    return;
                }

                [...child.attributes].forEach(attr => {
                    const name = attr.name.toLowerCase();
                    const value = attr.value.trim();

                    if (name === "style") {
                        const safeStyles = [];

                        value.split(";").forEach(rule => {
                            const separator = rule.indexOf(":");
                            if (separator < 0) return;

                            const property = rule
                                .slice(0, separator)
                                .trim()
                                .toLowerCase();

                            const styleValue = rule
                                .slice(separator + 1)
                                .trim();

                            if (
                                allowedStyles.has(property) &&
                                !/url\s*\(|expression\s*\(|javascript:|@import/i.test(styleValue)
                            ) {
                                safeStyles.push(`${property}: ${styleValue}`);
                            }
                        });

                        if (safeStyles.length) {
                            child.setAttribute("style", safeStyles.join("; "));
                        } else {
                            child.removeAttribute("style");
                        }

                        return;
                    }

                    const allowedAttributes = [
                        "colspan", "rowspan", "align",
                        "width", "height", "alt"
                    ];

                    if (allowedAttributes.includes(name)) return;

                    if (child.tagName === "A" && name === "href") {
                        try {
                            const url = new URL(value, window.location.origin);

                            if (!["http:", "https:", "mailto:"].includes(url.protocol)) {
                                child.removeAttribute(attr.name);
                            } else {
                                child.setAttribute("href", url.href);
                            }
                        } catch {
                            child.removeAttribute(attr.name);
                        }
                        return;
                    }

                    if (child.tagName === "IMG" && name === "src") {
                        try {
                            const url = new URL(value, window.location.origin);

                            if (!["http:", "https:"].includes(url.protocol)) {
                                child.removeAttribute(attr.name);
                            } else {
                                child.setAttribute("src", url.href);
                            }
                        } catch {
                            child.removeAttribute(attr.name);
                        }
                        return;
                    }

                    child.removeAttribute(attr.name);
                });

                if (child.tagName === "A") {
                    child.setAttribute("target", "_blank");
                    child.setAttribute("rel", "noopener noreferrer");
                }

                cleanNode(child);
            });
        }

        cleanNode(doc.body);
        return doc.body.innerHTML;
    }

    function showMessage(text, type = "error") {
        setAdminMessage(message, text, type);
    }

    function clearForm() {
        form.reset();

        idInput.value = "";
        thanhPhanEditor.innerHTML = "";
        noiDungEditor.innerHTML = "";

        editingId = null;
        submitButton.textContent = "Thêm";
        cancelButton.hidden = true;
    }

    function formatDate(dateString) {
        if (!dateString) return "";

        const parts = dateString.split("-");
        if (parts.length !== 3) return dateString;

        return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }

    function createCell(value) {
        const td = document.createElement("td");
        td.textContent = value || "";
        return td;
    }

    function createLink(label, url) {
        if (!url) return null;

        try {
            const parsed = new URL(url);

            if (!["http:", "https:"].includes(parsed.protocol)) {
                return null;
            }

            const link = document.createElement("a");
            link.href = parsed.href;
            link.textContent = label;
            link.target = "_blank";
            link.rel = "noopener noreferrer";

            return link;
        } catch {
            return null;
        }
    }

    function createRichCell(html) {
        const td = document.createElement("td");
        const content = document.createElement("div");

        content.className = "toadam-table-content";
        content.innerHTML = sanitizeHTML(html);

        td.appendChild(content);
        return td;
    }

    function renderTable() {
        tableBody.replaceChildren();

        const entries = Object.entries(records)
            .sort((a, b) => {
                const dateA = a[1].ngay || "";
                const dateB = b[1].ngay || "";

                return dateB.localeCompare(dateA);
            });

        if (entries.length === 0) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = 7;
            cell.className = "catalog-empty";
            cell.textContent = "Chưa có lịch tọa đàm.";

            row.appendChild(cell);
            tableBody.appendChild(row);
            return;
        }

        entries.forEach(([id, item], index) => {
            const row = document.createElement("tr");

            row.appendChild(createCell(index + 1));
            row.appendChild(createCell(formatDate(item.ngay)));
            row.appendChild(createCell(item.chuDe));

            row.appendChild(createRichCell(item.thanhPhan));
            row.appendChild(createRichCell(item.noiDung));

            const linkCell = document.createElement("td");

            const meetLink = createLink("Google Meet", item.linkMeet);
            const zoomLink = createLink("Zoom", item.linkZoom);

            if (meetLink) linkCell.appendChild(meetLink);

            if (meetLink && zoomLink) {
                linkCell.appendChild(document.createElement("br"));
            }

            if (zoomLink) linkCell.appendChild(zoomLink);

            if (!meetLink && !zoomLink) {
                linkCell.textContent = "Chưa có link";
            }

            row.appendChild(linkCell);

            const actionCell = document.createElement("td");
            actionCell.className = "catalog-actions";

            const editButton = document.createElement("button");
            editButton.type = "button";
            editButton.textContent = "Sửa";
            editButton.className = "catalog-edit-btn";
            editButton.dataset.action = "edit";
            editButton.dataset.id = id;

            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.textContent = "Xóa";
            deleteButton.className = "catalog-delete-btn";
            deleteButton.dataset.action = "delete";
            deleteButton.dataset.id = id;

            actionCell.append(editButton, deleteButton);
            row.appendChild(actionCell);

            tableBody.appendChild(row);
        });
    }

    function editRecord(id) {
        const item = records[id];
        if (!item) return;

        editingId = id;
        idInput.value = id;

        chuDeInput.value = item.chuDe || "";
        ngayInput.value = item.ngay || "";

        thanhPhanEditor.innerHTML = sanitizeHTML(item.thanhPhan || "");
        noiDungEditor.innerHTML = sanitizeHTML(item.noiDung || "");

        meetInput.value = item.linkMeet || "";
        zoomInput.value = item.linkZoom || "";

        submitButton.textContent = "Lưu";
        cancelButton.hidden = false;

        showMessage("Đang chỉnh sửa lịch tọa đàm.", "success");

        form.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }

    async function deleteRecord(id) {
        const item = records[id];
        if (!item || isSaving) return;

        const confirmed = confirm(
            `Anh có chắc muốn xóa lịch tọa đàm "${item.chuDe || ""}" không?`
        );

        if (!confirmed) return;

        isSaving = true;

        try {
            await remove(ref(db, `toadam/lichtoadam/${id}`));

            // Cập nhật giao diện sau khi Firebase xóa thành công
            delete records[id];

            if (editingId === id) {
                clearForm();
            }

            renderTable();
            showMessage("Đã xóa lịch tọa đàm.", "success");

        } catch (error) {
            console.error("Lỗi xóa lịch tọa đàm:", error);
            showMessage("Không thể xóa dữ liệu. Anh kiểm tra quyền Firebase nhé.");
        } finally {
            isSaving = false;
        }
    }

    async function handleSubmit(event) {
        event.preventDefault();

        if (isSaving) return;

        const chuDe = chuDeInput.value.trim();
        const ngay = ngayInput.value;

        if (!chuDe || !ngay) {
            showMessage("Anh vui lòng nhập chủ đề và thời gian.");
            return;
        }

        const linkMeet = meetInput.value.trim();
        const linkZoom = zoomInput.value.trim();

        if (!isValidLink(linkMeet) || !isValidLink(linkZoom)) {
            showMessage("Link Google Meet hoặc Zoom không hợp lệ.");
            return;
        }

        const data = {
            chuDe,
            ngay,
            thanhPhan: sanitizeHTML(thanhPhanEditor.innerHTML),
            noiDung: sanitizeHTML(noiDungEditor.innerHTML),
            linkMeet,
            linkZoom,
            updatedAt: Date.now()
        };

        isSaving = true;
        submitButton.disabled = true;

        try {
            if (editingId) {
                const id = editingId;

                await update(
                    ref(db, `toadam/lichtoadam/${id}`),
                    {
                        ...data,
                        updatedAt: serverTimestamp()
                    }
                );

                // Giữ timestamp dạng số trong bộ nhớ để sắp xếp/render ổn định
                records[id] = {
                    ...records[id],
                    ...data
                };

                renderTable();
                showMessage("Đã cập nhật lịch tọa đàm.", "success");

            } else {
                const newRef = push(toaDamRef);

                const newRecord = {
                    ...data,
                    createdAt: Date.now()
                };

                await set(newRef, {
                    ...newRecord,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp()
                });

                records[newRef.key] = newRecord;

                renderTable();
                showMessage("Đã thêm lịch tọa đàm mới.", "success");
            }

            clearForm();

        } catch (error) {
            console.error("Lỗi lưu lịch tọa đàm:", error);
            showMessage("Không thể lưu dữ liệu. Anh kiểm tra quyền Firebase nhé.");
        } finally {
            isSaving = false;
            submitButton.disabled = false;
        }
    }

    function handleTableClick(event) {
        const button = event.target.closest("button[data-action]");
        if (!button || !tableBody.contains(button)) return;

        const { action, id } = button.dataset;

        if (action === "edit") {
            editRecord(id);
        } else if (action === "delete") {
            deleteRecord(id);
        }
    }

    function handleCancel() {
        clearForm();
        message.textContent = "";
    }

    form.addEventListener("submit", handleSubmit);
    cancelButton.addEventListener("click", handleCancel);
    tableBody.addEventListener("click", handleTableClick);

    async function loadRecords() {
        try {
            const snapshot = await get(toaDamRef);

            if (disposed) return;

            records = snapshot.val() || {};
            renderTable();

        } catch (error) {
            console.error("Lỗi đọc lịch tọa đàm:", error);
            showMessage("Không thể tải danh sách. Anh kiểm tra quyền Firebase nhé.");
        }
    }

    loadRecords();

    return () => {
        disposed = true;

        form.removeEventListener("submit", handleSubmit);
        cancelButton.removeEventListener("click", handleCancel);
        tableBody.removeEventListener("click", handleTableClick);
    };
}
