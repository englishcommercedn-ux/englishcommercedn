import { auth } from "../../../scripts/firebaseConfig.js";
import { ADMIN_UID } from "../../../scripts/authService.js";
import { uploadGoogleDriveFile, listGoogleDriveFiles, getGoogleDriveFileBlob, updateGoogleDriveFile, deleteGoogleDriveFile} from "../../../scripts/googleDriveService.js";

const WORKER_URL = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";

const button = document.getElementById("setupGoogleDriveBtn");
const resultBox = document.getElementById("googleDriveSetupResult");


// =====================================================
// GOOGLE DRIVE - KẾT NỐI / CẤP LẠI REFRESH TOKEN
// =====================================================

const reconnectButton = document.getElementById("reconnectGoogleDriveBtn");

if (reconnectButton) {
    reconnectButton.addEventListener("click", async () => {
        let authWindow = null;

        try {
            const user = requireAdmin();

            if (!confirm(
                "Anh muốn kết nối lại Google Drive và cấp quyền mới cho hệ thống?"
            )) {
                return;
            }

            // Mở tab ngay khi Admin nhấn nút để tránh popup blocker
            authWindow = window.open("about:blank", "_blank");

            if (!authWindow) {
                throw new Error(
                    "Trình duyệt đang chặn popup. Anh hãy cho phép popup cho trang Englishcommercedn."
                );
            }

            reconnectButton.disabled = true;
            reconnectButton.textContent = "⏳ Đang kết nối...";

            if (resultBox) {
                resultBox.style.color = "";
                resultBox.textContent = "Đang khởi tạo kết nối Google Drive...";
            }

            const idToken = await user.getIdToken();

            const response = await fetch(
                `${WORKER_URL}/google-drive/auth`,
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${idToken}`
                    }
                }
            );

            const data = await response.json();

            if (!response.ok || !data.success || !data.authUrl) {
                throw new Error(
                    data.message || `Lỗi HTTP ${response.status}`
                );
            }

            // Chuyển tab vừa mở sang trang cấp quyền Google
            authWindow.location.href = data.authUrl;

            if (resultBox) {
                resultBox.textContent =
                    "Đã mở trang Google cấp quyền.\n" +
                    "Anh chọn tài khoản Google và nhấn Cho phép.\n" +
                    "Sau khi Google báo kết nối thành công, hãy đóng tab Google.";
            }

            // Chờ Admin đóng tab Google rồi kiểm tra kết nối
            const checkPopup = setInterval(async () => {
                if (!authWindow.closed) return;

                clearInterval(checkPopup);

                if (resultBox) {
                    resultBox.textContent =
                        "Đang kiểm tra kết nối Google Drive...";
                }

                try {
                    const checkToken = await user.getIdToken(true);

                    const checkResponse = await fetch(
                        `${WORKER_URL}/google-drive/test`,
                        {
                            headers: {
                                Authorization: `Bearer ${checkToken}`
                            }
                        }
                    );

                    const checkData = await checkResponse.json();

                    if (
                        !checkResponse.ok ||
                        !checkData.success ||
                        !checkData.connected
                    ) {
                        throw new Error(
                            checkData.message ||
                            "Google Drive chưa xác thực thành công."
                        );
                    }

                    const quota = checkData.storageQuota || {};

                    const totalGB = quota.limit
                        ? (Number(quota.limit) / 1024 ** 3).toFixed(2)
                        : "—";

                    const usedGB = quota.usage
                        ? (Number(quota.usage) / 1024 ** 3).toFixed(2)
                        : "—";

                    if (resultBox) {
                        resultBox.style.color = "#067647";
                        resultBox.textContent =
                            "✓ KẾT NỐI GOOGLE DRIVE THÀNH CÔNG\n\n" +
                            "Tài khoản: " + (checkData.email || "—") + "\n" +
                            "Tên: " + (checkData.displayName || "—") + "\n" +
                            "Trạng thái: Đã xác thực thành công với Google Drive API.\n" +
                            "Dung lượng tổng: " + totalGB + " GB\n" +
                            "Đã sử dụng: " + usedGB + " GB\n\n" +
                            "Refresh Token đã được lưu trong Cloudflare KV.";
                    }

                } catch (error) {
                    console.error("GOOGLE DRIVE VERIFY ERROR:", error);

                    if (resultBox) {
                        resultBox.style.color = "#b42318";
                        resultBox.textContent =
                            "KIỂM TRA GOOGLE DRIVE THẤT BẠI:\n" +
                            error.message;
                    }
                }
            }, 1000);

        } catch (error) {
            console.error("GOOGLE DRIVE RECONNECT ERROR:", error);

            if (authWindow && !authWindow.closed) {
                authWindow.close();
            }

            if (resultBox) {
                resultBox.style.color = "#b42318";
                resultBox.textContent =
                    "KẾT NỐI GOOGLE DRIVE THẤT BẠI:\n" +
                    error.message;
            }

        } finally {
            reconnectButton.disabled = false;
            reconnectButton.textContent = "🔄 Kết nối lại Google Drive";
        }
    });
}


function requireAdmin() {
    const user = auth.currentUser;

    if (!user) throw new Error("Bạn chưa đăng nhập Admin.");
    if (user.uid !== ADMIN_UID) {
        throw new Error("Tài khoản hiện tại không có quyền Admin.");
    }

    return user;
}


if (button && resultBox) {
    button.addEventListener("click", async () => {
        try {
            const user = requireAdmin();

            if (!confirm(
                "Anh muốn thiết lập cấu trúc thư mục Google Drive Englishcommercedn mới?"
            )) {
                return;
            }

            button.disabled = true;
            button.textContent = "⏳ Đang thiết lập...";

            resultBox.style.color = "";
            resultBox.textContent =
                "Đang kết nối Google Drive và kiểm tra cấu trúc thư mục...";

            const idToken = await user.getIdToken();

            const response = await fetch(
                `${WORKER_URL}/google-drive/setup-folders`,
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${idToken}`,
                        "Content-Type": "application/json"
                    }
                }
            );

            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(
                    data.message || `Lỗi HTTP ${response.status}`
                );
            }

            const roles = data.folders?.roles || {};

            const adminFolders = Object.keys(
                roles.Admin?.folders || {}
            );

            const teacherFolders = Object.keys(
                roles.Teacher?.folders || {}
            );

            const studentFolders = Object.keys(
                roles.Student?.folders || {}
            );

            const chatFolders = Object.keys(
                roles.Chat?.folders || {}
            );

            const summary = [
                "✓ THIẾT LẬP GOOGLE DRIVE HOÀN TẤT",
                "",
                "THƯ MỤC GỐC",
                "Englishcommercedn",
                "",
                "ADMIN",
                adminFolders.join(", "),
                "",
                "TEACHER",
                teacherFolders.join(", "),
                "Project",
                "",
                "PROJECT CON",
                "lesson, exercise, fourskill, audio, video",
                "(Được tạo tự động bên trong từng Project)",
                "",
                "STUDENT",
                studentFolders.join(", "),
                "",
                "CHAT",
                chatFolders.join(", "),
                "",
                `Cache UID đã làm mới: ${Number(
                    data.clearedUidFolderCache || 0
                )}`,
                "",
                "Cấu hình cây thư mục đã được lưu vào Cloudflare KV."
            ];

            resultBox.style.color = "#067647";
            resultBox.textContent = summary.join("\n");

        } catch (error) {
            console.error(
                "GOOGLE DRIVE SETUP ERROR:",
                error
            );

            resultBox.style.color = "#b42318";
            resultBox.textContent =
                "THIẾT LẬP GOOGLE DRIVE THẤT BẠI:\n" +
                error.message;

        } finally {
            button.disabled = false;
            button.textContent = "☁️ Tạo folder Google Drive";
        }
    });
}


