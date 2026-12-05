import { loadTeacherExam } from "./kiemtra-data.js";
import { esc, cleanHTML } from "./kiemtra-utils.js";

export function createExamPreview({ uid, $, listen, toast, editor }) {
  const modal = $("#ktPreviewModal");
  const content = $("#ktPreviewContent");
  function close() { modal.hidden = true; content.innerHTML = ""; }
  listen($("#ktPreviewClose"), "click", close);
  listen(modal, "click", event => { if (event.target === modal) close(); });
  function renderMedia(media) {
    const groups = [
      ["Tệp nghe MP3", media.mp3 || []],
      ["Video MP4", media.mp4 || []],
      ["Video tham khảo", media.youtube || []]
    ].filter(([, links]) => links.length);
    if (!groups.length) return "";
    return `<section class="kt-preview-media">${groups.map(([label, links]) => `<div><strong>${label}</strong><ul>${links.map((url, i) => `<li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Mở ${label} ${i + 1}</a></li>`).join("")}</ul></div>`).join("")}</section>`;
  }
  async function open(id) {
    try {
      const exam = await loadTeacherExam(uid, id);
      if (!exam) throw new Error("Không tìm thấy đề thi.");
      content.innerHTML = `
        <div class="kt-preview-paper">
          <header><h2>${esc(exam.kythi_name || "Đề kiểm tra")}</h2>
            <p>Môn: ${esc(exam.monhoc_name || "")} · Lớp: ${esc(exam.lop_name || "")}</p>
            <p>Mã đề: ${esc(exam.maDe || "")} · Thời lượng: ${Number(exam.thoiLuong || 0)} phút</p>
          </header>
          <section class="kt-preview-body">${cleanHTML(exam.noidung || "", { preserveDriveMedia: true })}</section>
          ${renderMedia(exam.media || {})}
          ${(exam.essays || []).map((essay, i) => {
            const contentHTML = typeof essay === "string" ? essay : (essay.content || "");
            const score = typeof essay === "string" ? 0 : Number(essay.score || 0);
	return `<section class="kt-preview-essay"><h3>Câu tự luận ${i + 1}${score > 0 ? ` <small>(${score} điểm)</small>` : ""}</h3>${cleanHTML(contentHTML, { preserveDriveMedia: true })}</section>`;
          }).join("")}
        </div>`;
      modal.hidden = false;
      await editor?.resolveDriveImages(content);
    } catch (error) { toast(error.message || "Không thể xem trước đề.", true); }
  }
  return { open, close };
}
