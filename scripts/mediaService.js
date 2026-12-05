
import { auth, db } from "./firebaseConfig.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import {
    uploadGoogleDriveFile,
    getGoogleDriveFileBlob,
    deleteGoogleDriveFile
} from "./googleDriveService.js";

// Địa chỉ Cloudflare Worker
const MEDIA_API = "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
const MEDIA_FOLDERS = {
    "Englishcommercedn/filelession": "raw",
    "Englishcommercedn/cliplession": "video",
    "Englishcommercedn/fileslession": "raw",
    "Englishcommercedn/images": "image",
    "Englishcommercedn/avata": "image",
    "Englishcommercedn/clippublish": "video"
};
// Mục tiêu giảm dung lượng ảnh còn khoảng 5–10% ảnh gốc
const TARGET_IMAGE_RATIO = 0.10;
const MAX_IMAGE_DIMENSION = 1920;

// =====================================================
// 1. LẤY FIREBASE TOKEN
// =====================================================

async function getFirebaseToken() {
    const user = auth.currentUser;

    if (!user) {
        throw new Error("Anh cần đăng nhập trước khi tải file.");
    }

    return await user.getIdToken();
}

// =====================================================
// 2. XÁC ĐỊNH LOẠI TÀI NGUYÊN
// =====================================================

function detectResourceType(file) {
    if (file.type.startsWith("image/")) {
        return "image";
    }

    if (
        file.type.startsWith("video/") ||
        file.type.startsWith("audio/")
    ) {
        return "video";
    }

    return "raw";
}

// =====================================================
// 3. HỖ TRỢ ĐỌC ẢNH
// =====================================================

async function decodeImage(file) {
    if ("createImageBitmap" in window) {
        return await createImageBitmap(file);
    }

    return await new Promise((resolve, reject) => {
        const image = new Image();
        const url = URL.createObjectURL(file);

        image.onload = () => {
            URL.revokeObjectURL(url);
            resolve(image);
        };

        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("Không thể đọc hình ảnh."));
        };

        image.src = url;
    });
}

// =====================================================
// 4. CHUYỂN CANVAS THÀNH FILE WEBP
// =====================================================

function canvasToBlob(canvas, quality) {
    return new Promise((resolve, reject) => {
        canvas.toBlob(
            (blob) => {
                if (!blob) {
                    reject(new Error("Không thể nén hình ảnh."));
                    return;
                }

                resolve(blob);
            },
            "image/webp",
            quality
        );
    });
}

// =====================================================
// 5. NÉN ẢNH
// =====================================================