// =====================================================
// GOOGLE DRIVE CRUD TEST - ADMIN / THƯ MỤC ĐANG CHỌN
// =====================================================

const testFileInput = document.getElementById("googleDriveTestFile");
const uploadButton = document.getElementById("googleDriveTestUploadBtn");
const uploadResult = document.getElementById("googleDriveUploadResult");
const categorySelect = document.getElementById("googleDriveTestCategory");
const refreshButton = document.getElementById("googleDriveRefreshBtn");
const fileList = document.getElementById("googleDriveFileList");
const previewBox = document.getElementById("googleDrivePreview");

let nextPageToken = null;
let previewObjectUrl = null;
let loadedDriveFiles = [];

function selectedCategory() {
    return categorySelect?.value || "Imagesadmin";
}

function showDriveMessage(message, isError = false) {
    if (!uploadResult) return;
    uploadResult.textContent = message;
    uploadResult.style.color = isError ? "#b42318" : "";
}

function makeButton(label, onClick) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.className = "admin-btn";
    element.addEventListener("click", onClick);
    return element;
}

function clearPreview() {
    if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
        previewObjectUrl = null;
    }
    if (previewBox) previewBox.replaceChildren();
}

async function previewDriveFile(file) {
    requireAdmin();
    clearPreview();

    const blob = await getGoogleDriveFileBlob({
        role: "Admin",
        category: selectedCategory(),
        fileId: file.id,
        disposition: "inline"
    });

    previewObjectUrl = URL.createObjectURL(blob);

    let preview;
    if (file.mimeType?.startsWith("image/")) {
        preview = document.createElement("img");
        preview.src = previewObjectUrl;
        preview.alt = file.name;
        preview.style.maxWidth = "100%";
        preview.style.maxHeight = "420px";
    } else if (file.mimeType?.startsWith("video/")) {
        preview = document.createElement("video");
        preview.src = previewObjectUrl;
        preview.controls = true;
        preview.style.maxWidth = "100%";
        preview.style.maxHeight = "420px";
    } else {
        preview = document.createElement("a");
        preview.href = previewObjectUrl;
        preview.download = file.name;
        preview.textContent = `Tải xuống: ${file.name}`;
    }

    previewBox?.append(preview);
}

