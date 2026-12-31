
import { auth, db } from "../../../scripts/firebaseConfig.js";
import { ref, get, query, orderByChild, equalTo} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
// =====================================================
// HÀM HỖ TRỢ
// =====================================================

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function getEntries(data) {
    if (!data || typeof data !== "object") return [];

    return Object.entries(data)
        .filter(([, value]) => value && typeof value === "object")
        .map(([id, value]) => ({ id, ...value }));
}

function getDisplayName(item, fallback) {
    return item?.name || item?.title || item?.ten || fallback;
}

function normalizeMediaList(value) {
    if (!value) return [];

    if (Array.isArray(value)) {
        return value.filter(Boolean);
    }

    if (typeof value === "string") {
        return value.trim() ? [value.trim()] : [];
    }

    if (typeof value === "object") {
        return Object.values(value).filter(Boolean);
    }

    return [];
}

function getMediaUrl(item) {
    if (typeof item === "string") {
        return item.trim();
    }

    if (!item || typeof item !== "object") return "";

    return String(
        item.url ||
        item.secureUrl ||
        item.link ||
        item.src ||
        item.href ||
        ""
    ).trim();
}

function isDirectMedia(url, extension) {
    try {
        const parsed = new URL(url);
        const pathname = parsed.pathname.toLowerCase();

        return pathname.endsWith(extension);
    } catch {
        return false;
    }
}

function getDrivePreviewUrl(url) {
    try {
        const parsed = new URL(url);

        if (parsed.hostname.includes("drive.google.com")) {
            let fileId = "";

            const match = parsed.pathname.match(/\/file\/d\/([^/]+)/);

            if (match) {
                fileId = match[1];
            }

            if (!fileId) {
                fileId = parsed.searchParams.get("id") || "";
            }

            if (fileId) {
                return `https://drive.google.com/file/d/${fileId}/preview`;
            }
        }

        return url;
    } catch {
        return url;
    }
}

function getYoutubeId(url) {
    try {
        const parsed = new URL(url);

        if (parsed.hostname.includes("youtu.be")) {
            return parsed.pathname.split("/").filter(Boolean)[0] || "";
        }

        if (parsed.hostname.includes("youtube.com")) {
            return parsed.searchParams.get("v") ||
                parsed.pathname.split("/embed/")[1]?.split("/")[0] ||
                parsed.pathname.split("/shorts/")[1]?.split("/")[0] ||
                "";
        }
    } catch {
        return "";
    }

    return "";
}

// =====================================================
// KHỞI TẠO TAB
// =====================================================

