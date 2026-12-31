
import { ref, push, get, set, update, remove, serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { db } from "../../../scripts/firebaseConfig.js";
import { uploadMedia, deleteMedia } from "../../../scripts/mediaService.js";

export function initThuVien(container) {
    const type = container.dataset.thuvienType;

    const config = {
        sach: {
            path: "thuvien/sach",
            title: "sách",
            name: "Tên sách",
            category: "Thể loại sách"
        },
        tailieu: {
            path: "thuvien/tailieu",
            title: "tài liệu",
            name: "Tên tài liệu",
            category: "Thể loại tài liệu"
        }
    };

    const settings = config[type];

    if (!settings) {
        console.error("Loại thư viện không hợp lệ:", type);
        return null;
    }

    const form = container.querySelector("#thuVienForm");
    const idInput = container.querySelector("#thuVienId");
    const imageInput = container.querySelector("#thuVienImage");
    const preview = container.querySelector("#thuVienPreview");
    const chooseImageButton = container.querySelector("#thuVienChooseImage");
    const removeImageButton = container.querySelector("#thuVienRemoveImage");
    const categorySelect = container.querySelector("#thuVienTheLoai");
    const nameInput = container.querySelector("#thuVienTen");
    const linkInput = container.querySelector("#thuVienLink");
    const submitButton = container.querySelector("#thuVienSubmit");
    const cancelButton = container.querySelector("#thuVienCancel");
    const tableBody = container.querySelector("#thuVienTableBody");
    const message = container.querySelector("#thuVienMessage");

    if (
        !form || !idInput || !imageInput || !preview ||
        !chooseImageButton || !removeImageButton ||
        !categorySelect || !nameInput || !linkInput ||
        !submitButton || !cancelButton || !tableBody || !message
    ) {
        console.error("Thiếu cấu trúc HTML Thư viện:", type);
        return null;
    }

    const libraryRef = ref(db, settings.path);
    const categoryRef = ref(db, "catalog/sachtailieu");

    let records = {};
    let categories = {};
    let editingId = null;
    let previewUrl = null;
    let selectedImage = null;
    let removeImageRequested = false;
    let isSaving = false;
    let disposed = false;

    const IMAGE_FOLDER = "Englishcommercedn/images";

    function showMessage(text, status = "error") {
        message.textContent = text;
        message.className = `catalog-message ${status}`;
    }

    function clearPreviewUrl() {
        if (previewUrl) {
            URL.revokeObjectURL(previewUrl);
            previewUrl = null;
        }
    }

    function showPreview(src) {
        clearPreviewUrl();

        if (src) {
            preview.src = src;
            preview.hidden = false;
        } else {
            preview.removeAttribute("src");
            preview.hidden = true;
        }
    }

    function clearForm() {
        form.reset();

        editingId = null;
        selectedImage = null;
        removeImageRequested = false;

        idInput.value = "";
        imageInput.value = "";

        showPreview(null);

        submitButton.textContent = "Thêm";
        cancelButton.hidden = true;
    }

    function createCell(value) {
        const cell = document.createElement("td");
        cell.textContent = value ?? "";
        return cell;
    }

    function renderCategories() {
        const currentValue = categorySelect.value;

        categorySelect.replaceChildren();

        const defaultOption = document.createElement("option");
        defaultOption.value = "";
        defaultOption.textContent = "Chọn thể loại";

        categorySelect.appendChild(defaultOption);

        Object.entries(categories).forEach(([id, item]) => {
            if (!item || !item.name) return;

            const option = document.createElement("option");
            option.value = id;
            option.textContent = item.name;

            categorySelect.appendChild(option);
        });

        if (
            currentValue &&
            categorySelect.querySelector(
                `option[value="${CSS.escape(currentValue)}"]`
            )
        ) {
            categorySelect.value = currentValue;
        }
    }

    // Xóa ảnh Google Drive nhưng không làm gián đoạn thao tác Firebase
    async function deleteDriveImage(publicId, resourceType) {
        if (!publicId || !resourceType) return true;

        try {
            await deleteMedia(publicId, resourceType);
            return true;
        } catch (error) {
            console.error("Lỗi xóa ảnh Google Drive:", error);
            return false;
        }
    }

    function renderTable() {
        tableBody.replaceChildren();

        const entries = Object.entries(records);

        if (entries.length === 0) {
            const row = document.createElement("tr");
            const cell = createCell("Chưa có dữ liệu.");

            cell.colSpan = 5;
            cell.className = "catalog-empty";

            row.appendChild(cell);
            tableBody.appendChild(row);
            return;
        }

        entries.forEach(([id, item], index) => {
            const row = document.createElement("tr");

            row.appendChild(createCell(index + 1));

            const imageCell = document.createElement("td");

            if (item.anhBia) {
                const image = document.createElement("img");

                image.src = item.anhBia;
                image.alt = item.ten || settings.title;
                image.className = "thuvien-table-image";

                imageCell.appendChild(image);
            } else {
                imageCell.textContent = "Chưa có ảnh";
            }

            row.appendChild(imageCell);
            row.appendChild(createCell(item.ten || ""));

            const linkCell = document.createElement("td");

            if (item.link) {
                const link = document.createElement("a");

                link.href = item.link;
                link.textContent = "Mở link";
                link.target = "_blank";
                link.rel = "noopener noreferrer";

                linkCell.appendChild(link);
            }

            row.appendChild(linkCell);

            const actionCell = document.createElement("td");
            actionCell.className = "catalog-actions";

            const editButton = document.createElement("button");

            editButton.type = "button";
            editButton.textContent = "Sửa";
            editButton.className = "catalog-edit-btn";

            editButton.addEventListener("click", () => {
                editingId = id;
                idInput.value = id;

                categorySelect.value = item.theLoai || "";
                nameInput.value = item.ten || "";
                linkInput.value = item.link || "";

                selectedImage = null;
                removeImageRequested = false;
                imageInput.value = "";

                showPreview(item.anhBia || "");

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
                if (isSaving) return;

                const confirmed = confirm(
                    `Anh có chắc muốn xóa "${item.ten || settings.title}" không?`
                );

                if (!confirmed) return;

                deleteButton.disabled = true;

                try {
                    // Xóa dữ liệu Firebase trước
                    await remove(ref(db, `${settings.path}/${id}`));

                    // Firebase đã xóa thành công, cập nhật bảng ngay
                    delete records[id];
                    renderTable();

                    if (editingId === id) {
                        clearForm();
                    }

                    // Sau khi xóa dữ liệu thành công mới xóa ảnh Google Drive
                    const deleted = await deleteDriveImage(
                        item.anhBiaPublicId,
                        item.anhBiaResourceType
                    );

                    if (deleted) {
                        showMessage(
                            `Đã xóa ${settings.title} thành công.`,
                            "success"
                        );
                    } else {
                        showMessage(
                            `Đã xóa dữ liệu ${settings.title}, nhưng chưa xóa được ảnh trên Google Drive.`,
                            "error"
                        );
                    }

                } catch (error) {
                    console.error("Lỗi xóa thư viện:", error);

                    showMessage(
                        "Không thể xóa dữ liệu. Vui lòng thử lại."
                    );

                } finally {
                    deleteButton.disabled = false;
                }
            });

            actionCell.append(editButton, deleteButton);
            row.appendChild(actionCell);

            tableBody.appendChild(row);
        });
    }

    function handleChooseImage() {
        imageInput.click();
    }

    function handleImageChange() {
        const file = imageInput.files?.[0];

        if (!file) return;

        if (!file.type.startsWith("image/")) {
            showMessage("Vui lòng chọn một file hình ảnh.");
            imageInput.value = "";
            return;
        }

        selectedImage = file;
        removeImageRequested = false;

        clearPreviewUrl();

        previewUrl = URL.createObjectURL(file);
        preview.src = previewUrl;
        preview.hidden = false;

        message.textContent = "";
    }

    function handleRemoveImage() {
        selectedImage = null;
        imageInput.value = "";

        removeImageRequested = true;

        showPreview(null);
        message.textContent = "";
    }

    function handleCancel() {
        if (isSaving) return;

        clearForm();
        message.textContent = "";
    }

    async function handleSubmit(event) {
        event.preventDefault();

        if (isSaving) return;

        const theLoai = categorySelect.value;
        const ten = nameInput.value.trim();
        const link = linkInput.value.trim();

        if (!theLoai || !categories[theLoai]) {
            showMessage("Vui lòng chọn thể loại.");
            categorySelect.focus();
            return;
        }

        if (!ten) {
            showMessage(`Vui lòng nhập ${settings.name.toLowerCase()}.`);
            nameInput.focus();
            return;
        }

        if (link) {
            try {
                const parsedUrl = new URL(link);

                if (!["http:", "https:"].includes(parsedUrl.protocol)) {
                    throw new Error("Invalid protocol");
                }

            } catch {
                showMessage("Link không hợp lệ. Vui lòng kiểm tra lại.");
                linkInput.focus();
                return;
            }
        }

        isSaving = true;
        submitButton.disabled = true;

        let uploadedImage = null;

        try {
            // 1. Lấy thông tin ảnh cũ
            const oldRecord = editingId
                ? (records[editingId] || {})
                : {};

            let anhBia = oldRecord.anhBia || "";
            let anhBiaPublicId = oldRecord.anhBiaPublicId || "";
            let anhBiaResourceType = oldRecord.anhBiaResourceType || "";
            let anhBiaAssetId = oldRecord.anhBiaAssetId || "";

            // 2. Nếu người dùng chọn ảnh mới thì upload Google Drive
            if (selectedImage) {
                showMessage("Đang tải ảnh lên Google Drive...", "success");

                uploadedImage = await uploadMedia(
                    selectedImage,
                    {
                        folder: IMAGE_FOLDER
                    }
                );

                if (!uploadedImage?.secureUrl || !uploadedImage?.publicId) {
                    throw new Error(
                        "Google Drive không trả về đầy đủ thông tin ảnh."
                    );
                }

                anhBia = uploadedImage.secureUrl;
                anhBiaPublicId = uploadedImage.publicId;
                anhBiaResourceType = uploadedImage.resourceType;
                anhBiaAssetId = uploadedImage.assetId || "";

            } else if (removeImageRequested) {
                // Người dùng chủ động bỏ ảnh
                anhBia = "";
                anhBiaPublicId = "";
                anhBiaResourceType = "";
                anhBiaAssetId = "";
            }

            // 3. Chuẩn bị dữ liệu Firebase
            const data = {
                anhBia,
                anhBiaPublicId,
                anhBiaResourceType,
                anhBiaAssetId,
                theLoai,
                ten,
                link,
                updatedAt: serverTimestamp()
            };

            let savedId;
            let localRecord;

            // 4. Lưu Firebase
            if (editingId) {
                savedId = editingId;

                await update(
                    ref(db, `${settings.path}/${savedId}`),
                    data
                );

                localRecord = {
                    ...oldRecord,
                    ...data,
                    updatedAt: Date.now()
                };

            } else {
                const newRef = push(libraryRef);
                savedId = newRef.key;

                await set(newRef, {
                    ...data,
                    createdAt: serverTimestamp()
                });

                localRecord = {
                    ...data,
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                };
            }

            // 5. Firebase đã lưu thành công: cập nhật bảng ngay
            records[savedId] = localRecord;
            renderTable();

            // 6. Bây giờ mới xóa ảnh cũ nếu có thay ảnh hoặc bỏ ảnh
            let oldImageDeleted = true;

            const hasChangedImage =
                Boolean(selectedImage) || removeImageRequested;

            if (
                editingId &&
                hasChangedImage &&
                oldRecord.anhBiaPublicId &&
                oldRecord.anhBiaPublicId !== anhBiaPublicId
            ) {
                oldImageDeleted = await deleteDriveImage(
                    oldRecord.anhBiaPublicId,
                    oldRecord.anhBiaResourceType || "image"
                );
            }

            // 7. Thông báo
            if (oldImageDeleted) {
                showMessage(
                    selectedImage
                        ? `Đã lưu ${settings.title} và upload ảnh thành công.`
                        : removeImageRequested
                            ? `Đã cập nhật ${settings.title} và bỏ ảnh thành công.`
                            : `Đã lưu ${settings.title} thành công.`,
                    "success"
                );
            } else {
                showMessage(
                    `Đã lưu ${settings.title}, nhưng chưa xóa được ảnh cũ trên Google Drive.`,
                    "error"
                );
            }

            clearForm();

        } catch (error) {
            console.error("Lỗi lưu thư viện:", error);

            // Nếu ảnh mới đã upload nhưng Firebase thất bại,
            // cố gắng xóa ảnh mới để tránh file rác
            if (uploadedImage?.publicId) {
                await deleteDriveImage(
                    uploadedImage.publicId,
                    uploadedImage.resourceType || "image"
                );
            }

            showMessage(
                error.message
                    ? `Không thể lưu dữ liệu: ${error.message}`
                    : "Không thể lưu dữ liệu. Vui lòng thử lại."
            );

        } finally {
            isSaving = false;
            submitButton.disabled = false;
        }
    }

    // Đọc danh mục sách và tài liệu một lần khi mở tab
    async function loadCategories() {
        try {
            const snapshot = await get(categoryRef);

            if (disposed) return;

            categories = snapshot.val() || {};
            renderCategories();

        } catch (error) {
            console.error("Lỗi đọc danh mục sách/tài liệu:", error);

            if (disposed) return;

            categorySelect.replaceChildren();

            const option = document.createElement("option");
            option.value = "";
            option.textContent = "Không tải được danh mục";

            categorySelect.appendChild(option);

            showMessage(
                "Không thể tải danh mục. Anh kiểm tra quyền Firebase nhé."
            );
        }
    }

    // Đọc danh sách thư viện một lần khi mở tab
    async function loadLibrary() {
        try {
            const snapshot = await get(libraryRef);

            if (disposed) return;

            records = snapshot.val() || {};
            renderTable();

        } catch (error) {
            console.error("Lỗi đọc thư viện:", error);

            if (!disposed) {
                showMessage(
                    "Không thể tải danh sách. Anh kiểm tra quyền Firebase nhé."
                );
            }
        }
    }

    chooseImageButton.addEventListener("click", handleChooseImage);
    imageInput.addEventListener("change", handleImageChange);
    removeImageButton.addEventListener("click", handleRemoveImage);
    cancelButton.addEventListener("click", handleCancel);
    form.addEventListener("submit", handleSubmit);

    // Hai lần đọc một lần, không duy trì listener
    loadCategories();
    loadLibrary();

    return () => {
        disposed = true;

        chooseImageButton.removeEventListener("click", handleChooseImage);
        imageInput.removeEventListener("change", handleImageChange);
        removeImageButton.removeEventListener("click", handleRemoveImage);
        cancelButton.removeEventListener("click", handleCancel);
        form.removeEventListener("submit", handleSubmit);

        clearPreviewUrl();
    };
}
