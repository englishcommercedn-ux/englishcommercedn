import { auth, db } from "../../../scripts/firebaseConfig.js";
import { requireRole } from "../../../scripts/authService.js";
import { ref, get, push } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

const SKILLS = { reading: "Reading", writing: "Writing", listening: "Listening", speaking: "Speaking" };
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeHTML = html => {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  doc.querySelectorAll("script,style,object,embed,form,iframe,meta,link").forEach(n => n.remove());
  doc.body.querySelectorAll("*").forEach(el => {
    [...el.attributes].forEach(attr => {
      const name = attr.name.toLowerCase(), value = attr.value.trim();
      if (name.startsWith("on") || ((name === "href" || name === "src") && /^\s*javascript:/i.test(value))) el.removeAttribute(attr.name);
    });
  });
  return doc.body.innerHTML;
};

export async function initKynang(root) {
  if (!root) return () => {};
  let destroyed = false, editingId = null, cache = {};
  const cleanups = [];
  const $ = id => root.querySelector(`#${id}`);
  const listen = (el, event, fn) => { if (!el) return; el.addEventListener(event, fn); cleanups.push(() => el.removeEventListener(event, fn)); };
  const msg = (text, error = false) => { const el = $("ksMessage"); el.textContent = text; el.className = `ks-message ${error ? "error" : "success"}`; };
  const read = async path => { const s = await get(ref(db, path)); return s.exists() ? s.val() : null; };
  const user = auth.currentUser || await new Promise(resolve => {
    import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js").then(({onAuthStateChanged}) => {
      const off = onAuthStateChanged(auth, u => { off(); resolve(u); }, () => resolve(null));
    }).catch(() => resolve(null));
  });
  if (!user || destroyed) { if (!destroyed) await requireRole("teacher", "logingv.html"); return () => {}; }
  const allowed = await requireRole("teacher", "logingv.html");
  if (allowed === false || destroyed) return () => {};
  const uid = user.uid;
  const base = `teacher/${uid}/fourskill`;
  const keyBase = `teacher/${uid}/fourskillKeys`;
  const publicBase = `teacher/${uid}/fourskillPublic`;
  const submissionBase = `teacher/${uid}/fourskillSubmissions`;
  const WORKER_API =
    "https://englishcommercedn-media-api.englishcommercedn.workers.dev";
  const AI_WORKER_API =
    "https://englishcommercedn-ai-api.englishcommercedn.workers.dev";

async function workerPost(endpoint, payload) {
    const currentUser = auth.currentUser;

    if (!currentUser || currentUser.uid !== uid) {
        throw new Error("Phiên đăng nhập giáo viên không hợp lệ.");
    }

    const token = await currentUser.getIdToken();

    const response = await fetch(`${WORKER_API}/${endpoint}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
    });

    let result;

    try {
        result = await response.json();
    } catch {
        throw new Error("Worker trả về dữ liệu không hợp lệ.");
    }

    if (!response.ok || !result?.success) {
        throw new Error(
            result?.message || `Yêu cầu thất bại (${response.status}).`
        );
    }

    return result;
}


  async function aiWorkerPost(endpoint, payload) {
    const currentUser = auth.currentUser;
    if (!currentUser || currentUser.uid !== uid) throw new Error("Phiên đăng nhập giáo viên không hợp lệ.");
    const token = await currentUser.getIdToken(true);
    const response = await fetch(`${AI_WORKER_API}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload)
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error("AI Worker trả về dữ liệu không hợp lệ."); }
    if (!response.ok || !result?.success) throw new Error(result?.error || result?.message || `AI Worker lỗi (${response.status}).`);
    return result;
  }

  async function fillSelect(path, select, label) {
    const data = await read(path);
    select.innerHTML = `<option value="">-- Chọn ${label} --</option>`;
    Object.entries(data || {}).forEach(([id, item]) => {
      const opt = document.createElement("option"); opt.value = id; opt.textContent = item?.name || item?.ten || id; select.appendChild(opt);
    });
  }

  const linkTypes = ["mp3", "mp4", "youtube"];
  const linkRoots = { mp3: $("ksMp3"), mp4: $("ksMp4"), youtube: $("ksYoutube") };