export async function compressImage(file) {
    if (!(file instanceof File) || !file.type.startsWith("image/")) {
        throw new Error("File không phải hình ảnh.");
    }

    // Không chuyển đổi định dạng đặc biệt hoặc ảnh động
    const supportedTypes = [
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/bmp"
    ];

    if (!supportedTypes.includes(file.type)) {
        return {
            file,
            originalBytes: file.size,
            finalBytes: file.size,
            reductionPercent: 0,
            compressed: false,
            format: file.type
        };
    }

    let image;

    try {
        image = await decodeImage(file);
    } catch {
        throw new Error("Trình duyệt không đọc được ảnh này.");
    }

    try {
        const originalWidth = image.width;
        const originalHeight = image.height;

        if (!originalWidth || !originalHeight) {
            throw new Error("Kích thước ảnh không hợp lệ.");
        }

        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");

        if (!context) {
            throw new Error("Không thể xử lý hình ảnh.");
        }

        let scale = Math.min(
            1,
            MAX_IMAGE_DIMENSION / Math.max(originalWidth, originalHeight)
        );

        const targetBytes = Math.floor(file.size * TARGET_IMAGE_RATIO);

        const qualities = [
            0.82,
            0.70,
            0.58,
            0.48,
            0.38,
            0.30
        ];

        let bestBlob = null;

        // Thử giảm chất lượng và kích thước nhiều lần
        for (let round = 0; round < 7; round++) {
            const width = Math.max(1, Math.round(originalWidth * scale));
            const height = Math.max(1, Math.round(originalHeight * scale));

            canvas.width = width;
            canvas.height = height;

            context.clearRect(0, 0, width, height);

            context.drawImage(image, 0, 0, width, height);

            for (const quality of qualities) {
                const blob = await canvasToBlob(canvas, quality);

                if (!bestBlob || blob.size < bestBlob.size) {
                    bestBlob = blob;
                }

                // Đã đạt mục tiêu dung lượng
                if (blob.size <= targetBytes) {
                    bestBlob = blob;
                    break;
                }
            }

            if (bestBlob && bestBlob.size <= targetBytes) {
                break;
            }

            // Nếu chưa đạt, giảm tiếp kích thước ảnh
            scale *= 0.85;

            // Không giảm ảnh xuống quá nhỏ
            if (
                Math.round(originalWidth * scale) < 640 ||
                Math.round(originalHeight * scale) < 640
            ) {
                break;
            }
        }

        if (!bestBlob) {
            throw new Error("Không thể nén hình ảnh.");
        }

        // Nếu ảnh nén lớn hơn ảnh gốc thì giữ ảnh gốc
        if (bestBlob.size >= file.size) {
            return {
                file,
                originalBytes: file.size,
                finalBytes: file.size,
                reductionPercent: 0,
                compressed: false,
                format: file.type
            };
        }

        const baseName = file.name.replace(/\.[^.]+$/, "");

        const compressedFile = new File(
            [bestBlob],
            `${baseName}.webp`,
            {
                type: "image/webp",
                lastModified: Date.now()
            }
        );

        const reductionPercent = Math.round(
            (1 - compressedFile.size / file.size) * 100
        );

        return {
            file: compressedFile,
            originalBytes: file.size,
            finalBytes: compressedFile.size,
            reductionPercent,
            compressed: true,
            format: "image/webp"
        };

    } finally {
        if (typeof image.close === "function") {
            image.close();
        }
    }
}

// =====================================================
// 6. GOOGLE DRIVE: ÁNH XẠ VAI TRÒ / THƯ MỤC
// =====================================================

const DRIVE_FOLDER_MAP = {
    "Englishcommercedn/images": {
        Teacher: "Imageslession",
        Student: "Imagesproject",
        Admin: "Imagesadmin"
    },
    "Englishcommercedn/avata": {
        Teacher: "Avatar",
        Student: "Avatar",
        Admin: "Avataradmin"
    },
    "Englishcommercedn/filelession": { Teacher: "Filelession" },
    "Englishcommercedn/cliplession": { Teacher: "cliplession" },
    "Englishcommercedn/fileslession": { Teacher: "Fileanother" },
    "Englishcommercedn/clippublish": {
        Teacher: "cliplession",
        Admin: "Clipadmin"
    },
    "Englishcommercedn/fileinterview": { Teacher: "Fileinterview" },
    "Englishcommercedn/fileanother": { Teacher: "Fileanother" },
    "Englishcommercedn/imagesproject": { Student: "Imagesproject" },
    "Englishcommercedn/fileproject": { Student: "fileproject" },
    "Englishcommercedn/clipproject": { Student: "clipproject" },
    "Englishcommercedn/avataradmin": { Admin: "Avataradmin" },
    "Englishcommercedn/imagesadmin": { Admin: "Imagesadmin" },
    "Englishcommercedn/fileadmin": { Admin: "fileadmin" },
    "Englishcommercedn/clipadmin": { Admin: "Clipadmin" }
};

const DRIVE_REFERENCE_PREFIX = "gdrive://";
const driveObjectUrls = new Map();
let driveHydrationObserver = null;