function renderDriveFiles(files) {
    if (!fileList) return;
    fileList.replaceChildren();

    if (!files.length) {
        fileList.textContent = "Thư mục hiện chưa có tệp.";
        return;
    }

    const table = document.createElement("table");
    table.style.width = "100%";
    table.style.borderCollapse = "collapse";

    const head = document.createElement("tr");
    ["Tên tệp", "Loại", "Dung lượng", "Thao tác"].forEach(label => {
        const th = document.createElement("th");
        th.textContent = label;
        th.style.textAlign = "left";
        th.style.padding = "8px";
        head.append(th);
    });
    table.append(head);

    for (const file of files) {
        const row = document.createElement("tr");
        const nameCell = document.createElement("td");
        const typeCell = document.createElement("td");
        const sizeCell = document.createElement("td");
        const actionCell = document.createElement("td");

        nameCell.textContent = file.name || "(Không có tên)";
        typeCell.textContent = file.mimeType || "Không rõ";
        sizeCell.textContent = file.size
            ? `${(Number(file.size) / 1024).toFixed(1)} KB`
            : "—";

        const previewBtn = makeButton("Xem / tải", async () => {
            try {
                await previewDriveFile(file);
                showDriveMessage(`Đã đọc tệp: ${file.name}`);
            } catch (error) {
                showDriveMessage(error.message, true);
            }
        });

        const renameBtn = makeButton("Đổi tên", async () => {
            const newName = prompt("Tên mới:", file.name);
            if (!newName || newName.trim() === file.name) return;

            try {
                await updateGoogleDriveFile({
                    role: "Admin",
                    category: selectedCategory(),
                    fileId: file.id,
                    name: newName.trim()
                });
                showDriveMessage(`Đã đổi tên tệp: ${newName.trim()}`);
                await loadDriveFiles();
            } catch (error) {
                showDriveMessage(error.message, true);
            }
        });

        const replaceBtn = makeButton("Thay nội dung", () => {
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "*/*";
            input.addEventListener("change", async () => {
                const replacement = input.files?.[0];
                if (!replacement) return;

                try {
                    await updateGoogleDriveFile({
                        role: "Admin",
                        category: selectedCategory(),
                        fileId: file.id,
                        file: replacement
                    });
                    showDriveMessage(`Đã thay nội dung tệp: ${file.name}`);
                    await loadDriveFiles();
                } catch (error) {
                    showDriveMessage(error.message, true);
                }
            }, { once: true });
            input.click();
        });

        const deleteBtn = makeButton("Xóa", async () => {
            if (!confirm(`Xóa vĩnh viễn tệp "${file.name}"?`)) return;

            try {
                await deleteGoogleDriveFile({
                    role: "Admin",
                    category: selectedCategory(),
                    fileId: file.id
                });
                showDriveMessage(`Đã xóa tệp: ${file.name}`);
                clearPreview();
                await loadDriveFiles();
            } catch (error) {
                showDriveMessage(error.message, true);
            }
        });

        [previewBtn, renameBtn, replaceBtn, deleteBtn].forEach(btn => {
            btn.style.margin = "3px";
            actionCell.append(btn);
        });

        [nameCell, typeCell, sizeCell, actionCell].forEach(cell => {
            cell.style.padding = "8px";
            cell.style.borderTop = "1px solid #ddd";
            row.append(cell);
        });

        table.append(row);
    }

    fileList.append(table);
}