function addLink(type, value = "") {

    const row = document.createElement("div");
    row.className = "ks-link-row";

    const input = document.createElement("input");
    input.type = "url";
    input.placeholder = `Dán đường dẫn ${type.toUpperCase()}`;
    input.value = value;

    // NÚT XEM MEDIA
    const previewBtn = document.createElement("button");
    previewBtn.type = "button";
    previewBtn.className = "ks-link-preview-btn";
    previewBtn.textContent = "▶ Xem";

    // KHUNG PREVIEW
    const previewBox = document.createElement("div");
    previewBox.className = "ks-link-preview-box";
    previewBox.hidden = true;

    previewBtn.addEventListener("click", () => {

        const url = input.value.trim();

        if (!url) {
            msg("Vui lòng nhập đường dẫn trước khi Preview.", true);
            return;
        }

        if (!previewBox.hidden) {
            previewBox.hidden = true;
            previewBox.replaceChildren();
            previewBtn.textContent = "▶ Xem";
            return;
        }

        previewBox.replaceChildren(
            buildMediaPreview(type, url)
        );

        previewBox.hidden = false;
        previewBtn.textContent = "✕ Đóng";
    });

    // XÓA LINK
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "×";
    del.title = "Xóa link";

del.addEventListener("click", () => group.remove());

    row.append(input, previewBtn, del);

    const group = document.createElement("div");
    group.className = "ks-link-group";

    group.append(row, previewBox);

    // Khi thay đổi đường dẫn, đóng Preview cũ
    input.addEventListener("input", () => {
    previewBox.hidden = true;
    previewBox.replaceChildren();
    previewBtn.textContent = "▶ Xem";
});
    linkRoots[type].appendChild(group);
}


  function getLinks() {
    const out = {};
    linkTypes.forEach(type => out[type] = [...linkRoots[type].querySelectorAll("input")].map(i => i.value.trim()).filter(Boolean));
    return out;
  }

// ============================================
// MEDIA PREVIEW - MP3 / MP4 / YOUTUBE
// Dùng chung cho form và Preview toàn bộ bài tập
// ============================================

function getYouTubeEmbedUrl(rawUrl) {
    try {
        const url = new URL(rawUrl);
        const host = url.hostname.replace(/^www\./, "");
        let videoId = "";

        if (host === "youtu.be") {
            videoId = url.pathname.split("/").filter(Boolean)[0] || "";
        } else if (
            host === "youtube.com" ||
            host === "m.youtube.com" ||
            host === "music.youtube.com"
        ) {
            if (url.pathname === "/watch") {
                videoId = url.searchParams.get("v") || "";
            } else {
                const parts = url.pathname.split("/").filter(Boolean);
                if (["embed", "shorts", "live"].includes(parts[0])) {
                    videoId = parts[1] || "";
                }
            }
        }

        if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;

        return `https://www.youtube-nocookie.com/embed/${videoId}`;
    } catch {
        return null;
    }
}

function buildMediaPreview(type, rawUrl) {
    const wrapper = document.createElement("div");
    wrapper.className = "ks-media-preview";

    let url;

    try {
        url = new URL(String(rawUrl).trim());

        if (!["http:", "https:"].includes(url.protocol)) {
            throw new Error("URL không hợp lệ");
        }
    } catch {
        wrapper.textContent = "Đường dẫn không hợp lệ.";
        return wrapper;
    }

    let player = null;

    // YOUTUBE
    if (type === "youtube") {
        const embedUrl = getYouTubeEmbedUrl(url.href);

        if (embedUrl) {
            player = document.createElement("iframe");
            player.src = embedUrl;
            player.title = "YouTube Preview";
            player.allow =
                "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
            player.allowFullscreen = true;
            player.referrerPolicy = "strict-origin-when-cross-origin";
        }
    }

    // XÁC ĐỊNH FILE MEDIA TRỰC TIẾP
    const pathname = url.pathname.toLowerCase();

    const isDrive =
        url.hostname === "drive.google.com" ||
        url.hostname === "docs.google.com";

    const isCloudinary =
        url.hostname === "res.cloudinary.com" &&
        pathname.includes("/video/upload/");

    const isDirectMp3 =
        type === "mp3" &&
        (pathname.endsWith(".mp3") || isCloudinary);

    const isDirectMp4 =
        type === "mp4" &&
        (pathname.endsWith(".mp4") || isCloudinary);

    // MP3
    if (!player && type === "mp3" && isDirectMp3) {
        player = document.createElement("audio");
        player.src = url.href;
        player.controls = true;
        player.preload = "metadata";
    }

    // MP4
    if (!player && type === "mp4" && isDirectMp4) {
        player = document.createElement("video");
        player.src = url.href;
        player.controls = true;
        player.preload = "metadata";
        player.playsInline = true;
    }

    // GOOGLE DRIVE PREVIEW
    if (!player && isDrive) {
        const fileId =
            url.pathname.match(/\/file\/d\/([^/]+)/)?.[1] ||
            url.searchParams.get("id");

        if (fileId && /^[a-zA-Z0-9_-]+$/.test(fileId)) {
            player = document.createElement("iframe");
            player.src =
                `https://drive.google.com/file/d/${fileId}/preview`;
            player.title = "Google Drive Preview";
            player.allow = "autoplay";
            player.allowFullscreen = true;
        }
    }

    // FALLBACK: LINK KHÔNG HỖ TRỢ PHÁT TRỰC TIẾP
    if (!player) {
        const link = document.createElement("a");
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Mở tài liệu trong tab mới ↗";
        wrapper.appendChild(link);

        const note = document.createElement("p");
        note.textContent =
            "Đường dẫn này không hỗ trợ phát trực tiếp trong Preview.";
        wrapper.appendChild(note);

        return wrapper;
    }

    wrapper.appendChild(player);
    return wrapper;
}