async function getCurrentDriveRole() {
    const user = auth.currentUser;
    if (!user) throw new Error("Bạn cần đăng nhập trước khi sử dụng Google Drive.");

    for (const role of ["admin", "teacher", "student"]) {
        try {
            const snapshot = await get(ref(db, `users/${role}/${user.uid}`));
            if (!snapshot.exists()) continue;
            const account = snapshot.val();
            if (account?.role === role && account?.status === "active") {
                return role[0].toUpperCase() + role.slice(1);
            }
        } catch {
            // Rules may deny reading another role's account path; continue to the caller's role.
        }
    }

    throw new Error("Tài khoản hiện tại không có vai trò hợp lệ để sử dụng Google Drive.");
}

function createDriveMediaReference(role, category, fileId) {
    if (!role || !category || !fileId) return "";
    return `${DRIVE_REFERENCE_PREFIX}${role}/${encodeURIComponent(category)}/${encodeURIComponent(fileId)}`;
}

export function parseDriveMediaReference(value) {
    const raw = String(value || "").trim();
    if (!raw.startsWith(DRIVE_REFERENCE_PREFIX)) return null;

    const match = raw.slice(DRIVE_REFERENCE_PREFIX.length).match(/^([^/]+)\/([^/]+)\/(.+)$/);
    if (!match) return null;

    try {
        const role = decodeURIComponent(match[1]);
        const category = decodeURIComponent(match[2]);
        const fileId = decodeURIComponent(match[3]);
        if (!["Teacher", "Student", "Admin"].includes(role) || !category || !fileId) return null;
        return { role, category, fileId };
    } catch {
        return null;
    }
}

export function isDriveMediaReference(value) {
    return Boolean(parseDriveMediaReference(value));
}

function resolveDriveTarget(folder, role) {
    const mapping = DRIVE_FOLDER_MAP[folder];
    const category = mapping?.[role];
    if (!category) {
        throw new Error(`Thư mục Google Drive không hợp lệ với vai trò ${role}: ${folder || "chưa xác định"}.`);
    }
    return { role, category };
}

// =====================================================
// 7. UPLOAD FILE LÊN GOOGLE DRIVE
// =====================================================

export async function uploadMedia(file, options = {}) {
    if (!(file instanceof File)) throw new Error("File tải lên không hợp lệ.");

    const folder = options.folder || "Englishcommercedn/images";
    const role = options.role || await getCurrentDriveRole();
    const target = options.category
        ? { role, category: options.category }
        : resolveDriveTarget(folder, role);

    const categoryKey = target.category.toLowerCase();
    const resourceType = categoryKey.includes("avatar") || categoryKey.includes("images")
        ? "image"
        : categoryKey.includes("clip")
            ? "video"
            : "raw";

    if (resourceType === "image" && !file.type.startsWith("image/")) {
        throw new Error("Danh mục Google Drive này chỉ nhận hình ảnh.");
    }
    if (resourceType === "video" && !file.type.startsWith("video/") && !file.type.startsWith("audio/")) {
        throw new Error("Danh mục Google Drive này chỉ nhận video hoặc audio.");
    }
    if (resourceType === "raw" && (file.type.startsWith("image/") || file.type.startsWith("video/"))) {
        throw new Error("Danh mục Google Drive này không nhận hình ảnh hoặc video.");
    }

    let uploadFile = file;
    let compression = null;
    if (resourceType === "image") {
        compression = await compressImage(file);
        uploadFile = compression.file;
    }

    const driveFile = await uploadGoogleDriveFile(uploadFile, target);
    const reference = createDriveMediaReference(role, target.category, driveFile.id);

    return {
        publicId: reference,
        secureUrl: reference,
        url: reference,
        resourceType,
        assetId: driveFile.id,
        fileId: driveFile.id,
        fileName: driveFile.name || uploadFile.name,
        originalFilename: file.name,
        mimeType: driveFile.mimeType || uploadFile.type,
        format: (file.name.split(".").pop() || "").toLowerCase(),
        size: Number(driveFile.size || uploadFile.size),
        bytes: Number(driveFile.size || uploadFile.size),
        folder: `GoogleDrive/${role}/${target.category}`,
        uploadedBy: auth.currentUser?.uid || "",
        role,
        category: target.category,
        uploadedAt: Date.now(),
        compression
    };
}