async function loadDriveFiles({ append = false } = {}) {
    requireAdmin();

    if (refreshButton) {
        refreshButton.disabled = true;
        refreshButton.textContent = "Đang tải...";
    }

    try {
        const result = await listGoogleDriveFiles({
            role: "Admin",
            category: selectedCategory(),
            pageToken: append ? (nextPageToken || "") : ""
        });

        if (!append) {
            loadedDriveFiles = result.files || [];
        } else {
            loadedDriveFiles.push(...(result.files || []));
        }

        renderDriveFiles(loadedDriveFiles);
        nextPageToken = result.nextPageToken || null;
        if (refreshButton) {
            refreshButton.textContent = nextPageToken
                ? "Tải thêm / Làm mới"
                : "Làm mới danh sách";
        }
        showDriveMessage(
            `Đã tải ${result.files?.length || 0} tệp trong thư mục ${selectedCategory()}.`
        );
    } catch (error) {
        showDriveMessage(error.message, true);
    } finally {
        if (refreshButton) refreshButton.disabled = false;
    }
}

if (uploadButton && testFileInput && uploadResult) {
    uploadButton.addEventListener("click", async () => {
        try {
            requireAdmin();

            const file = testFileInput.files?.[0];
            if (!file) throw new Error("Vui lòng chọn tệp cần upload.");

            uploadButton.disabled = true;
            uploadButton.textContent = "⏳ Đang upload...";
            showDriveMessage("Đang tải tệp lên Google Drive...");

            const uploaded = await uploadGoogleDriveFile(file, {
                role: "Admin",
                category: selectedCategory()
            });

            showDriveMessage(
                "UPLOAD GOOGLE DRIVE THÀNH CÔNG\n\n" +
                JSON.stringify(uploaded, null, 2)
            );

            testFileInput.value = "";
            await loadDriveFiles();
        } catch (error) {
            console.error("GOOGLE DRIVE UPLOAD ERROR:", error);
            showDriveMessage(error.message, true);
        } finally {
            uploadButton.disabled = false;
            uploadButton.textContent = "📤 Upload lên Google Drive";
        }
    });
}

refreshButton?.addEventListener("click", async () => {
    if (nextPageToken) {
        await loadDriveFiles({ append: true });
    } else {
        await loadDriveFiles();
    }
});

categorySelect?.addEventListener("change", () => {
    nextPageToken = null;
    loadedDriveFiles = [];
    clearPreview();
    loadDriveFiles();
});