// RENDER TOÀN BỘ DANH SÁCH MEDIA
function renderMediaPreviewHTML(type, links, title) {
    const items = Array.isArray(links) ? links : [];

    return `
        <div class="ks-preview-media-group">
            <h4>${esc(title)}</h4>

            ${
                items.length
                    ? items.map((url, index) => `
                        <div class="ks-preview-media-item">
                            <b>${esc(title)} ${index + 1}</b>
                            ${buildMediaPreview(type, url).outerHTML}
                        </div>
                    `).join("")
                    : `<p>Không có tài liệu.</p>`
            }
        </div>
    `;
}

  function setLinks(media = {}) { linkTypes.forEach(type => { linkRoots[type].innerHTML = ""; (Array.isArray(media[type]) ? media[type] : []).forEach(v => addLink(type, v)); if (!linkRoots[type].children.length) addLink(type); }); }
  root.querySelectorAll("[data-add-link]").forEach(btn => listen(btn, "click", () => addLink(btn.dataset.addLink)));


  // ============================================
  // AI IMPORT: ONE DOCX -> FOUR SKILLS
  // ============================================

  let aiFourSkillResult = null;
  let mammothLoadPromise = null;
  let aiCommonMetadataApplied = false;

  function textToSafeHTML(value) {
    return String(value || "").split(/\r?\n/).map(line =>
      line.trim() ? `<p>${esc(line)}</p>` : `<p></p>`
    ).join("");
  }

  // Tải Mammoth dạng browser UMD
  async function loadMammothBrowser() {
    if (window.mammoth?.extractRawText) {
      return window.mammoth;
    }

    if (!mammothLoadPromise) {
      mammothLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement("script");

        script.src =
          "https://cdn.jsdelivr.net/npm/mammoth@1.9.0/mammoth.browser.min.js";

        script.async = true;

        script.onload = () => {
          if (window.mammoth?.extractRawText) {
            resolve(window.mammoth);
          } else {
            reject(new Error(
              "Thư viện đọc Word đã tải nhưng không khởi tạo được."
            ));
          }
        };

        script.onerror = () => {
          reject(new Error(
            "Không tải được thư viện đọc Word. Anh kiểm tra kết nối mạng/CDN rồi thử lại."
          ));
        };

        document.head.appendChild(script);
      }).catch(error => {
        mammothLoadPromise = null;
        throw error;
      });
    }

    return mammothLoadPromise;
  }

  async function extractDocxText(file) {
    if (!file || !/\.docx$/i.test(file.name)) {
      throw new Error("Vui lòng chọn file Word định dạng .docx.");
    }

    if (file.size > 15 * 1024 * 1024) {
      throw new Error("File quá lớn. Vui lòng chọn file dưới 15 MB.");
    }

    const mammoth = await loadMammothBrowser();
    const arrayBuffer = await file.arrayBuffer();

    const result = await mammoth.extractRawText({ arrayBuffer });
    const text = String(result?.value || "").trim();

    if (!text) {
      throw new Error("Không đọc được nội dung văn bản trong file Word.");
    }

    return text;
  }

  // Phân tích toàn bộ 4 kỹ năng đúng một lần
  async function analyzeFourSkills() {
    const file = $("ksAIFile")?.files?.[0];
    const status = $("ksAIStatus");
    const inputButton = $("ksAIApply");

    if (!file) {
      status.textContent = "Anh chọn file Word nguồn trước nhé.";
      return;
    }

    const button = $("ksAIAnalyze");

    button.disabled = true;
    inputButton.disabled = true;

    $("ksAIWarnings").textContent = "";
    status.textContent =
      "Đang đọc tài liệu Word và gửi toàn bộ nội dung đến AI...";

    try {
      const text = await extractDocxText(file);

      // Chỉ gọi AI một lần cho cả tài liệu
      const result = await aiWorkerPost(
        "extract-fourskill",
        { text }
      );

      const requiredSkills = [
        "reading",
        "writing",
        "listening",
        "speaking"
      ];

      if (
        !result?.skills ||
        !requiredSkills.every(skill => result.skills[skill])
      ) {
        throw new Error(
          "AI chưa trả về đầy đủ cấu trúc bốn kỹ năng. Anh thử phân tích lại tài liệu."
        );
      }

      // Giữ toàn bộ 4 kết quả trong bộ nhớ phiên làm việc
      aiFourSkillResult = result;
      aiCommonMetadataApplied = false;

      inputButton.disabled = false;

      const available = Object.entries(result.skills)
        .filter(([, item]) =>
          String(item?.contentText || "").trim()
        )
        .map(([skill]) => SKILLS[skill]);

      status.textContent =
        `Đã phân tích một lần và lưu tạm kết quả 4 kỹ năng. ` +
        `Có nội dung: ${available.join(", ") || "chưa nhận diện được kỹ năng nào"}. ` +
        `Model: ${result.model || "AI"}. ` +
        `Chọn Skill rồi nhấn [Input nội dung].`;

      $("ksAIWarnings").textContent =
        "Kết quả 4 kỹ năng đang được giữ tạm trong phiên làm việc. " +
        "Chọn từng Skill để đưa riêng nội dung vào biểu mẫu; " +
        "thao tác Input nội dung không gọi AI lần nữa.";

    } catch (error) {
      console.error("AI phân tích bài luyện 4 kỹ năng:", error);

      aiFourSkillResult = null;
      inputButton.disabled = true;

      status.textContent =
        error.message || "Không thể phân tích tài liệu.";

    } finally {
      button.disabled = false;
    }
  }

  // Đánh dấu trường thiếu hoặc cảnh báo của kỹ năng đang chọn
  function markAIFieldErrors(item, skill) {
    const titleMissing =
      !String($("ksTitle").value || "").trim();

    const contentMissing =
      !String(item.contentText || "").trim();

    $("ksTitle").classList.toggle(
      "ks-field-error",
      titleMissing
    );

    $("ksContent").classList.toggle(
      "ks-field-error",
      contentMissing
    );

    const warnings = [
      ...(Array.isArray(item.warnings) ? item.warnings : [])
    ];

    if (titleMissing) {
      warnings.unshift(
        "Thiếu tên bài tập: giáo viên cần nhập tên bài."
      );
    }

    if (contentMissing) {
      warnings.unshift(
        `Không tìm thấy nội dung ${SKILLS[skill]} trong tài liệu. Giáo viên cần bổ sung nội dung trước khi lưu.`
      );
    }

    $("ksAIWarnings").textContent = warnings.length
      ? `Cần giáo viên kiểm tra ${SKILLS[skill]}:\n• ${warnings.join("\n• ")}`
      : `Đã đưa ${SKILLS[skill]} vào biểu mẫu. Chưa phát hiện cảnh báo từ AI; giáo viên vẫn cần kiểm tra nội dung và thông tin bài tập.`;
  }