// =====================================================
// 8. GOOGLE DRIVE: XÓA FILE THEO FILE ID + THƯ MỤC SỞ HỮU
// =====================================================

export async function deleteMedia(publicId, resourceType = "image") {
    const reference = parseDriveMediaReference(publicId);
    if (!reference) throw new Error("Mã tham chiếu Google Drive không hợp lệ hoặc thiếu thông tin thư mục.");

    const result = await deleteGoogleDriveFile(reference);
    return { ...result, resourceType, fileId: reference.fileId };
}

// =====================================================
// 9. TẢI MEDIA RIÊNG TƯ THÀNH BLOB URL ĐỂ HIỂN THỊ
// =====================================================

export async function resolveMediaUrl(value) {
    const raw = typeof value === "string"
        ? value
        : (value?.secureUrl || value?.url || value?.src || value?.href || "");

    if (!raw) return "";
    const reference = parseDriveMediaReference(raw);
    if (!reference) return raw;

    const user = auth.currentUser;
    if (!user) throw new Error("Phiên đăng nhập không còn hiệu lực khi tải media Google Drive.");

    const cacheKey = `${user.uid}|${raw}`;
    if (driveObjectUrls.has(cacheKey)) return driveObjectUrls.get(cacheKey);

    const blob = await getGoogleDriveFileBlob(reference);
    const objectUrl = URL.createObjectURL(blob);
    driveObjectUrls.set(cacheKey, objectUrl);
    return objectUrl;
}

async function hydrateDriveElement(element, attribute) {
    const reference = element.getAttribute(attribute);
    if (!isDriveMediaReference(reference)) return;

    const current = element.dataset.driveHydrating;
    if (current === reference) return;

    element.dataset.driveHydrating = reference;
    try {
        const objectUrl = await resolveMediaUrl(reference);
        if (element.getAttribute(attribute) === reference) {
            element.setAttribute(attribute, objectUrl);
            element.dataset.driveHydrated = reference;
        }
    } catch (error) {
        console.error("Không thể tải media Google Drive:", error);
        if (element.getAttribute(attribute) === reference) {
            element.removeAttribute(attribute);
            element.dataset.driveLoadError = "true";
        }
    } finally {
        if (element.dataset.driveHydrating === reference) delete element.dataset.driveHydrating;
    }
}

function scanDriveMedia(root) {
    if (!root || root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    const elements = [];
    if (root.nodeType === Node.ELEMENT_NODE && (root.hasAttribute("src") || root.hasAttribute("href"))) elements.push(root);
    if (root.querySelectorAll) elements.push(...root.querySelectorAll("[src], [href]"));
    for (const element of elements) {
        if (element.hasAttribute("src")) hydrateDriveElement(element, "src");
        if (element.hasAttribute("href")) hydrateDriveElement(element, "href");
    }
}

export function initDriveMediaHydration(root = document) {
    if (typeof document === "undefined" || !root) return;
    scanDriveMedia(root);

    if (root !== document || driveHydrationObserver) return;
    driveHydrationObserver = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
            if (mutation.type === "attributes") {
                const element = mutation.target;
                if (mutation.attributeName === "src" || mutation.attributeName === "href") {
                    hydrateDriveElement(element, mutation.attributeName);
                }
            } else {
                mutation.addedNodes.forEach(node => {
                    if (node.nodeType === Node.ELEMENT_NODE) scanDriveMedia(node);
                });
            }
        }
    });

    driveHydrationObserver.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["src", "href"]
    });
}

if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => initDriveMediaHydration(), { once: true });
    } else {
        initDriveMediaHydration();
    }

}

// =====================================================
// 8. ĐỊNH DẠNG DUNG LƯỢNG
// =====================================================

export function formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) {
        return "0 B";
    }

    if (bytes < 1024) {
        return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(2)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
