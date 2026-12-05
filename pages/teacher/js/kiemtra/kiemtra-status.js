import { setExamOpen, setAllExamsOpen } from "./kiemtra-data.js";

export function createExamStatus({ uid, getExams, refresh, toast }) {
  async function setOne(id, opened) {
    try {
      await setExamOpen(uid, id, opened);
      toast(opened ? "Đã mở đề thi cho học sinh." : "Đã khóa đề thi.");
      await refresh();
    } catch (error) {
      console.error("Cập nhật trạng thái đề thi lỗi:", error);
      toast(error.message || "Không thể cập nhật trạng thái. Có thể Firebase Rules chưa cấp quyền cho examPublic/examOpenIndex.", true);
    }
  }
  async function setAll(opened) {
    const exams = getExams();
    if (!Object.keys(exams).length) return toast("Danh sách đề thi đang trống.", true);
    const verb = opened ? "MỞ" : "KHÓA";
    if (!confirm(`${verb} toàn bộ ${Object.keys(exams).length} đề thi?`)) return;
    try {
      await setAllExamsOpen(uid, exams, opened);
      toast(opened ? "Đã mở toàn bộ đề thi." : "Đã khóa toàn bộ đề thi.");
      await refresh();
    } catch (error) {
      console.error("Cập nhật hàng loạt lỗi:", error);
      toast(error.message || "Không thể cập nhật hàng loạt. Kiểm tra Firebase Rules.", true);
    }
  }
  return { setOne, setAll };
}