// Đối chiếu chính xác tên với danh mục đã tải từ Firebase.
// Không tìm gần đúng và không tự tạo option mới.
function normalizeCatalogName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("vi");
}

function matchCatalogOption(select, sourceName) {
  const name = String(sourceName || "").trim();

  if (!name || /^\[[^\]]+\]$/.test(name)) {
    return { matched: false, reason: "missing" };
  }

  const target = normalizeCatalogName(name);

  const matches = [...select.options].filter(option =>
    option.value &&
    normalizeCatalogName(option.textContent) === target
  );

  if (matches.length === 1) {
    return {
      matched: true,
      value: matches[0].value,
      name: matches[0].textContent.trim()
    };
  }

  return {
    matched: false,
    reason: matches.length > 1 ? "ambiguous" : "not-found"
  };
}

function applyCommonMetadata() {
  if (aiCommonMetadataApplied) return [];

  const metadata = aiFourSkillResult?.metadata || {};
  const warnings = [];

  const subjectResult = matchCatalogOption(
    $("ksSubject"),
    metadata.subjectName
  );

  if (subjectResult.matched) {
    $("ksSubject").value = subjectResult.value;
    $("ksSubject").classList.remove("ks-field-error");
  } else {
    $("ksSubject").value = "";
    $("ksSubject").classList.add("ks-field-error");

    warnings.push(
      metadata.subjectName
        ? `Môn học "${metadata.subjectName}" không khớp chính xác với danh mục. Giáo viên vui lòng tự chọn môn học.`
        : "Word không có tên môn học hợp lệ. Giáo viên vui lòng tự chọn môn học."
    );
  }

  const classResult = matchCatalogOption(
    $("ksClass"),
    metadata.className
  );

  if (classResult.matched) {
    $("ksClass").value = classResult.value;
    $("ksClass").classList.remove("ks-field-error");
  } else {
    $("ksClass").value = "";
    $("ksClass").classList.add("ks-field-error");

    warnings.push(
      metadata.className
        ? `Lớp "${metadata.className}" không khớp chính xác với danh mục. Giáo viên vui lòng tự chọn lớp.`
        : "Word không có tên lớp hợp lệ. Giáo viên vui lòng tự chọn lớp."
    );
  }

  const validDateTime = value =>
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) &&
    !Number.isNaN(new Date(value).getTime());

  if (validDateTime(metadata.startAt)) {
    $("ksStart").value = metadata.startAt;
    $("ksStart").classList.remove("ks-field-error");
  } else {
    $("ksStart").value = "";
    $("ksStart").classList.add("ks-field-error");
    warnings.push(
      "Không có ngày giờ giao bài rõ ràng trong Word. Giáo viên vui lòng tự điền."
    );
  }

  if (validDateTime(metadata.dueAt)) {
    $("ksDue").value = metadata.dueAt;
    $("ksDue").classList.remove("ks-field-error");
  } else {
    $("ksDue").value = "";
    $("ksDue").classList.add("ks-field-error");
    warnings.push(
      "Không có ngày giờ hạn nộp rõ ràng trong Word. Giáo viên vui lòng tự điền."
    );
  }

  // Chỉ áp dụng metadata chung một lần trong một phiên phân tích.
  // Giáo viên sửa thủ công sẽ không bị ghi đè khi chuyển Skill.
  aiCommonMetadataApplied = true;

  return warnings;
}

  // Lấy đúng kỹ năng đã chọn, không gọi AI lần nữa
  function applyAISkill() {
    const skill = $("ksSkill").value;
    const item = aiFourSkillResult?.skills?.[skill];

    if (!aiFourSkillResult) {
      msg(
        "Anh cần chọn file Word và nhấn [AI phân tích] trước.",
        true
      );
      return;
    }

    if (!item) {
      msg(
        `Không tìm thấy dữ liệu ${SKILLS[skill]} trong kết quả phân tích.`,
        true
      );
      return;
    }

    if (editingId) {
      msg(
        "Anh vui lòng bấm Hủy sửa bài hiện tại trước khi nhập dữ liệu AI, để tránh thay đổi nhầm bài đã lưu.",
        true
      );
      return;
    }

    if (
      ($("ksTitle").value.trim() ||
        $("ksContent").innerHTML.trim()) &&
      !confirm(
        "Dữ liệu đang nhập trong biểu mẫu sẽ được thay bằng nội dung AI của kỹ năng đã chọn. Tiếp tục?"
      )
    ) {
      return;
    }

    $("ksTitle").value =
      item.title ||
      (aiFourSkillResult.unitTitle
        ? `${aiFourSkillResult.unitTitle} – ${SKILLS[skill]}`
        : "");

    $("ksContent").innerHTML =
      textToSafeHTML(item.contentText);

    $("ksAnswerKey").value =
      Object.entries(item.answerKey || {})
        .map(([n, answer]) => `${n}=${String(answer)}`)
        .join("\n");

    $("ksCriteria").value =
      item.gradingCriteria || "";

    $("ksMaxScore").value =
      String(item.maxScore || 10);

    setLinks(item.materials || {});

    $("ksStatus").value = "draft";
    $("ksStatus").disabled = true;

    const commonWarnings = applyCommonMetadata();
    markAIFieldErrors(item, skill);

const allWarnings = [
  ...commonWarnings,
  ...(Array.isArray(item.warnings) ? item.warnings : [])
];

if (allWarnings.length) {
  $("ksAIWarnings").textContent =
    `Cần giáo viên kiểm tra ${SKILLS[skill]}:\n` +
    allWarnings.map(w => `• ${w}`).join("\n");
}

msg(
  `Đã input ${SKILLS[skill]} và thông tin chung vào biểu mẫu. ` +
  `Bạn kiểm tra các trường viền đỏ, bổ sung nếu cần rồi nhấn [+ Thêm bài tập].`
);

    $("ksTitle").scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  }

  // Đăng ký sự kiện
  listen($("ksAIAnalyze"), "click", analyzeFourSkills);
  listen($("ksAIApply"), "click", applyAISkill);

  // Chọn file mới thì hủy kết quả phân tích cũ
  listen($("ksAIFile"), "change", () => {
    aiFourSkillResult = null;
    aiCommonMetadataApplied = false;

    $("ksAIApply").disabled = true;
    $("ksAIWarnings").textContent = "";

    $("ksAIStatus").textContent =
      "Đã chọn file mới. Nhấn [AI phân tích] để tạo phiên phân tích mới.";
  });

  listen($("ksTitle"), "input", () => {
    $("ksTitle").classList.remove("ks-field-error");
  });

  listen($("ksContent"), "input", () => {
    $("ksContent").classList.remove("ks-field-error");
  });
