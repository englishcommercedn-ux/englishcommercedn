import { db } from "../../../scripts/firebaseConfig.js";
import { getGoogleDriveFileBlob } from "../../../scripts/googleDriveService.js";
import {
  ref,
  get
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";

export function initDanhSachDeThi(container) {
  const $ = selector => container.querySelector(selector);

  const tbody = $('[data-role="tbody"]');
  const message = $('[data-role="message"]');
  const search = $('[data-role="search"]');
  const count = $('[data-role="count"]');
  const modalRoot = $('[data-role="modal-root"]');

  const teacherFilter = $('[data-role="teacher-filter"]');
  const formFilter = $('[data-role="form-filter"]');
  const classFilter = $('[data-role="class-filter"]');
  const subjectFilter = $('[data-role="subject-filter"]');
  const periodFilter = $('[data-role="period-filter"]');

  let exams = [];
  let disposed = false;
  let modalObjectUrls = [];
  let modalVersion = 0;

  function revokeModalUrls() {
    modalObjectUrls.forEach(url => URL.revokeObjectURL(url));
    modalObjectUrls = [];
  }

  function closeModal() {
    modalVersion++;
    modalRoot.replaceChildren();
    revokeModalUrls();
  }

  function getExamFormLabel(exam) {
    if (exam.examForm === "oral") return "Vấn đáp";
    if (exam.examForm === "essay") return "Tự luận";
    if (exam.examType === "multiple_choice") return "Trắc nghiệm";
    if (exam.examType === "mixed") return "Tổng hợp";
    return "Chưa xác định";
  }

  function getExamTypeLabel(exam) {
    if (exam.examType === "multiple_choice") return "Trắc nghiệm";
    if (exam.examType === "mixed") return "Tổng hợp";
    return exam.examType || "—";
  }

  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("vi-VN");
  }

  function getExamStatus(exam) {
    return exam.opened ? "Đã mở" : "Chưa mở";
  }

  function addOptions(select, values, placeholder) {
    const current = select.value;
    select.replaceChildren(new Option(placeholder, ""));
    [...new Set(values.filter(Boolean))]
      .sort((a, b) => String(a).localeCompare(String(b), "vi"))
      .forEach(value => select.add(new Option(value, value)));
    if ([...select.options].some(option => option.value === current)) select.value = current;
  }

  function updateFilters() {
    addOptions(teacherFilter, exams.map(item => item.teacherName), "Tất cả giáo viên");
    addOptions(classFilter, exams.map(item => item.lop_name), "Tất cả lớp");
    addOptions(subjectFilter, exams.map(item => item.monhoc_name), "Tất cả môn học");
    addOptions(periodFilter, exams.map(item => item.kythi_name), "Tất cả kỳ thi");
  }

  function render() {
    const keyword = search.value.trim().toLocaleLowerCase("vi");
    const filtered = exams.filter(exam => {
      const haystack = [
        exam.teacherName, exam.teacherUid, exam.maDe, exam.monhoc_name,
        exam.lop_name, exam.kythi_name, getExamFormLabel(exam), getExamTypeLabel(exam)
      ].join(" ").toLocaleLowerCase("vi");

      return (!keyword || haystack.includes(keyword)) &&
        (!teacherFilter.value || exam.teacherName === teacherFilter.value) &&
        (!formFilter.value || getExamFormLabel(exam) === formFilter.value) &&
        (!classFilter.value || exam.lop_name === classFilter.value) &&
        (!subjectFilter.value || exam.monhoc_name === subjectFilter.value) &&
        (!periodFilter.value || exam.kythi_name === periodFilter.value);
    });

    count.textContent = `${filtered.length} / ${exams.length} đề thi`;
    tbody.replaceChildren();

    if (!filtered.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 12;
      td.className = "dsdt-empty";
      td.textContent = "Không tìm thấy đề thi phù hợp.";
      tr.append(td);
      tbody.append(tr);
      return;
    }

    filtered.forEach((exam, index) => {
      const tr = document.createElement("tr");
      const values = [
        index + 1, exam.teacherName, exam.maDe || "—", getExamFormLabel(exam),
        getExamTypeLabel(exam), exam.monhoc_name || "—", exam.lop_name || "—",
        exam.kythi_name || "—", formatDate(exam.ngayThi || exam.ngay),
        exam.thoiLuong ? `${exam.thoiLuong} phút` : "—", getExamStatus(exam)
      ];
      values.forEach(value => {
        const td = document.createElement("td");
        td.textContent = String(value ?? "—");
        tr.append(td);
      });

      const actionTd = document.createElement("td");
      const viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "dsdt-btn";
      viewBtn.textContent = "Xem";
      viewBtn.addEventListener("click", () => showExam(exam));
      actionTd.append(viewBtn);
      tr.append(actionTd);
      tbody.append(tr);
    });
  }

  function installModalStyles() {
    if (container.querySelector("#dsdt-modal-styles")) return;
    const style = document.createElement("style");
    style.id = "dsdt-modal-styles";
    style.textContent = `
      .dsdt-overlay{position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.62);display:flex;align-items:center;justify-content:center;padding:18px}
      .dsdt-modal{background:#fff;color:#172033;width:min(1100px,96vw);max-height:92vh;overflow:auto;border-radius:16px;padding:22px;box-shadow:0 20px 60px rgba(0,0,0,.28)}
      .dsdt-modal h3{margin:0 0 16px;color:#123b70;font-size:20px}
      .dsdt-info{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:9px;margin-bottom:18px}
      .dsdt-info-item{display:flex;gap:7px;align-items:flex-start;background:#f3f7fc;border-radius:8px;padding:9px 11px;min-width:0}
      .dsdt-info-item strong{flex:0 0 auto;color:#334155}.dsdt-info-item span{overflow-wrap:anywhere}
      .dsdt-content{background:#fff;border:1px solid #dbe3ee;border-radius:10px;padding:18px;line-height:1.65;overflow-wrap:anywhere;min-height:80px}
      .dsdt-content-section+.dsdt-content-section{border-top:1px solid #dbe3ee;margin-top:22px;padding-top:18px}
      .dsdt-content-section h4{margin:0 0 12px;color:#16477e;font-size:16px}
      .dsdt-rich-content{max-width:100%;overflow-x:auto;white-space:normal;word-break:normal}
      .dsdt-rich-content img,.dsdt-rich-content video{max-width:100%;height:auto}
      .dsdt-rich-content table{max-width:100%;border-collapse:collapse}
      .dsdt-rich-content th,.dsdt-rich-content td{border:1px solid #9aa8b8;padding:6px 9px}
      .dsdt-rich-content iframe{width:100%;max-width:100%;min-height:360px;border:1px solid #cbd5e1}
      .dsdt-rich-content audio{width:min(100%,520px)}
      .dsdt-question{border:1px solid #e2e8f0;border-radius:9px;padding:13px;margin:12px 0;background:#fbfdff}
      .dsdt-question-head{display:flex;justify-content:space-between;gap:12px;font-weight:700;color:#334155;margin-bottom:8px}
      .dsdt-media-loading{color:#64748b;font-style:italic;padding:8px 0}
      .dsdt-media-error{color:#b91c1c;font-size:13px}
      .dsdt-close{display:block;margin:18px 0 0 auto;border:0;border-radius:8px;background:#174a83;color:#fff;padding:10px 24px;font-weight:700;cursor:pointer}
      @media(max-width:600px){.dsdt-modal{padding:14px}.dsdt-overlay{padding:8px}.dsdt-rich-content iframe{min-height:240px}}
    `;
    container.append(style);
  }

  function safeUrl(value, allowedHosts = null) {
    if (!value) return "";
    try {
      const url = new URL(value, window.location.href);
      if (url.protocol !== "https:" && url.protocol !== "http:") return "";
      if (allowedHosts && !allowedHosts.includes(url.hostname)) return "";
      return url.href;
    } catch {
      return "";
    }
  }

  function sanitizeExamHTML(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(html || ""), "text/html");
    const allowedTags = new Set([
      "P", "BR", "DIV", "SPAN", "B", "STRONG", "I", "EM", "U", "S", "STRIKE",
      "UL", "OL", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE",
      "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "IMG", "A", "IFRAME",
      "SUB", "SUP", "FONT", "HR", "PRE", "CODE", "SECTION", "VIDEO", "AUDIO", "SOURCE"
    ]);
    const dropTags = new Set(["SCRIPT", "STYLE", "OBJECT", "EMBED", "FORM", "INPUT", "BUTTON"]);
    const styleProps = new Set([
      "color", "background-color", "font-size", "font-family", "font-weight", "font-style",
      "text-align", "text-decoration", "vertical-align", "width", "height", "max-width",
      "border", "border-collapse", "padding", "margin", "line-height"
    ]);

    function cleanNode(node) {
      [...node.childNodes].forEach(child => {
        if (child.nodeType !== Node.ELEMENT_NODE) return;
        const el = child;
        if (dropTags.has(el.tagName)) {
          el.remove();
          return;
        }
        if (!allowedTags.has(el.tagName)) {
          cleanNode(el);
          el.replaceWith(...el.childNodes);
          return;
        }

        [...el.attributes].forEach(attr => {
          const name = attr.name.toLowerCase();
          const value = attr.value;
          if (name.startsWith("on") || name === "srcdoc" || name === "formaction") {
            el.removeAttribute(attr.name);
            return;
          }
          if (["data-drive-file-id", "data-drive-role", "data-drive-category", "data-drive-name", "data-drive-mime", "data-drive-kind"].includes(name) && value.length <= 500) return;
          if (name === "style") {
            const safeStyle = value.split(";").map(rule => rule.trim()).filter(Boolean).filter(rule => {
              const colon = rule.indexOf(":");
              if (colon < 1) return false;
              const prop = rule.slice(0, colon).trim().toLowerCase();
              const val = rule.slice(colon + 1).trim();
              return styleProps.has(prop) && !/url\s*\(|expression|javascript|@import/i.test(val);
            }).join(";");
            if (safeStyle) el.setAttribute("style", safeStyle);
            else el.removeAttribute("style");
            return;
          }
          if (["src", "href"].includes(name)) {
            const isDriveMedia = el.hasAttribute("data-drive-file-id");
            if (name === "src" && isDriveMedia) return;
            const allowed = name === "src" && el.tagName === "IFRAME"
              ? ["drive.google.com", "www.youtube.com", "www.youtube-nocookie.com"]
              : null;
            const clean = safeUrl(value, allowed);
            if (clean) el.setAttribute(name, clean);
            else el.removeAttribute(name);
            return;
          }
          const permitted = [
            "alt", "title", "width", "height", "colspan", "rowspan", "scope", "align",
            "valign", "controls", "playsinline", "loop", "muted", "autoplay", "target",
            "rel", "type", "class", "start"
          ];
          if (permitted.includes(name)) return;
          el.removeAttribute(attr.name);
        });

        if (el.tagName === "A") {
          el.setAttribute("target", "_blank");
          el.setAttribute("rel", "noopener noreferrer");
        }
        if (el.tagName === "IFRAME") {
          el.setAttribute("loading", "lazy");
          el.setAttribute("referrerpolicy", "no-referrer");
          el.setAttribute("allowfullscreen", "");
        }
        cleanNode(el);
      });
    }

    cleanNode(doc.body);
    return doc.body.innerHTML;
  }

  function appendRichSection(parent, heading, html) {
    if (!String(html || "").trim()) return null;
    const section = document.createElement("section");
    section.className = "dsdt-content-section";
    const title = document.createElement("h4");
    title.textContent = heading;
    const rich = document.createElement("div");
    rich.className = "dsdt-rich-content";
    rich.innerHTML = sanitizeExamHTML(html);
    section.append(title, rich);
    parent.append(section);
    return rich;
  }

  function appendQuestionSection(parent, heading, questions) {
    if (!Array.isArray(questions) || !questions.length) return;
    const section = document.createElement("section");
    section.className = "dsdt-content-section";
    const title = document.createElement("h4");
    title.textContent = heading;
    section.append(title);

    questions.forEach((item, index) => {
      const card = document.createElement("article");
      card.className = "dsdt-question";
      const head = document.createElement("div");
      head.className = "dsdt-question-head";
      const number = document.createElement("span");
      number.textContent = `Câu ${index + 1}`;
      const score = document.createElement("span");
      score.textContent = `Điểm: ${item?.score ?? "—"}`;
      head.append(number, score);
      const body = document.createElement("div");
      body.className = "dsdt-rich-content";
      body.innerHTML = sanitizeExamHTML(item?.content || "");
      card.append(head, body);
      section.append(card);
    });
    parent.append(section);
  }

  async function resolveDriveMedia(content, version) {
    const elements = content.querySelectorAll("[data-drive-file-id]");
    for (const el of elements) {
      if (version !== modalVersion || !el.isConnected) return;
      const fileId = el.dataset.driveFileId;
      const role = el.dataset.driveRole;
      const category = el.dataset.driveCategory;
      if (!fileId || !role || !category) {
        el.insertAdjacentText("afterend", " [Tệp thiếu thông tin định danh]");
        continue;
      }
      const loading = document.createElement("span");
      loading.className = "dsdt-media-loading";
      loading.textContent = "Đang tải tệp từ Google Drive…";
      el.insertAdjacentElement("afterend", loading);
      try {
        const blob = await getGoogleDriveFileBlob({ role, category, fileId });
        if (version !== modalVersion || !el.isConnected) continue;
        const objectUrl = URL.createObjectURL(blob);
        modalObjectUrls.push(objectUrl);
        el.setAttribute("src", objectUrl);
        if (el.tagName === "IMG") {
          el.setAttribute("loading", "lazy");
          el.setAttribute("alt", el.getAttribute("alt") || el.dataset.driveName || "Ảnh trong đề thi");
        }
        loading.remove();
      } catch (error) {
        console.error("Không tải được media Google Drive trong đề thi:", fileId, error);
        loading.className = "dsdt-media-error";
        loading.textContent = `Không tải được tệp: ${el.dataset.driveName || fileId}`;
      }
    }
  }

  function showExam(exam) {
    closeModal();
    const version = modalVersion;
    installModalStyles();

    const overlay = document.createElement("div");
    overlay.className = "dsdt-overlay";
    const modal = document.createElement("div");
    modal.className = "dsdt-modal";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");

    const title = document.createElement("h3");
    title.textContent = `CHI TIẾT ĐỀ THI - ${exam.maDe || "Chưa có mã đề"}`;
    const info = document.createElement("div");
    info.className = "dsdt-info";
    const fields = [
      ["Giáo viên", exam.teacherName], ["Mã giáo viên", exam.teacherUid],
      ["Hình thức thi", getExamFormLabel(exam)], ["Loại đề", getExamTypeLabel(exam)],
      ["Môn học", exam.monhoc_name], ["Lớp", exam.lop_name], ["Kỳ thi", exam.kythi_name],
      ["Ngày thi", formatDate(exam.ngayThi || exam.ngay)],
      ["Thời lượng", exam.thoiLuong ? `${exam.thoiLuong} phút` : ""],
      ["Điểm trắc nghiệm", exam.diemTN], ["Điểm tự luận", exam.diemTL],
      ["Số câu trắc nghiệm", exam.soCauTN], ["Trạng thái", getExamStatus(exam)]
    ];
    fields.forEach(([label, value]) => {
      const item = document.createElement("div");
      item.className = "dsdt-info-item";
      const strong = document.createElement("strong");
      strong.textContent = label;
      const span = document.createElement("span");
      span.textContent = value === undefined || value === null || value === "" ? "—" : String(value);
      item.append(strong, span);
      info.append(item);
    });

    const contentTitle = document.createElement("h4");
    contentTitle.textContent = "NỘI DUNG ĐỀ THI";
    const content = document.createElement("div");
    content.className = "dsdt-content";

    const form = getExamFormLabel(exam);
    if (form === "Vấn đáp") {
      appendRichSection(content, "NỘI DUNG VẤN ĐÁP", exam.oralContent);
      appendQuestionSection(content, "DANH SÁCH CÂU HỎI VẤN ĐÁP", exam.oralQuestions);
    } else {
      // noidung là nội dung dành cho người làm bài (đã bỏ dấu * đáp án); noidungNguon chỉ dùng dự phòng.
      appendRichSection(content, "NỘI DUNG ĐỀ THI", exam.noidung || exam.noidungNguon);
      appendQuestionSection(content, "CÂU HỎI TỰ LUẬN", exam.essays);
    }

    if (!content.children.length) {
      const empty = document.createElement("p");
      empty.textContent = "Đề thi chưa có nội dung.";
      content.append(empty);
    }

    const close = document.createElement("button");
    close.type = "button";
    close.className = "dsdt-close";
    close.textContent = "Đóng";
    close.addEventListener("click", closeModal);
    modal.append(title, info, contentTitle, content, close);
    overlay.append(modal);
    overlay.addEventListener("click", event => {
      if (event.target === overlay) closeModal();
    });
    modalRoot.append(overlay);

    resolveDriveMedia(content, version);
  }

  async function loadExams() {

    message.textContent = "Đang tải dữ liệu đề thi...";

    try {

        // Chỉ lấy danh sách tài khoản giáo viên để biết UID cần truy xuất.
        // Không đọc toàn bộ node teacher.
        const accountsSnapshot = await get(
            ref(db, "users/teacher")
        );

        if (disposed) return;

        const accounts = accountsSnapshot.exists()
            ? accountsSnapshot.val()
            : {};

        const teacherUids = Object.entries(accounts)
            .filter(([, account]) =>
                account?.role === "teacher"
            )
            .map(([uid]) => uid);

        if (!teacherUids.length) {

            exams = [];

            message.textContent = "Chưa có dữ liệu giáo viên.";

            render();

            return;
        }

        const result = [];

        const batchSize = 10;

        // Giới hạn 10 giáo viên mỗi đợt để không tạo
        // quá nhiều request đồng thời.
        for (
            let offset = 0;
            offset < teacherUids.length;
            offset += batchSize
        ) {

            const batchUids = teacherUids.slice(
                offset,
                offset + batchSize
            );

            const batchResults = await Promise.all(

                batchUids.map(async teacherUid => {

                    const [
                        examSnapshot,
                        nameSnapshot
                    ] = await Promise.all([

                        get(
                            ref(db, `teacher/${teacherUid}/kiemtra`)
                        ),

                        get(
                            ref(db, `teacher/${teacherUid}/profile/fullName`)
                        )

                    ]);

                    let teacherName = nameSnapshot.exists()
                        ? String(nameSnapshot.val())
                        : "";

                    // Chỉ đọc username nếu hồ sơ không có fullName.
                    if (!teacherName) {

                        const usernameSnapshot = await get(
                            ref(db, `teacher/${teacherUid}/profile/username`)
                        );

                        teacherName = usernameSnapshot.exists()
                            ? String(usernameSnapshot.val())
                            : teacherUid;
                    }

                    return {

                        teacherUid,

                        teacherName,

                        examData: examSnapshot.exists()
                            ? examSnapshot.val()
                            : {}

                    };
                })
            );

            if (disposed) return;

            batchResults.forEach(({
                teacherUid,
                teacherName,
                examData
            }) => {

                Object.entries(examData || {}).forEach(
                    ([examId, exam]) => {

                        if (
                            !exam ||
                            typeof exam !== "object"
                        ) {
                            return;
                        }

                        result.push({
                            ...exam,
                            examId,
                            teacherUid,
                            teacherName
                        });
                    }
                );
            });
        }

        exams = result.sort((a, b) =>

            String(
                b.updated_at || b.created_at || ""
            ).localeCompare(
                String(
                    a.updated_at || a.created_at || ""
                )
            )
        );

        updateFilters();

        message.textContent = exams.length
            ? ""
            : "Chưa có đề thi trong hệ thống.";

        render();

    } catch (error) {

        console.error(
            "Lỗi tải danh sách đề thi:",
            error
        );

        if (!disposed) {

            message.textContent =
                "Không tải được danh sách đề thi. " +
                (
                    error.message ||
                    "Vui lòng kiểm tra quyền đọc Firebase RTDB."
                );
        }
    }
}

  const onChange = () => render();
  search.addEventListener("input", onChange);
  teacherFilter.addEventListener("change", onChange);
  formFilter.addEventListener("change", onChange);
  classFilter.addEventListener("change", onChange);
  subjectFilter.addEventListener("change", onChange);
  periodFilter.addEventListener("change", onChange);

  loadExams();

  return () => {
    disposed = true;
    search.removeEventListener("input", onChange);
    teacherFilter.removeEventListener("change", onChange);
    formFilter.removeEventListener("change", onChange);
    classFilter.removeEventListener("change", onChange);
    subjectFilter.removeEventListener("change", onChange);
    periodFilter.removeEventListener("change", onChange);
    closeModal();
    container.querySelector("#dsdt-modal-styles")?.remove();
  };
}
