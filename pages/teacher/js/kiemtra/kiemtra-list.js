import { esc, formatDateTime } from "./kiemtra-utils.js";
import { deleteTeacherExam, isExamLocked, getExamStartTime, getExamLockTime, formatExamLockTime, formatExamUnlockTime } from "./kiemtra-data.js";

export function createExamList({
  uid, $, listen, getExams, catalogs,
  onEdit, onToggle, onPreview, refresh, toast,
  includeEssay = false,
  examForm = null
}) {

  let filtersReady = false;

  function ensureFilters() {
    if (filtersReady) return;

    const tableWrap = $("#ktList")?.closest(".bg-table-wrap");
    if (!tableWrap) return;

    const filterPanel = document.createElement("div");
    filterPanel.className = "kt-list-filters";
    filterPanel.style.cssText = "display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin:0 0 14px;padding:12px;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;";

    const definitions = [
      { id: "ktFilterTerm", label: "Kỳ thi", options: catalogs.terms, placeholder: "Tất cả kỳ thi" },
      { id: "ktFilterClass", label: "Lớp", options: catalogs.classes, placeholder: "Tất cả lớp" },
      { id: "ktFilterSubject", label: "Môn", options: catalogs.subjects, placeholder: "Tất cả môn" }
    ];

    for (const definition of definitions) {
      const field = document.createElement("label");
      field.style.cssText = "display:flex;flex-direction:column;gap:5px;min-width:180px;flex:1;font-size:13px;font-weight:600;color:#334155;";
      field.append(document.createTextNode(definition.label));

      const select = document.createElement("select");
      select.id = definition.id;
      select.setAttribute("aria-label", `Lọc theo ${definition.label.toLowerCase()}`);
      select.style.cssText = "width:100%;min-height:38px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:7px;background:#fff;color:#0f172a;font:inherit;font-weight:400;";

      const allOption = document.createElement("option");
      allOption.value = "";
      allOption.textContent = definition.placeholder;
      select.appendChild(allOption);

      Object.entries(definition.options || {})
        .sort((a, b) => String(a[1]).localeCompare(String(b[1]), "vi"))
        .forEach(([id, name]) => {
          const option = document.createElement("option");
          option.value = id;
          option.textContent = name;
          select.appendChild(option);
        });

      field.appendChild(select);
      filterPanel.appendChild(field);
    }

    tableWrap.parentNode.insertBefore(filterPanel, tableWrap);

    definitions.forEach(definition => {
      listen($(`#${definition.id}`), "change", render);
    });

    filtersReady = true;
  }

  function render() {
    ensureFilters();

    const rows = Object.entries(getExams())
	.filter(([, item]) =>
  examForm
    ? item?.examForm === examForm
    : includeEssay || item?.examForm !== "essay"
)
      .sort((a, b) => Number(b[1]?.created_at || 0) - Number(a[1]?.created_at || 0));

    const termFilter = $("#ktFilterTerm")?.value || "";
    const classFilter = $("#ktFilterClass")?.value || "";
    const subjectFilter = $("#ktFilterSubject")?.value || "";

    const filteredRows = rows.filter(([, item]) =>
      (!termFilter || String(item.kythi || "") === termFilter) &&
      (!classFilter || String(item.lop || "") === classFilter) &&
      (!subjectFilter || String(item.monhoc || "") === subjectFilter)
    );

    $("#ktCount").textContent = filteredRows.length === rows.length
      ? `${rows.length} đề thi`
      : `${filteredRows.length} / ${rows.length} đề thi`;

    $("#ktList").innerHTML = filteredRows.map(([id, item], index) => {
      const locked = isExamLocked(item);
      const now = Date.now();
      const startAt = getExamStartTime(item);
      const lockAt = getExamLockTime(item);

      const unlockAt = Number.isFinite(startAt)
        ? startAt + 6 * 60 * 60 * 1000
        : NaN;

      const lockNote = locked
        ? `<small class="kt-auto-lock-note">Đang khóa đến: ${esc(formatExamUnlockTime(item))}</small>`
        : now < lockAt
          ? `<small class="kt-auto-lock-note">Sẽ khóa lúc: ${esc(formatExamLockTime(item))}</small>`
          : `<small class="kt-auto-lock-note">Đã tự mở lại từ: ${esc(formatExamUnlockTime(item))}</small>`;

      const disabled = locked
        ? 'disabled title="Ngân hàng đề đang khóa từ 6 tiếng trước đến 6 tiếng sau giờ thi"'
        : "";

      return `
      <tr class="${locked ? "kt-exam-locked" : ""}">
        <td>${index + 1}</td>
	<td>${esc(item.kythi_name || catalogs.terms[item.kythi] || item.kythi || "")}</td>
	<td>${esc(item.maDe || "")}</td>
        <td>${esc(item.monhoc_name || catalogs.subjects[item.monhoc] || item.monhoc || "")}</td>
        <td>${esc(item.lop_name || catalogs.classes[item.lop] || item.lop || "")}</td>
        <td>
          <div>Ra đề: ${esc(formatDateTime(item.ngayRaDe || ""))}</div>
          <div>Thi: ${esc(formatDateTime(item.ngayThi || item.ngay || ""))}</div>
          ${lockNote}
        </td>
	<td>${
  	item.examForm === "oral"
    ? "Vấn đáp"
    : item.examForm === "essay"
      ? "Tự luận"
      : item.examType === "mixed"
        ? "Tổng hợp"
        : "Trắc nghiệm"
	}</td>
	<td>${
  item.examForm === "oral"
    ? `Vấn đáp: ${Number(item.diemTL || 0)} điểm`
    : `TN ${Number(item.diemTN || 0)} / TL ${Number(item.diemTL || 0)}`
}</td>
        <td>
          <span class="kt-status ${item.opened ? "is-open" : "is-closed"}">
            ${item.opened ? "Đang mở" : "Đang khóa"}
          </span>
          ${locked ? '<small class="kt-auto-lock-note">Khóa thao tác</small>' : ""}
        </td>
        <td class="kt-actions">
          <button type="button" class="bg-btn kt-preview" data-id="${esc(id)}">Xem trước</button>
          <button type="button" class="bg-btn kt-edit" data-id="${esc(id)}" ${disabled}>Sửa</button>
          <button type="button" class="bg-btn kt-toggle" data-id="${esc(id)}" data-open="${item.opened ? "1" : "0"}" ${disabled}>
            ${item.opened ? "Khóa đề" : "Mở đề"}
          </button>
          <button type="button" class="bg-btn kt-delete" data-id="${esc(id)}" ${disabled}>Xóa</button>
        </td>
      </tr>`;
    }).join("") || `<tr><td colspan="10">${rows.length ? "Không có đề thi phù hợp với bộ lọc." : "Chưa có đề thi."}</td></tr>`;
  }

  listen($("#ktList"), "click", async event => {
    const button = event.target.closest("button[data-id]");
    if (!button) return;

    const { id } = button.dataset;

    if (button.classList.contains("kt-edit")) return onEdit(id);
    if (button.classList.contains("kt-preview")) return onPreview(id);
    if (button.classList.contains("kt-toggle")) {
      return onToggle(id, button.dataset.open !== "1");
    }

    if (button.classList.contains("kt-delete")) {
      if (!confirm("Xóa đề thi này và dữ liệu đáp án liên quan? Hành động không thể hoàn tác.")) return;

      try {
        const result = await deleteTeacherExam(uid, id);
        const deletedCount = Number(result?.deletedMediaFiles || 0);
        const sharedCount = Number(result?.preservedSharedMediaFiles || 0);
        const note = sharedCount
          ? ` Đã xóa ${deletedCount} tệp media; giữ lại ${sharedCount} tệp đang được đề khác dùng.`
          : ` Đã dọn ${deletedCount} tệp media trên Google Drive.`;
        toast(`Đã xóa đề thi.${note}`);
        await refresh();
      } catch (error) {
        console.error("Xóa đề thi lỗi:", error);
        toast(error.message || "Không thể xóa đề thi.", true);
      }
    }
  });

  return { render };
}