["ksSubject", "ksClass", "ksStart", "ksDue"].forEach(id => {
  const field = $(id);
  if (!field) return;

  listen(field, "change", () => {
    field.classList.remove("ks-field-error");
  });

  listen(field, "input", () => {
    field.classList.remove("ks-field-error");
  });
});

  function collect() {
    const subjectId = $("ksSubject").value, classId = $("ksClass").value, title = $("ksTitle").value.trim();
    const startAt = $("ksStart").value, dueAt = $("ksDue").value;
    if (!subjectId || !classId || !title || !startAt || !dueAt || !$("ksContent").innerHTML.trim()) { msg("Vui lòng nhập đủ môn học, lớp, tên bài, ngày giao, hạn nộp và nội dung.", true); return null; }
    const startMs = new Date(startAt).getTime(), dueMs = new Date(dueAt).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(dueMs) || dueMs < startMs) { msg("Hạn nộp phải bằng hoặc sau ngày giao bài.", true); return null; }
    let status = $("ksStatus").value || "draft";

// Bài đã giao mà quá hạn sẽ chuyển sang Đã đóng
if (
    status === "published" &&
    dueMs <= Date.now()
) {
    status = "closed";
}
    const now = Date.now();
    return {
      info: { subjectId, classId, title, skill: $("ksSkill").value, startAt, dueAt, startAtMs: startMs, dueAtMs: dueMs, status,
        teacherUid: uid, createdAt: editingId ? cache[editingId]?.info?.createdAt || now : now, updatedAt: now, schemaVersion: 1 },
      materials: getLinks(), content: { html: safeHTML($("ksContent").innerHTML) }
    };
  }