export async function initHocBai(root) {
    if (!root) return () => {};

    const teacherSelect = root.querySelector("#svHocBaiTeacher");
const classSelect = root.querySelector("#svHocBaiClass");
const subjectSelect = root.querySelector("#svHocBaiSubject");

const results = root.querySelector("#svHocBaiResults");
const contentArea = root.querySelector("#svHocBaiContent");
const message = root.querySelector("#svHocBaiMessage");
const loadButton = root.querySelector("#svHocBaiLoad");

const mediaList = root.querySelector("#svHocBaiMediaList");
const mediaPanel = root.querySelector("#svHocBaiMedia");
const mediaBody = root.querySelector("#svHocBaiMediaBody");
const mediaToggle = root.querySelector("#svHocBaiMediaToggle");
const mediaMaximize = root.querySelector("#svHocBaiMediaMaximize");
const mediaClose = root.querySelector("#svHocBaiMediaClose");
const mediaTitle = root.querySelector("#svHocBaiMediaTitle");

// Bộ điều khiển sự kiện của tab.
// Dùng để hủy toàn bộ sự kiện khi sinh viên chuyển tab.
const controller = new AbortController();
const { signal } = controller;

let destroyed = false;
    let requestNumber = 0;
    let currentType = "baigiang";

    const dataCache = new Map();

    function setMessage(text, type = "") {
        message.textContent = text;
        message.className = "sv-hocbai-message";

        if (type) {
            message.classList.add(`is-${type}`);
       }
    }

    function setOptions(select, items, placeholder, labelCallback) {
        select.innerHTML = "";

        const firstOption = document.createElement("option");
        firstOption.value = "";
        firstOption.textContent = placeholder;
        select.appendChild(firstOption);

        items.forEach((item) => {
            const option = document.createElement("option");
            option.value = item.id;
            option.textContent = labelCallback(item);
            select.appendChild(option);
        });
    }

    function showEmpty(text) {
    results.innerHTML = `
        <div class="sv-hocbai-empty">
            <p>${escapeHtml(text)}</p>
        </div>
    `;

    contentArea.innerHTML = `
        <div class="sv-hocbai-empty sv-hocbai-content-empty">
            <span>📘</span>
            <p>${escapeHtml(text)}</p>
        </div>
    `;

    mediaList.innerHTML = `
        <p class="sv-hocbai-muted">Chọn một bài học để xem media.</p>
    `;

    mediaBody.innerHTML = "<p>Chọn một media ở danh sách bên trái để phát.</p>";
    mediaPanel.hidden = true;
}

    function getSelectedValues() {
        return {
            teacherUid: teacherSelect.value,
            classId: classSelect.value,
            subjectId: subjectSelect.value,
            type: currentType
        };
    }

    // =================================================
    // TẢI DANH SÁCH GIÁO VIÊN
    // =================================================

    async function loadTeachers() {
    const snapshot = await get(ref(db, "users/teacher"));

    if (!snapshot.exists()) {
        setOptions(teacherSelect, [], "Không có giáo viên", () => "");
        return;
    }

    const teachers = getEntries(snapshot.val())
        .filter(teacher =>
            teacher.status === "active" &&
            teacher.role === "teacher"
        );

    const teacherProfiles = await Promise.all(
        teachers.map(async teacher => {
            try {
                const profileSnapshot = await get(
                    ref(db, `teacher/${teacher.id}/profile/fullName`)
                );

                const fullName = profileSnapshot.exists()
                    ? profileSnapshot.val()
                    : "";

                return {
                    id: teacher.id,
                    fullName: String(fullName || "").trim()
                };
            } catch (error) {
                console.error(
                    `Không tải được họ tên giáo viên ${teacher.id}:`,
                    error
                );

                return {
                    id: teacher.id,
                    fullName: ""
                };
            }
        })
    );

    teacherProfiles.sort((a, b) =>
        a.fullName.localeCompare(b.fullName, "vi")
    );

    setOptions(
        teacherSelect,
        teacherProfiles,
        "Chọn giáo viên",
        teacher => teacher.fullName || "Chưa cập nhật họ tên"
    );
}

    // =================================================
    // TẢI DANH SÁCH LỚP
    // =================================================

    async function loadClasses() {
        const snapshot = await get(ref(db, "catalog/lop"));

        if (!snapshot.exists()) {
            setOptions(classSelect, [], "Không có lớp", () => "");
            return;
        }

        const classes = getEntries(snapshot.val())
            .sort((a, b) =>
                String(getDisplayName(a, a.id)).localeCompare(
                    String(getDisplayName(b, b.id)),
                    "vi"
                )
            );

        setOptions(
            classSelect,
            classes,
            "Chọn lớp",
            (item) => getDisplayName(item, item.id)
        );
    }

    // =================================================
    // TẢI DANH SÁCH MÔN HỌC
    // =================================================

    async function loadSubjects() {
        const snapshot = await get(ref(db, "catalog/monhoc"));

        if (!snapshot.exists()) {
            setOptions(subjectSelect, [], "Không có môn học", () => "");
            return;
        }

        const subjects = getEntries(snapshot.val())
            .sort((a, b) =>
                String(getDisplayName(a, a.id)).localeCompare(
                    String(getDisplayName(b, b.id)),
                    "vi"
                )
            );

        setOptions(
            subjectSelect,
            subjects,
            "Chọn môn học",
            (item) => getDisplayName(item, item.id)
        );
    }

    
    // =================================================
    // PHÁT MEDIA - CÓ NÚT QUAY LẠI DANH SÁCH
    // =================================================

    function renderMediaList(items) {
    mediaList.replaceChildren();

    if (!items.length) {
        mediaList.innerHTML = `
            <p class="sv-hocbai-muted">
                Bài học này không có media đính kèm.
            </p>
        `;
        return;
    }

    items.forEach((item, index) => {
        const button = document.createElement("button");

        button.type = "button";
        button.className = "sv-hocbai-media-link";
        button.textContent = `${item.label} ${index + 1}`;

        button.addEventListener("click", () => {
            openStudentMedia(item, index, items);
        }, { signal });

        mediaList.appendChild(button);
    });
}

    function openStudentMedia(item, index, items) {
        // Xóa trình phát cũ trước khi mở trình phát mới.
        mediaBody.replaceChildren();
	mediaPanel.hidden = false;
	mediaPanel.classList.remove("is-minimized");
	mediaPanel.classList.remove("is-maximized");

	mediaToggle.textContent = "−";
	mediaToggle.setAttribute("aria-label", "Thu nhỏ media");
	mediaMaximize.textContent = "□";

	mediaTitle.textContent = `${item.label} ${index + 1}`;

        // Thanh điều hướng.
        const toolbar = document.createElement("div");
        toolbar.className = "sv-hocbai-media-toolbar";

        const backButton = document.createElement("button");
        backButton.type = "button";
        backButton.className = "sv-hocbai-media-back";
        backButton.textContent = "← Quay lại danh sách media";

        backButton.addEventListener("click", () => {
    	mediaBody.replaceChildren();
    	mediaPanel.hidden = true;
	}, { signal });

        toolbar.appendChild(backButton);
        mediaBody.appendChild(toolbar);

        // Tiêu đề media đang phát.
        const heading = document.createElement("div");
        heading.className = "sv-hocbai-media-label";
        heading.textContent = `${item.label} ${index + 1}`;
        mediaBody.appendChild(heading);

        let player;

        if (item.type === "youtube") {
            const youtubeId = getYoutubeId(item.url);

            if (!youtubeId) {
                const link = document.createElement("a");
                link.href = item.url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.textContent = "Mở video YouTube";

                mediaBody.appendChild(link);
                return;
            }

            player = document.createElement("iframe");
            player.src =
                `https://www.youtube.com/embed/${encodeURIComponent(youtubeId)}`;
            player.allow =
                "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
            player.allowFullscreen = true;
            player.title = heading.textContent;

        } else if (
            item.url.includes("drive.google.com") ||
            item.url.includes("docs.google.com")
        ) {
            player = document.createElement("iframe");
            player.src = getDrivePreviewUrl(item.url);
            player.allow = "autoplay; fullscreen";
            player.allowFullscreen = true;
            player.title = heading.textContent;

        } else if (item.type === "mp3") {
            player = document.createElement("audio");
            player.src = item.url;
            player.controls = true;
            player.preload = "metadata";

        } else if (item.type === "mp4") {
            player = document.createElement("video");
            player.src = item.url;
            player.controls = true;
            player.playsInline = true;
            player.preload = "metadata";

        } else {
            return;
        }

        player.classList.add("sv-hocbai-media-player");
        mediaBody.appendChild(player);

        // Link mở file gốc.
        if (item.type === "mp3" || item.type === "mp4") {
            const originalLink = document.createElement("a");
            originalLink.href = item.url;
            originalLink.target = "_blank";
            originalLink.rel = "noopener noreferrer";
            originalLink.textContent = "Mở file gốc trong tab mới";
            originalLink.className = "sv-hocbai-media-original-link";

            mediaBody.appendChild(originalLink);

            player.addEventListener("error", () => {
                let warning = mediaBody.querySelector(
                    ".sv-hocbai-media-error"
                );

                if (!warning) {
                    warning = document.createElement("p");
                    warning.className = "sv-hocbai-media-error";
                    warning.textContent =
                        "Không thể phát trực tiếp nguồn media này. Anh/chị có thể mở file gốc.";
                    mediaBody.appendChild(warning);
                }
            });
        }

        if (typeof player.load === "function") {
            player.load();
        }
    }


function renderLessonFiles(record) {
  const files = Array.isArray(record?.content_files)
    ? record.content_files.filter(file =>
        file && file.fileId && file.url
      )
    : [];

  if (!files.length) return;

  const section = document.createElement("section");
  section.className = "sv-hocbai-lesson-files";

  const heading = document.createElement("h3");
  heading.textContent = "Tài liệu đính kèm";
  section.appendChild(heading);

  files.forEach(file => {
    const item = document.createElement("div");
    item.className = "sv-hocbai-lesson-file";

    const title = document.createElement("strong");
    title.textContent = file.name || "Tài liệu bài giảng";
    item.appendChild(title);

    if (
      String(file.mimeType || "").startsWith("image/") &&
      file.fileId
    ) {
      const image = document.createElement("img");
      image.src =
        `https://drive.google.com/thumbnail?id=${encodeURIComponent(file.fileId)}&sz=w1200`;
      image.alt = file.name || "Hình ảnh bài giảng";
      image.loading = "lazy";
      item.appendChild(image);

    } else if (
      (
        file.mimeType === "application/pdf" ||
        /\.pdf$/i.test(file.name || "")
      ) &&
      file.url
    ) {
      const preview = document.createElement("iframe");
      preview.src = getDrivePreviewUrl(file.url);
      preview.title = file.name || "PDF bài giảng";
      preview.loading = "lazy";
      preview.allowFullscreen = true;
      item.appendChild(preview);
    }

    const link = document.createElement("a");
    link.href = file.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Mở / tải tài liệu";

    item.appendChild(link);
    section.appendChild(item);
  });

  contentArea.appendChild(section);
}


    function renderMedia(record) {
        const media = record?.media || {};

        const mp3List = [
            ...normalizeMediaList(media.mp3),
            ...normalizeMediaList(media.mp32)
        ];

        const mp4List = normalizeMediaList(media.mp4);

        const youtubeList = [
            ...normalizeMediaList(media.youtube),
            ...normalizeMediaList(record?.youtubeLinks)
        ];

        const items = [
            ...mp3List.map(item => ({
                type: "mp3",
                url: getMediaUrl(item),
                label: "🎧 Âm thanh"
            })),

            ...mp4List.map(item => ({
                type: "mp4",
                url: getMediaUrl(item),
                label: "🎥 Video"
            })),

            ...youtubeList.map(item => ({
                type: "youtube",
                url: getMediaUrl(item),
                label: "▶ YouTube"
            }))
        ].filter(item => item.url);

        renderMediaList(items);
    }


    // =================================================
    // HIỂN THỊ DANH SÁCH NỘI DUNG
    // =================================================

    function renderRecords(records) {
    if (!records.length) {
        showEmpty("Không tìm thấy nội dung phù hợp với lựa chọn của anh.");
        return;
    }

    results.replaceChildren();

    records.sort((a, b) =>
        String(b.ngay || b.created_at || "")
            .localeCompare(String(a.ngay || a.created_at || ""))
    );

    records.forEach((record, index) => {
        const button = document.createElement("button");

        button.type = "button";
        button.className = "sv-hocbai-unit";
        button.innerHTML = `
            <span class="sv-hocbai-unit-number">${index + 1}</span>
            <span class="sv-hocbai-unit-info">
                <strong>${escapeHtml(record.title || "Chưa có tiêu đề")}</strong>
                ${record.ngay
                    ? `<small>${escapeHtml(record.ngay)}</small>`
                    : ""}
            </span>
            <span class="sv-hocbai-unit-arrow">›</span>
        `;

        button.addEventListener("click", () => {
            results.querySelectorAll(".sv-hocbai-unit")
                .forEach(item => item.classList.remove("is-active"));

            button.classList.add("is-active");

            // Giữ nguyên HTML nội dung gốc của giáo viên.
            contentArea.innerHTML = record.content_html || `
    <div class="sv-hocbai-empty">
        <p>Bài học chưa có nội dung.</p>
    </div>
`;

// Không hiển thị các nút thao tác dành riêng cho giáo viên.
contentArea.querySelectorAll("[data-editor-only]").forEach(element => {
    element.remove();
});
		
	    renderLessonFiles(record);
            renderMedia(record);
        }, { signal });

        results.appendChild(button);
    });

    // Mặc định hiển thị bài đầu tiên.
    const firstUnit = results.querySelector(".sv-hocbai-unit");

    if (firstUnit) {
        firstUnit.click();
    }
}

    // =================================================
    // TẢI VÀ LỌC BÀI GIẢNG / BÀI TẬP
    // =================================================

    async function loadContent() {
        const selection = getSelectedValues();

        if (
            !selection.teacherUid ||
            !selection.classId ||
            !selection.subjectId
        ) {
            requestNumber++;
//           setMessage("Vui lòng chọn đầy đủ Giáo viên, Lớp và Môn học.");
            showEmpty("Nội dung sẽ hiển thị sau khi chọn đủ 3 danh mục.");
            return;
        }

        const thisRequest = ++requestNumber;

        setMessage("Đang tải nội dung...", "loading");
        showEmpty("Đang tải dữ liệu...");

        try {
            const path = `teacher/${selection.teacherUid}/${selection.type}`;

            let data;

            if (dataCache.has(path)) {
                data = dataCache.get(path);
            } else {
                const snapshot = await get(ref(db, path));
                data = snapshot.exists() ? snapshot.val() : {};
                dataCache.set(path, data);
            }

            if (destroyed || thisRequest !== requestNumber) return;

            const records = getEntries(data).filter((record) =>
                String(record.classId || "") === selection.classId &&
                String(record.subjectId || "") === selection.subjectId
            );

            renderRecords(records);

            setMessage(
                `Tìm thấy ${records.length} nội dung phù hợp.`,
                "success"
            );

        } catch (error) {
            console.error("Lỗi tải Bài Giảng – Bài Tập:", error);

            if (destroyed || thisRequest !== requestNumber) return;

            setMessage(
                "Không tải được dữ liệu. Vui lòng kiểm tra quyền Firebase Rules.",
                "error"
            );

            showEmpty("Đã xảy ra lỗi khi tải nội dung.");
        }
    }

    // =================================================
    // SỰ KIỆN LỰA CHỌN
    // =================================================
    
	loadButton.addEventListener("click", loadContent, { signal });

    root.querySelectorAll('input[name="svHocBaiType"]').forEach((radio) => {
        radio.addEventListener("change", () => {
            if (!radio.checked) return;

            currentType = radio.value;
            dataCache.clear();
            loadContent();
        }, { signal });
    });

    // =================================================
    // THU NHỎ / MỞ RỘNG MEDIA
    // =================================================

    // Thu nhỏ / mở rộng media
mediaToggle.addEventListener("click", () => {
    const minimized = mediaPanel.classList.toggle("is-minimized");

    mediaToggle.textContent = minimized ? "+" : "−";
    mediaToggle.setAttribute(
        "aria-label",
        minimized ? "Mở rộng media" : "Thu nhỏ media"
    );
}, { signal });

// Phóng to / thu về kích thước thường
mediaMaximize.addEventListener("click", () => {
    const maximized = mediaPanel.classList.toggle("is-maximized");

    mediaMaximize.textContent = maximized ? "❐" : "□";
    mediaMaximize.setAttribute(
        "aria-label",
        maximized ? "Thu về kích thước thường" : "Phóng to media"
    );

    if (maximized) {
        mediaPanel.classList.remove("is-minimized");
        mediaToggle.textContent = "−";
    }
}, { signal });

// Đóng trình phát
mediaClose.addEventListener("click", () => {
    mediaPanel.hidden = true;
    mediaBody.replaceChildren();
}, { signal });

    // =================================================
    // TẢI DANH MỤC BAN ĐẦU
    // =================================================

    try {
        if (!auth.currentUser) {
            throw new Error("Sinh viên chưa đăng nhập.");
        }

        await Promise.all([
            loadTeachers(),
            loadClasses(),
            loadSubjects()
        ]);

//        if (!destroyed) {
//            setMessage("Vui lòng chọn đầy đủ Giáo viên, Lớp và Môn học.");
//        }

    } catch (error) {
        console.error("Lỗi khởi tạo tab học bài:", error);

        if (!destroyed) {
            setMessage(
                "Không tải được danh mục. Vui lòng kiểm tra đăng nhập và Firebase Rules.",
                "error"
            );
        }
    }

    // =================================================
    // HÀM DỌN DẸP KHI CHUYỂN TAB
    // =================================================

    return () => {
        destroyed = true;
        requestNumber++;
        controller.abort();
        dataCache.clear();
    };
}
