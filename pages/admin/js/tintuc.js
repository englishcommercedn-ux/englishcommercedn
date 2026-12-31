
import {ref,push,get,set,update,remove,serverTimestamp} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { db } from "../../../scripts/firebaseConfig.js";
import {uploadMedia,deleteMedia,isDriveMediaReference} from "../../../scripts/mediaService.js";

function escapeHtml(value = "") {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function showMessage(element, message, isError = false) {
    if (!element) return;

    element.textContent = message;
    element.style.color = isError ? "red" : "green";
}

function safeUrl(value = "") {
    const raw = String(value || "").trim();
    if (isDriveMediaReference(raw)) return raw;
    try {
        const url = new URL(value);
        return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch {
        return "";
    }
}

// ===============================
// THỜI SỰ TRONG NƯỚC
// ===============================

export function initThoiSu(container) {
    const form = container.querySelector("#thoiSuForm");
    const idInput = container.querySelector("#thoiSuId");
    const tieuDeInput = container.querySelector("#thoiSuTieuDe");
    const linkInput = container.querySelector("#thoiSuLink");
    const submitBtn = container.querySelector("#thoiSuSubmit");
    const cancelBtn = container.querySelector("#thoiSuCancel");
    const list = container.querySelector("#thoiSuList");
    const message = container.querySelector("#thoiSuMessage");

    if (!form || !list) return null;

    const newsRef = ref(db, "tintuc/thoisu");

    let newsData = {};

    function resetForm() {
        form.reset();
        idInput.value = "";
        submitBtn.textContent = "Thêm";
        cancelBtn.hidden = true;
        showMessage(message, "");
    }

    function renderList() {
        const entries = Object.entries(newsData);

        if (!entries.length) {
            list.innerHTML = `
                <tr><td colspan="4">Chưa có dữ liệu</td></tr>
            `;
            return;
        }

        list.innerHTML = entries.map(([id, item], index) => {
            const url = safeUrl(item.link);

            return `
                <tr>
                    <td>${index + 1}</td>
                    <td>${escapeHtml(item.tieuDe)}</td>
                    <td>
                        ${url
                            ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">Xem link</a>`
                            : ""}
                    </td>
                    <td>
                        <button type="button" data-edit="${escapeHtml(id)}">Sửa</button>
                        <button type="button" data-delete="${escapeHtml(id)}">Xóa</button>
                    </td>
                </tr>
            `;
        }).join("");
    }

        // Chỉ đọc dữ liệu thời sự một lần khi mở tab
    async function loadNews() {
        try {
            const snapshot = await get(newsRef);
            newsData = snapshot.val() || {};
            renderList();
        } catch (error) {
            console.error("Lỗi tải thời sự:", error);
            showMessage(message, "Không tải được dữ liệu thời sự.", true);
        }
    }

    loadNews();

    form.addEventListener("submit", async event => {
        event.preventDefault();

        const tieuDe = tieuDeInput.value.trim();
        const link = safeUrl(linkInput.value.trim());
        const id = idInput.value;

        if (!tieuDe || !link) {
            showMessage(message, "Vui lòng nhập tiêu đề và link hợp lệ.", true);
            return;
        }

        submitBtn.disabled = true;

        try {
                        if (id) {
                await update(ref(db, `tintuc/thoisu/${id}`), {
                    tieuDe,
                    link,
                    updatedAt: serverTimestamp()
                });

                newsData[id] = {
                    ...newsData[id],
                    tieuDe,
                    link,
                    updatedAt: Date.now()
                };

                showMessage(message, "Đã cập nhật thời sự.");
            } else {
                const newRef = push(newsRef);

                await set(newRef, {
                    tieuDe,
                    link,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp()
                });

                newsData[newRef.key] = {
                    tieuDe,
                    link,
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                };

                showMessage(message, "Đã thêm thời sự.");
            }

            renderList();

            resetForm();
        } catch (error) {
            console.error("Lỗi lưu thời sự:", error);
            showMessage(message, "Không thể lưu dữ liệu.", true);
        } finally {
            submitBtn.disabled = false;
        }
    });

    cancelBtn.addEventListener("click", resetForm);

    list.addEventListener("click", async event => {
        const editBtn = event.target.closest("[data-edit]");
        const deleteBtn = event.target.closest("[data-delete]");

        if (editBtn) {
            const item = newsData[editBtn.dataset.edit];
            if (!item) return;

            idInput.value = editBtn.dataset.edit;
            tieuDeInput.value = item.tieuDe || "";
            linkInput.value = item.link || "";

            submitBtn.textContent = "Lưu";
            cancelBtn.hidden = false;
            showMessage(message, "");

            form.scrollIntoView({ behavior: "smooth", block: "start" });
        }

        if (deleteBtn) {
            const id = deleteBtn.dataset.delete;

            if (!confirm("Anh có chắc muốn xóa tin thời sự này?")) return;

            try {
                await remove(ref(db, `tintuc/thoisu/${id}`));
                delete newsData[id];
                renderList();
                showMessage(message, "Đã xóa thời sự.");
           } catch (error) {
                console.error("Lỗi xóa thời sự:", error);
                showMessage(message, "Không thể xóa dữ liệu.", true);
            }
        }
    });

    return () => {};
}

// ===============================
// CLIP - ẢNH SỰ KIỆN
// ===============================

export function initSuKien(container) {
    const form = container.querySelector("#suKienForm");
    const idInput = container.querySelector("#suKienId");
    const tieuDeInput = container.querySelector("#suKienTieuDe");
    const linkInput = container.querySelector("#suKienLink");
    const imageInput = container.querySelector("#suKienAnh");
    const preview = container.querySelector("#suKienPreview");
    const submitBtn = container.querySelector("#suKienSubmit");
    const cancelBtn = container.querySelector("#suKienCancel");
    const list = container.querySelector("#suKienList");
    const message = container.querySelector("#suKienMessage");

    if (!form || !list) return null;

    const eventsRef = ref(db, "tintuc/sukien");

    let eventsData = {};
    let existingImages = [];
    let removedExistingImages = [];
    let selectedFiles = [];
    let nextFileId = 0;

    // Chuẩn hóa dữ liệu ảnh cũ và mới
    function getImages(item) {
        if (!item) return [];

        if (Array.isArray(item.anhs)) {
            return item.anhs
                .filter(image => image?.anh)
                .map(image => ({
                    anh: image.anh,
                    publicId: image.publicId || "",
                    resourceType: image.resourceType || "image",
                    assetId: image.assetId || ""
                }));
        }

        if (item.anh) {
            return [{
                anh: item.anh,
                publicId: item.anhPublicId || "",
                resourceType: item.anhResourceType || "image",
                assetId: item.anhAssetId || ""
            }];
        }

        return [];
    }

    function clearSelectedFiles() {
        selectedFiles.forEach(item => {
            URL.revokeObjectURL(item.url);
        });

        selectedFiles = [];
    }

    function renderPreview() {
        const html = [];

        existingImages.forEach((image, index) => {
            const url = safeUrl(image.anh);

            html.push(`
                <div class="sukien-preview-item">
                    <img src="${escapeHtml(url)}" alt="Ảnh đã lưu">

                    <button type="button"
                        class="sukien-remove-one"
                        data-remove-existing="${index}"
                        title="Xóa ảnh này">×</button>

                    <span>Ảnh đã lưu</span>
                </div>
            `);
        });

        selectedFiles.forEach(item => {
            html.push(`
                <div class="sukien-preview-item">
                    <img src="${escapeHtml(item.url)}" alt="Ảnh mới">

                    <button type="button"
                        class="sukien-remove-one"
                        data-remove-new="${item.key}"
                        title="Xóa ảnh này">×</button>

                    <span>Ảnh mới</span>
                </div>
            `);
        });

        preview.innerHTML = html.join("");
    }

    function resetForm() {
        form.reset();

        idInput.value = "";

        clearSelectedFiles();

        existingImages = [];
        removedExistingImages = [];

        imageInput.value = "";

        renderPreview();

        submitBtn.textContent = "Thêm";
        cancelBtn.hidden = true;

        showMessage(message, "");
    }

    function renderList() {
        const entries = Object.entries(eventsData);

        if (!entries.length) {
            list.innerHTML = `
                <tr><td colspan="5">Chưa có dữ liệu</td></tr>
            `;
            return;
        }

        list.innerHTML = entries.map(([id, item], index) => {
            const images = getImages(item);
            const imageUrl = safeUrl(images[0]?.anh || "");
            const url = safeUrl(item.link);

            return `
                <tr>
                    <td>${index + 1}</td>

                    <td>
                        ${imageUrl
                            ? `<img src="${escapeHtml(imageUrl)}"
                                alt="Ảnh sự kiện"
                                style="width:70px;height:55px;object-fit:cover;border-radius:5px;">`
                            : "Chưa có ảnh"}
                    </td>

                    <td>${escapeHtml(item.tieuDe)}</td>

                    <td>
                        ${url
                            ? `<a href="${escapeHtml(url)}"
                                target="_blank" rel="noopener">Xem link</a>`
                            : ""}
                    </td>

                    <td>
                        <button type="button"
                            data-edit="${escapeHtml(id)}">Sửa</button>

                        <button type="button"
                            data-delete="${escapeHtml(id)}">Xóa</button>
                    </td>
                </tr>
            `;
        }).join("");
    }

        // Chỉ đọc danh sách sự kiện một lần khi mở tab
    async function loadEvents() {
        try {
            const snapshot = await get(eventsRef);
            eventsData = snapshot.val() || {};
            renderList();
        } catch (error) {
            console.error("Lỗi tải sự kiện:", error);
            showMessage(message, "Không tải được dữ liệu sự kiện.", true);
        }
    }

    loadEvents();

    // Chọn ảnh: cộng dồn vào danh sách hiện tại
    imageInput.addEventListener("change", () => {
        const files = Array.from(imageInput.files || []);

        const invalidFile = files.find(file =>
            !file.type.startsWith("image/")
        );

        if (invalidFile) {
            showMessage(message, "Vui lòng chỉ chọn file hình ảnh.", true);
            imageInput.value = "";
            return;
        }

        files.forEach(file => {
            selectedFiles.push({
                key: String(nextFileId++),
                file,
                url: URL.createObjectURL(file)
            });
        });

        // Cho phép chọn lại cùng một file ở lần tiếp theo
        imageInput.value = "";

        renderPreview();

        showMessage(
            message,
            files.length
                ? `Đã thêm ${files.length} ảnh vào danh sách.`
                : ""
        );
    });

    // Xóa riêng từng ảnh
    preview.addEventListener("click", event => {
        const removeExisting = event.target.closest("[data-remove-existing]");
        const removeNew = event.target.closest("[data-remove-new]");

        if (removeExisting) {
            const index = Number(removeExisting.dataset.removeExisting);

            if (!Number.isInteger(index) || !existingImages[index]) return;

            const removedImage = existingImages.splice(index, 1)[0];

            removedExistingImages.push(removedImage);

            renderPreview();

            showMessage(message, "Đã bỏ ảnh khỏi danh sách.");
        }

        if (removeNew) {
            const key = removeNew.dataset.removeNew;

            const index = selectedFiles.findIndex(item =>
                item.key === key
            );

            if (index === -1) return;

            URL.revokeObjectURL(selectedFiles[index].url);
            selectedFiles.splice(index, 1);

            renderPreview();

            showMessage(message, "Đã xóa ảnh vừa chọn.");
        }
    });

    cancelBtn.addEventListener("click", resetForm);

    // Thêm / cập nhật sự kiện
    form.addEventListener("submit", async event => {
        event.preventDefault();

        const tieuDe = tieuDeInput.value.trim();
        const link = linkInput.value.trim();
        const id = idInput.value;

        if (!tieuDe) {
            showMessage(message, "Vui lòng nhập tiêu đề hoạt động.", true);
            return;
        }

        const oldItem = id ? eventsData[id] : null;

        const uploadedImages = [];
        let firebaseSaved = false;

        submitBtn.disabled = true;

        try {
            // Upload từng ảnh mới
            for (let i = 0; i < selectedFiles.length; i++) {
                showMessage(
                    message,
                    `Đang tải ảnh ${i + 1}/${selectedFiles.length} lên Google Drive...`
                );

                const media = await uploadMedia(selectedFiles[i].file, {
                    folder: "Englishcommercedn/images"
                });

                uploadedImages.push({
                    anh: media.secureUrl,
                    publicId: media.publicId,
                    resourceType: media.resourceType || "image",
                    assetId: media.assetId || ""
                });
            }

            // Ảnh cũ còn lại + ảnh mới upload
            const allImages = [
                ...existingImages,
                ...uploadedImages
            ];

            const firstImage = allImages[0] || {};

            const imageData = {
                anhs: allImages,

                // Ảnh đại diện để tương thích dữ liệu cũ
                anh: firstImage.anh || "",
                anhPublicId: firstImage.publicId || "",
                anhResourceType: firstImage.resourceType || "",
                anhAssetId: firstImage.assetId || ""
            };

            showMessage(message, "Đang lưu dữ liệu...");

                        let savedId = id;

            if (id) {
                await update(ref(db, `tintuc/sukien/${id}`), {
                    tieuDe,
                    link,
                    ...imageData,
                    updatedAt: serverTimestamp()
                });
            } else {
                const newRef = push(eventsRef);
                savedId = newRef.key;

                await set(newRef, {
                    tieuDe,
                    link,
                    ...imageData,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp()
                });
            }

            firebaseSaved = true;

            // Cập nhật dữ liệu cục bộ ngay sau khi Firebase lưu thành công
            const now = Date.now();

            eventsData[savedId] = {
                ...(eventsData[savedId] || {}),
                tieuDe,
                link,
                ...imageData,
                ...(id ? {} : { createdAt: now }),
                updatedAt: now
            };

            renderList();

            // Chỉ xóa những ảnh cũ mà anh đã bấm ×
            for (const image of removedExistingImages) {
                if (!image.publicId) continue;

                try {
                    await deleteMedia(
                        image.publicId,
                        image.resourceType || "image"
                    );
                } catch (error) {
                    console.error("Không xóa được ảnh cũ:", error);
                }
            }

            showMessage(
                message,
                id ? "Đã cập nhật hoạt động." : "Đã thêm hoạt động."
            );

            resetForm();

        } catch (error) {
            console.error("Lỗi lưu hoạt động:", error);

            // Nếu Firebase chưa lưu thành công,
            // xóa các ảnh mới đã upload để tránh ảnh rác.
            if (!firebaseSaved) {
                for (const image of uploadedImages) {
                    if (!image.publicId) continue;

                    try {
                        await deleteMedia(
                            image.publicId,
                            image.resourceType || "image"
                        );
                    } catch (deleteError) {
                        console.error("Lỗi dọn ảnh mới:", deleteError);
                    }
                }
            }

            showMessage(
                message,
                "Không thể lưu hoạt động: " + error.message,
                true
            );

        } finally {
            submitBtn.disabled = false;
        }
    });

    // Sửa / xóa sự kiện
    list.addEventListener("click", async event => {
        const editBtn = event.target.closest("[data-edit]");
        const deleteBtn = event.target.closest("[data-delete]");

        if (editBtn) {
            const id = editBtn.dataset.edit;
            const item = eventsData[id];

            if (!item) return;

            resetForm();

            idInput.value = id;
            tieuDeInput.value = item.tieuDe || "";
            linkInput.value = item.link || "";

            existingImages = getImages(item);
            removedExistingImages = [];

            renderPreview();

            submitBtn.textContent = "Lưu";
            cancelBtn.hidden = false;

            form.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        }

        if (deleteBtn) {
            const id = deleteBtn.dataset.delete;
            const item = eventsData[id];

            if (!item) return;

            if (!confirm("Anh có chắc muốn xóa hoạt động này?")) return;

            try {
                 await remove(ref(db, `tintuc/sukien/${id}`));

                // Firebase đã xóa thành công: cập nhật danh sách ngay
                delete eventsData[id];
                renderList();

                if (idInput.value === id) {
                    resetForm();
                }

                // Xóa tất cả ảnh của sự kiện khỏi Google Drive
                const images = getImages(item);

                for (const image of images) {
                    if (!image.publicId) continue;

                    try {
                        await deleteMedia(
                            image.publicId,
                            image.resourceType || "image"
                        );
                    } catch (error) {
                        console.error("Lỗi xóa ảnh Google Drive:", error);
                    }
                }

                if (idInput.value === id) {
                    resetForm();
                }

                showMessage(message, "Đã xóa hoạt động.");

            } catch (error) {
                console.error("Lỗi xóa hoạt động:", error);
                showMessage(message, "Không thể xóa hoạt động.", true);
            }
        }
    });

        return () => {
        clearSelectedFiles();
    };
}