function clearForm() {
  editingId = null;

  $("ksId").textContent = "Tự động";
  $("ksSubject").value = "";
  $("ksClass").value = "";
  $("ksTitle").value = "";
  $("ksSkill").value = "reading";
  $("ksStart").value = "";
  $("ksDue").value = "";
  $("ksStatus").value = "draft";

  $("ksContent").innerHTML = "";
  $("ksAnswerKey").value = "";
  $("ksCriteria").value = "";
  $("ksMaxScore").value = "10";

  setLinks({});

  root.querySelectorAll(".ks-field-error").forEach(el => {
    el.classList.remove("ks-field-error");
  });

  $("ksCreate").hidden = false;
  $("ksSave").hidden = true;
  $("ksCancel").hidden = true;
  // Giữ metadata chung cho các Skill tiếp theo trong cùng phiên AI.
  if (aiFourSkillResult) {
    aiCommonMetadataApplied = false;
    applyCommonMetadata();
  }
}

function resetPage() {
  if (!confirm(
    "Làm mới biểu mẫu và hủy kết quả phân tích AI hiện tại? Các bài đã lưu không bị ảnh hưởng."
  )) {
    return;
  }

  aiFourSkillResult = null;
  aiCommonMetadataApplied = false;
  clearForm();

  aiCommonMetadataApplied = false;

  $("ksAIFile").value = "";
  $("ksAIApply").disabled = true;
  $("ksAIWarnings").textContent = "";
  $("ksAIStatus").textContent =
    "Đã làm mới. Anh chọn file Word để bắt đầu phiên phân tích mới.";

  $("ksMessage").textContent = "";
  $("ksMessage").className = "ks-message";

  $("ksSkill").value = "reading";
}

  function parseAnswerKey(raw) {
    const out = {};
    String(raw || "").split(/\r?\n/).forEach(line => { const m = line.trim().match(/^(\d+)\s*[=:：]\s*(.+)$/); if (m) out[m[1]] = m[2].trim(); });
    return out;
  }
  async function save(isEdit) {
    const data = collect();
    if (!data) return;

    const maxScore = Number($("ksMaxScore").value);

    if (!Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 100) {
        msg("Tổng điểm phải lớn hơn 0 và không quá 100.", true);
        return;
    }

    const privateData = {
        answerKey: parseAnswerKey($("ksAnswerKey").value),
        gradingCriteria: $("ksCriteria").value.trim(),
        maxScore
    };

    try {
        let id = editingId;

        if (!isEdit) {
            id = push(ref(db, base)).key;
        }

        if (!id) {
            throw new Error("Không tạo được mã bài luyện tập.");
        }

        const result = await workerPost("teacher-fourskill-save", {
            assignmentId: id,
            isEdit: Boolean(isEdit),
            record: data,
            privateData
        });

        if (result.record) {
            cache[id] = result.record;
        }

        msg(
            isEdit
                ? "Đã cập nhật bài luyện tập và đồng bộ Firebase."
                : "Đã tạo bài luyện tập và lưu Firebase."
        );

        clearForm();
        await loadList();

    } catch (e) {
        console.error("Lỗi lưu bài luyện 4 kỹ năng:", e);
        msg(e.message || "Không thể lưu bài tập.", true);
    }
}

// TỰ ĐỘNG ĐÓNG BÀI KHI HẾT HẠN
async function syncExpiredAssignments() {
    const now = Date.now();

    for (const [id, item] of Object.entries(cache)) {
        const info = item.info || {};

        if (
            info.status !== "published" ||
            !info.dueAtMs ||
            now < info.dueAtMs
        ) {
            continue;
        }

        const result = await workerPost("teacher-fourskill-status", {
            assignmentId: id,
            status: "closed"
        });

        if (result.record) {
            cache[id] = result.record;
        }
    }
}

  async function loadList() {
    try {
          cache = await read(base) || {};
    await syncExpiredAssignments();
      const rows = Object.entries(cache).sort((a,b) => (b[1]?.info?.updatedAt || 0) - (a[1]?.info?.updatedAt || 0));
      $("ksCount").textContent = `${rows.length} bài tập`;
      $("ksList").innerHTML = "";
      if (!rows.length) { $("ksList").innerHTML = `<tr><td colspan="9">Chưa có bài luyện tập.</td></tr>`; return; }
      const subjects = [...$("ksSubject").options], classes = [...$("ksClass").options];
      rows.forEach(([id, item], i) => {
        const x = item.info || {};
        const subject = subjects.find(o => o.value === x.subjectId)?.textContent || x.subjectId || "";
        const cls = classes.find(o => o.value === x.classId)?.textContent || x.classId || "";
        const tr = document.createElement("tr");
    tr.innerHTML = `
<td>${i + 1}</td>
<td>${esc(cls)}</td>
<td>${esc(x.title)}</td>
<td>${esc(subject)}</td>
<td>${esc(SKILLS[x.skill] || x.skill)}</td>
<td>${esc(x.startAt?.replace("T", " ") || "")}</td>
<td>${esc(x.dueAt?.replace("T", " ") || "")}</td>

<td>
    <span class="ks-status ${esc(x.status)}">
        ${
            x.status === "published" ? "Đã giao" :
            x.status === "closed" ? "Đã đóng" :
            "Nháp"
        }
    </span>
</td>

<td>
    <button type="button" data-edit="${esc(id)}">
        ✏️ Sửa
    </button>

    <button type="button"
        data-toggle-publish="${esc(id)}"
        ${x.status === "closed" ? "disabled" : ""}>
        ${
            x.status === "published"
                ? "↩ Thu hồi"
                : x.status === "closed"
                    ? "Đã đóng"
                    : "📤 Giao bài"
        }
    </button>

    <button type="button" data-submissions="${esc(id)}">
        📥 Bài nộp
    </button>

    <button type="button" data-delete="${esc(id)}" class="ks-delete">
        🗑 Xóa
    </button>
</td>
`;
        $("ksList").appendChild(tr);
      });
    } catch (e) { console.error(e); msg("Không tải được danh sách bài tập.", true); }
  }
  async function edit(id) {
    const item = cache[id]; if (!item) return;
    const info = item.info || {}, priv = await read(`${keyBase}/${id}`) || {};
    editingId = id; $("ksId").textContent = id; $("ksSubject").value = info.subjectId || ""; $("ksClass").value = info.classId || "";
    $("ksTitle").value = info.title || ""; $("ksSkill").value = info.skill || "reading"; $("ksStart").value = info.startAt || ""; $("ksDue").value = info.dueAt || ""; $("ksStatus").value = info.status || "draft";
    $("ksContent").innerHTML = safeHTML(item.content?.html || ""); setLinks(item.materials || {});
    $("ksAnswerKey").value = Object.entries(priv.answerKey || {}).map(([n,a]) => `${n}=${a}`).join("\n"); $("ksCriteria").value = priv.gradingCriteria || ""; $("ksMaxScore").value = priv.maxScore || 10;
    $("ksCreate").hidden = true; $("ksSave").hidden = false; $("ksCancel").hidden = false;
    root.querySelector(".ks-header")?.scrollIntoView({behavior:"smooth", block:"start"});
  }

