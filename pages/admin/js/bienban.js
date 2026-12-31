
import {ref,push,get,set,update,remove,serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { db } from "../../../scripts/firebaseConfig.js";
import { isValidLink } from "./admin-utils.js";
import { setAdminMessage } from "./admin-utils.js";

export function initBienBan(container) {
    const form = container.querySelector("#bienBanForm");
    const idInput = container.querySelector("#bienBanId");
    const ngayInput = container.querySelector("#bienBanNgay");
    const chuDeInput = container.querySelector("#bienBanChuDe");
    const linkInput = container.querySelector("#bienBanLink");
    const transcriptInput = container.querySelector("#bienBanTranscript");
    const ketQuaEditor = container.querySelector("#bienBanKetQua");
    const noiDungEditor = container.querySelector("#bienBanNoiDung");

    const aiButton = container.querySelector("#bienBanAI");
    const transferButton = container.querySelector("#bienBanChuyen");
    const previewButton = container.querySelector("#bienBanXemTruoc");
    const exportButton = container.querySelector("#bienBanXuatWord");
    const submitButton = container.querySelector("#bienBanSubmit");
    const cancelButton = container.querySelector("#bienBanCancel");

    const previewSection = container.querySelector("#bienBanPreviewSection");
    const previewContent = container.querySelector("#bienBanPreview");
    const message = container.querySelector("#bienBanMessage");
    const tableBody = container.querySelector("#bienBanTableBody");

    if (
        !form || !idInput || !ngayInput || !chuDeInput ||
        !linkInput || !transcriptInput || !ketQuaEditor ||
        !noiDungEditor || !aiButton || !transferButton ||
        !previewButton || !exportButton || !submitButton ||
        !cancelButton || !previewSection || !previewContent ||
        !message || !tableBody
    ) {
        console.error("Thiếu thành phần HTML trong tab Biên bản.");
        return null;
    }

    const bienBanRef = ref(db, "toadam/bienban");

    let records = {};
    let editingId = null;
    let isSaving = false;
    let disposed = false;

    function sanitizeHTML(html) {
        const doc = new DOMParser().parseFromString(
            String(html || ""),
            "text/html"
        );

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
            "color", "background-color",
            "font-weight", "font-style",
            "font-size", "font-family",
            "text-decoration", "text-align",
            "vertical-align", "border",
            "border-collapse", "width", "height"
        ]);

        function cleanNode(parent) {
            [...parent.childNodes].forEach(node => {
                if (node.nodeType === Node.COMMENT_NODE) {
                    node.remove();
                    return;
                }

                if (node.nodeType !== Node.ELEMENT_NODE) return;

                if (!allowedTags.has(node.tagName)) {
                    if ([
                        "SCRIPT", "STYLE", "IFRAME",
                        "OBJECT", "EMBED", "FORM",
                        "SVG", "MATH"
                    ].includes(node.tagName)) {
                        node.remove();
                    } else {
                        node.replaceWith(...node.childNodes);
                    }
                    return;
                }

                [...node.attributes].forEach(attr => {
                    const name = attr.name.toLowerCase();
                    const value = attr.value.trim();

                    if (name === "style") {
                        const safeStyles = [];

                        value.split(";").forEach(rule => {
                            const separator = rule.indexOf(":");
                            if (separator < 0) return;

                            const property = rule.slice(0, separator)
                                .trim().toLowerCase();
                            const styleValue = rule.slice(separator + 1).trim();

                            if (
                                allowedStyles.has(property) &&
                                !/url\s*\(|expression\s*\(|javascript:|@import/i.test(styleValue)
                            ) {
                                safeStyles.push(`${property}: ${styleValue}`);
                            }
                        });

                        if (safeStyles.length) {
                            node.setAttribute("style", safeStyles.join("; "));
                        } else {
                            node.removeAttribute("style");
                        }
                        return;
                    }

                    if ([
                        "colspan", "rowspan", "align",
                        "width", "height", "alt"
                    ].includes(name)) return;

                    if (node.tagName === "A" && name === "href") {
                        try {
                            const url = new URL(value, window.location.origin);
                            if (["http:", "https:", "mailto:"].includes(url.protocol)) {
                                node.setAttribute("href", url.href);
                            } else {
                                node.removeAttribute("href");
                            }
                        } catch {
                            node.removeAttribute("href");
                        }
                        return;
                    }

                    if (node.tagName === "IMG" && name === "src") {
                        try {
                            const url = new URL(value, window.location.origin);
                            if (["http:", "https:"].includes(url.protocol)) {
                                node.setAttribute("src", url.href);
                            } else {
                                node.removeAttribute("src");
                            }
                        } catch {
                            node.removeAttribute("src");
                        }
                        return;
                    }

                    node.removeAttribute(attr.name);
                });

                if (node.tagName === "A") {
                    node.setAttribute("target", "_blank");
                    node.setAttribute("rel", "noopener noreferrer");
                }

                cleanNode(node);
            });
        }

        cleanNode(doc.body);
        return doc.body.innerHTML;
    }

    function showMessage(text, type = "error") {
        setAdminMessage(message, text, type);
    }

    function formatDate(value) {
        if (!value) return "";

        const parts = value.split("-");
        return parts.length === 3
            ? `${parts[2]}/${parts[1]}/${parts[0]}`
            : value;
    }

    function getPlainText(html) {
        const doc = new DOMParser().parseFromString(
            sanitizeHTML(html),
            "text/html"
        );
        return (doc.body.textContent || "").trim();
    }

    function createCell(value) {
        const cell = document.createElement("td");
        cell.textContent = value || "";
        return cell;
    }

    function createSafeLink(url) {
        if (!isValidLink(url) || !url) return null;

        const link = document.createElement("a");
        link.href = url;
        link.textContent = "Mở link";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        return link;
    }

    function clearForm() {
        form.reset();

        idInput.value = "";
        ketQuaEditor.innerHTML = "";
        noiDungEditor.innerHTML = "";

        editingId = null;
        submitButton.textContent = "💾 Thêm";
        cancelButton.hidden = true;

        previewSection.hidden = true;
        previewContent.replaceChildren();
    }

    function getDocumentHTML() {
        const content = sanitizeHTML(noiDungEditor.innerHTML);

        return `
            <div style="font-family:Arial,sans-serif;font-size:13pt;line-height:1.6;color:#000;">
                <h2 style="text-align:center;">
                    BIÊN BẢN HỘI THẢO – TỌA ĐÀM SHHT
                </h2>
                <p><strong>Ngày:</strong> ${formatDate(ngayInput.value)}</p>
                <p><strong>Chủ đề:</strong> ${chuDeInput.value
                    .replace(/&/g, "&amp;")
                    .replace(/</g, "&lt;")
                    .replace(/>/g, "&gt;")}</p>
                <hr>
                ${content}
            </div>
        `;
    }

    function renderTable() {
        tableBody.replaceChildren();

        const entries = Object.entries(records).sort((a, b) => {
            return (b[1].ngay || "").localeCompare(a[1].ngay || "");
        });

        if (!entries.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = 6;
            cell.className = "catalog-empty";
            cell.textContent = "Chưa có biên bản nào.";

            row.appendChild(cell);
            tableBody.appendChild(row);
            return;
        }

        entries.forEach(([id, item], index) => {
            const row = document.createElement("tr");

            row.appendChild(createCell(index + 1));
            row.appendChild(createCell(formatDate(item.ngay)));
            row.appendChild(createCell(item.chuDe));

            const linkCell = document.createElement("td");
            const link = createSafeLink(item.link);

            if (link) {
                linkCell.appendChild(link);
            } else {
                linkCell.textContent = "Không có link";
            }
            row.appendChild(linkCell);

            const contentCell = document.createElement("td");
            const contentPreview = document.createElement("div");

            contentPreview.className = "bienban-row-content";
            contentPreview.textContent =
                getPlainText(item.noiDung).slice(0, 250) || "Chưa có nội dung";

            contentCell.appendChild(contentPreview);
            row.appendChild(contentCell);

            const actionCell = document.createElement("td");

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

        ngayInput.value = item.ngay || "";
        chuDeInput.value = item.chuDe || "";
        linkInput.value = item.link || "";
        transcriptInput.value = item.transcript || "";

        ketQuaEditor.innerHTML = sanitizeHTML(item.ketQua || "");
        noiDungEditor.innerHTML = sanitizeHTML(item.noiDung || "");

        submitButton.textContent = "💾 Lưu";
        cancelButton.hidden = false;

        previewSection.hidden = true;
        showMessage("Đang chỉnh sửa biên bản.", "success");

        form.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }

    async function deleteRecord(id) {
        const item = records[id];
        if (!item || isSaving) return;

        if (!confirm(`Anh có chắc muốn xóa biên bản "${item.chuDe || ""}" không?`)) {
            return;
        }

        isSaving = true;

        try {
            await remove(ref(db, `toadam/bienban/${id}`));

            // Cập nhật danh sách cục bộ sau khi Firebase xóa thành công
            delete records[id];

            if (editingId === id) clearForm();

            renderTable();
            showMessage("Đã xóa biên bản.", "success");

        } catch (error) {
            console.error("Lỗi xóa biên bản:", error);
            showMessage("Không thể xóa biên bản. Anh kiểm tra quyền Firebase nhé.");
        } finally {
            isSaving = false;
        }
    }

    async function handleSubmit(event) {
        event.preventDefault();

        if (isSaving) return;

        const ngay = ngayInput.value;
        const chuDe = chuDeInput.value.trim();
        const link = linkInput.value.trim();

        if (!ngay || !chuDe) {
            showMessage("Anh vui lòng nhập ngày và chủ đề.");
            return;
        }

        if (!isValidLink(link)) {
            showMessage("Link video hoặc Drive không hợp lệ.");
            return;
        }

        const ketQua = sanitizeHTML(ketQuaEditor.innerHTML);
        const noiDung = sanitizeHTML(noiDungEditor.innerHTML);

        if (!getPlainText(noiDung)) {
            showMessage("Anh vui lòng nhập hoặc chuyển nội dung vào Biên bản.");
            return;
        }

        const data = {
            ngay,
            chuDe,
            link,
            transcript: transcriptInput.value.trim(),
            ketQua,
            noiDung,
            updatedAt: serverTimestamp()
        };

        isSaving = true;
        submitButton.disabled = true;

        try {
            if (editingId) {
                const id = editingId;

                await update(
                    ref(db, `toadam/bienban/${id}`),
                    data
                );

                // Cập nhật danh sách cục bộ sau khi Firebase ghi thành công
                records[id] = {
                    ...records[id],
                    ...data
                };

                renderTable();
                showMessage("Đã cập nhật biên bản.", "success");

            } else {
                const newRef = push(bienBanRef);

                const newRecord = {
                    ...data,
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                };

                await set(newRef, {
                    ...data,
                    createdAt: serverTimestamp()
                });

                records[newRef.key] = newRecord;

                renderTable();
                showMessage("Đã thêm biên bản mới.", "success");
            }

            clearForm();

        } catch (error) {
            console.error("Lỗi lưu biên bản:", error);
            showMessage("Không thể lưu biên bản. Anh kiểm tra quyền Firebase nhé.");
        } finally {
            isSaving = false;
            submitButton.disabled = false;
        }
    }

    function handleTransfer() {
        const content = sanitizeHTML(ketQuaEditor.innerHTML);

        if (!getPlainText(content)) {
            showMessage("Chưa có nội dung để chuyển vào Biên bản.");
            return;
        }

        noiDungEditor.innerHTML = content;
        showMessage("Đã chuyển nội dung vào Biên bản. Anh có thể chỉnh sửa trước khi lưu.", "success");

        noiDungEditor.scrollIntoView({
            behavior: "smooth",
            block: "center"
        });
    }

    function handlePreview() {
        if (!getPlainText(noiDungEditor.innerHTML)) {
            showMessage("Chưa có nội dung biên bản để xem trước.");
            return;
        }

        previewContent.innerHTML = getDocumentHTML();
        previewSection.hidden = false;

        previewSection.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }

    function handleExportWord() {
        if (!getPlainText(noiDungEditor.innerHTML)) {
            showMessage("Chưa có nội dung để xuất Word.");
            return;
        }

        const html = `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <title>Biên bản hội thảo</title>
            </head>
            <body>
                ${getDocumentHTML()}
            </body>
            </html>
        `;

        const blob = new Blob(
            ["\ufeff", html],
            { type: "application/msword;charset=utf-8" }
        );

        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");

        const safeName = (chuDeInput.value || "Bien-ban")
            .replace(/[\\/:*?"<>|]/g, "-")
            .trim();

        anchor.href = url;
        anchor.download = `Bien-ban-${safeName}.doc`;

        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();

        URL.revokeObjectURL(url);

        showMessage("Đã tạo file Word.", "success");
    }

    function handleAI() {
        showMessage(
            "Chức năng AI sẽ được tích hợp ở giai đoạn tiếp theo. Hiện tại anh có thể dán nội dung từ Word vào ô Kết quả AI.",
            "success"
        );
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
    transferButton.addEventListener("click", handleTransfer);
    previewButton.addEventListener("click", handlePreview);
    exportButton.addEventListener("click", handleExportWord);
    aiButton.addEventListener("click", handleAI);
    cancelButton.addEventListener("click", handleCancel);
    tableBody.addEventListener("click", handleTableClick);

    // Chỉ đọc danh sách biên bản một lần khi mở tab
    async function loadRecords() {
        try {
            const snapshot = await get(bienBanRef);

            if (disposed) return;

            records = snapshot.val() || {};
            renderTable();

        } catch (error) {
            console.error("Lỗi đọc danh sách biên bản:", error);
            showMessage("Không thể tải danh sách biên bản. Anh kiểm tra quyền Firebase nhé.");
        }
    }

    loadRecords();

    return () => {
        disposed = true;

        form.removeEventListener("submit", handleSubmit);
        transferButton.removeEventListener("click", handleTransfer);
        previewButton.removeEventListener("click", handlePreview);
        exportButton.removeEventListener("click", handleExportWord);
        aiButton.removeEventListener("click", handleAI);
        cancelButton.removeEventListener("click", handleCancel);
        tableBody.removeEventListener("click", handleTableClick);
    };
}