async function removeAssignment(id) {
    const item = cache[id];
    if (!item) return;

    if (!confirm(`Xóa bài tập "${item.info?.title || ""}"?`)) return;

    try {
        await workerPost("teacher-fourskill-delete", {
            assignmentId: id
        });

        delete cache[id];

        msg("Đã xóa bài tập.");
        await loadList();

        if (editingId === id) clearForm();

    } catch (e) {
        console.error("Lỗi xóa bài luyện tập:", e);
        msg(e.message || "Không thể xóa bài tập.", true);
    }
}

// GIAO BÀI TẬP CHO SINH VIÊN
async function publishAssignment(id) {

    const item = cache[id];

    if (!item) {
        msg("Không tìm thấy bài tập.", true);
        return;
    }

    if (item.info?.status === "published") {
        msg("Bài tập này đã được giao rồi.");
        return;
    }

    const title = item.info?.title || "";

    if (!confirm(
        `Xác nhận giao bài "${title}" cho sinh viên?`
    )) return;

    try {
    const result = await workerPost("teacher-fourskill-status", {
        assignmentId: id,
        status: "published"
    });

    if (result.record) cache[id] = result.record;

    msg(
        result.status === "closed"
            ? "Bài đã quá hạn nên được chuyển sang Đã đóng."
            : "Đã giao bài thành công!"
    );

    await loadList();

} catch (error) {
    console.error("Lỗi giao bài:", error);
    msg(error.message || "Không thể giao bài.", true);
}
}

// CHUYỂN ĐỔI NHÁP / ĐÃ GIAO
async function togglePublish(id) {

    const item = cache[id];

    if (!item) {
        msg("Không tìm thấy bài tập.", true);
        return;
    }

    const current = item.info?.status || "draft";

    if (current === "closed") {
        msg("Bài tập đã đóng do hết hạn nộp.");
        return;
    }

    const next = current === "published"
        ? "draft"
        : "published";

    const action = next === "published"
        ? "giao bài"
        : "thu hồi bài";

    if (!confirm(
        `Anh có chắc muốn ${action}: "${item.info.title}"?`
    )) return;

    try {
    const result = await workerPost("teacher-fourskill-status", {
        assignmentId: id,
        status: next
    });

    if (result.record) cache[id] = result.record;

    msg(
        result.status === "closed"
            ? "Bài đã quá hạn nên chuyển sang Đã đóng."
            : result.status === "published"
                ? "Đã giao bài thành công."
                : "Đã thu hồi bài, chuyển về Nháp."
    );

    await loadList();

} catch (error) {
    console.error("Lỗi chuyển trạng thái bài:", error);
    msg(error.message || "Không thể chuyển trạng thái bài.", true);
}
}

  async function showSubmissions(id) {
    try {
      const data = await read(`${submissionBase}/${id}`);
      const entries = Object.entries(data || {});
      const detail = entries.length ? entries.map(([studentUid, s], i) => `${i+1}. ${studentUid} — ${s.submissionStatus || "Đã nộp"} — ${s.submittedAt ? new Date(s.submittedAt).toLocaleString("vi-VN") : "Chưa rõ ngày"}`).join("\n") : "Chưa có sinh viên nộp bài.";
      alert(detail);
    } catch(e) { console.error(e); msg("Không đọc được danh sách bài nộp.", true); }
  }
  listen($("ksCreate"), "click", () => save(false));
  listen($("ksSave"), "click", () => save(true));
  listen($("ksCancel"), "click", clearForm);
  listen($("ksReset"), "click", resetPage);
  listen($("ksList"), "click", e => {

    const b = e.target.closest("button");
    if (!b || b.disabled) return;

    if (b.dataset.edit) {
        edit(b.dataset.edit);
    }

    if (b.dataset.publish) {
        publishAssignment(b.dataset.publish);
    }

    if (b.dataset.togglePublish) {
    togglePublish(b.dataset.togglePublish);
    }

    if (b.dataset.delete) {
        removeAssignment(b.dataset.delete);
    }

    if (b.dataset.submissions) {
        showSubmissions(b.dataset.submissions);
    }

});
  // PREVIEW TOÀN BỘ BÀI LUYỆN TẬP
listen($("ksPreview"), "click", () => {

    const subject = $("ksSubject").selectedOptions[0]?.textContent || "";
    const className = $("ksClass").selectedOptions[0]?.textContent || "";

    const skill = SKILLS[$("ksSkill").value] || $("ksSkill").value;

    const status = {
        draft: "Bản nháp",
        published: "Đã giao",
        closed: "Đã đóng"
    }[$("ksStatus").value] || "";

    const formatDate = value => {
        if (!value) return "Chưa thiết lập";
        return esc(value.replace("T", " "));
    };

    const renderLinks = (type, title) => {

    const links = getLinks()[type] || [];

    return renderMediaPreviewHTML(
        type,
        links,
        title
    );
};

    const answerKey = $("ksAnswerKey").value.trim();
    const criteria = $("ksCriteria").value.trim();
    const maxScore = $("ksMaxScore").value;

    const content = safeHTML($("ksContent").innerHTML);

    $("ksPreviewBody").innerHTML = `

        <div class="ks-preview-section">

            <h3>1. THÔNG TIN BÀI TẬP</h3>

            <table class="ks-preview-info">
                <tr>
                    <td>ID</td>
                    <td>${esc(editingId || "Chưa lưu")}</td>
                </tr>
                <tr>
                    <td>Môn học</td>
                    <td>${esc(subject)}</td>
                </tr>
                <tr>
                    <td>Lớp</td>
                    <td>${esc(className)}</td>
                </tr>
                <tr>
                    <td>Tên bài tập</td>
                    <td><b>${esc($("ksTitle").value)}</b></td>
                </tr>
                <tr>
                    <td>Kỹ năng</td>
                    <td>${esc(skill)}</td>
                </tr>
                <tr>
                    <td>Ngày giao bài</td>
                    <td>${formatDate($("ksStart").value)}</td>
                </tr>
                <tr>
                    <td>Hạn nộp bài</td>
                    <td>${formatDate($("ksDue").value)}</td>
                </tr>
                <tr>
                    <td>Trạng thái</td>
                    <td><b>${esc(status)}</b></td>
                </tr>
            </table>

        </div>

        <div class="ks-preview-section">

            <h3>2. TÀI LIỆU VÀ ĐA PHƯƠNG TIỆN</h3>

            ${renderLinks("mp3", "🎧 TÀI LIỆU MP3")}
            ${renderLinks("mp4", "🎬 VIDEO MP4")}
            ${renderLinks("youtube", "▶️ YOUTUBE")}

        </div>

        <div class="ks-preview-section">

            <h3>3. NỘI DUNG BÀI TẬP VÀ YÊU CẦU</h3>

            <div class="ks-preview-content">
                ${content || "<p>Chưa có nội dung.</p>"}
            </div>

        </div>

        <div class="ks-preview-section ks-preview-private">

            <h3>4. ĐÁP ÁN VÀ HƯỚNG DẪN CHẤM</h3>

            <p><b>Đáp án Reading/Listening:</b></p>

            <pre>${esc(answerKey || "Chưa thiết lập đáp án.")}</pre>

            <p><b>Tiêu chí chấm Writing/Speaking và hướng dẫn chấm tay:</b></p>

            <pre>${esc(criteria || "Chưa thiết lập tiêu chí chấm.")}</pre>

            <p><b>Tổng điểm tối đa:</b> ${esc(maxScore)}</p>

            <p class="ks-preview-note">
                Nội dung phần này chỉ dành cho giáo viên,
                không hiển thị trong giao diện sinh viên.
            </p>

        </div>

    `;

    $("ksPreviewModal").hidden = false;

});
  root.querySelectorAll("[data-close-preview]").forEach(b => listen(b, "click", () => { $("ksPreviewModal").hidden = true; }));
  listen($("ksPreviewModal"), "click", e => { if (e.target === $("ksPreviewModal")) $("ksPreviewModal").hidden = true; });
  try { await Promise.all([fillSelect("catalog/monhoc", $("ksSubject"), "môn học"), fillSelect("catalog/lop", $("ksClass"), "lớp")]); setLinks({}); await loadList(); }
  catch(e) { console.error("Khởi tạo bài luyện 4 kỹ năng", e); msg("Không tải được danh mục hoặc dữ liệu. Kiểm tra quyền Firebase.", true); }
  return () => { destroyed = true; cleanups.forEach(fn => fn()); };
}
