import { cleanHTML, plainText, validHttpsList } from "./kiemtra-utils.js";
import { parseExamHTML, validateParsedExam, restoreAnswerMarks } from "./kiemtra-parser.js";

export function createExamForm({ $, editor, catalogs, toast }) {
  function read() {
    const examType = $("#ktExamType").value;
    const diemTN = Number($("#ktDiemTN").value || 0);
    const essays = examType === "mixed" ? editor.getEssays() : [];
    const diemTL = essays.reduce((sum, item) => sum + Number(item.score || 0), 0);
    const ngayRaDe = $("#ktNgayRaDe").value;
    const ngayThi = $("#ktNgayThi").value;
    const thoiLuong = Number($("#ktThoiLuong").value || 0);
    const endDate = new Date(ngayThi);
    if (ngayThi && Number.isFinite(thoiLuong) && thoiLuong > 0) endDate.setMinutes(endDate.getMinutes() + thoiLuong);
    const ngayKetThuc = ngayThi && !Number.isNaN(endDate.getTime())
      ? `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, "0")}-${String(endDate.getDate()).padStart(2, "0")}T${String(endDate.getHours()).padStart(2, "0")}:${String(endDate.getMinutes()).padStart(2, "0")}`
      : "";
    const rawHTML = cleanHTML($("#ktNoiDung").innerHTML, {
      preserveDriveMedia: true
    });
    const parsed = validateParsedExam(parseExamHTML(rawHTML), diemTN);

    if (!$("#ktMonHoc").value || !$("#ktLop").value) throw new Error("Vui lòng chọn môn học và lớp.");
    if (!$("#ktMaDe").value.trim()) throw new Error("Vui lòng nhập mã đề.");
    if (!ngayRaDe) throw new Error("Vui lòng chọn ngày ra đề.");
    if (!ngayThi) throw new Error("Vui lòng chọn ngày/giờ thi.");
    if (!Number.isFinite(thoiLuong) || thoiLuong <= 0) throw new Error("Thời lượng thi phải lớn hơn 0 phút.");
    if (!Number.isFinite(diemTN) || diemTN < 0) throw new Error("Tổng điểm trắc nghiệm không hợp lệ.");
 if (examType === "mixed" && !essays.length && diemTL > 0) {
  throw new Error("Có tổng điểm tự luận nhưng chưa nhập nội dung câu tự luận.");
}

if (
  examType === "mixed" &&
  essays.some(x => !Number.isFinite(Number(x.score)) || Number(x.score) <= 0)
) {
  throw new Error("Mỗi câu tự luận phải có điểm tối đa lớn hơn 0.");
}

if (
  examType === "mixed" &&
  essays.length > 0 &&
  (!Number.isFinite(diemTL) || diemTL <= 0)
) {
  throw new Error("Tổng điểm tự luận phải lớn hơn 0.");
}
    if (diemTN + diemTL <= 0) throw new Error("Tổng điểm đề thi phải lớn hơn 0.");
    if (diemTN > 0 && Object.keys(parsed.answerKey).length !== parsed.questionCount) throw new Error("Số câu có đáp án đúng chưa khớp. Kiểm tra lại dấu *.");

    const media = {
      mp3: validHttpsList($("#ktMp3List").value, "MP3"),
      mp4: validHttpsList($("#ktMp4List").value, "MP4"),
      youtube: validHttpsList($("#ktYoutubeList").value, "YouTube")
    };
    return {
      exam: {
        monhoc: $("#ktMonHoc").value,
        monhoc_name: catalogs.subjects[$("#ktMonHoc").value] || "",
        lop: $("#ktLop").value,
        lop_name: catalogs.classes[$("#ktLop").value] || "",
        kythi: $("#ktKyThi").value,
        kythi_name: catalogs.terms[$("#ktKyThi").value] || "",
        maDe: $("#ktMaDe").value.trim(),
        ngayRaDe,
        ngayThi,
        ngayKetThuc,
        ngay: ngayThi,
        examType,
        diemTN,
        diemTL,
        soCauTN: parsed.questionCount,
        diemMoiCauTN: parsed.questionCount ? diemTN / parsed.questionCount : 0,
        thoiLuong,
        media,
        noidungNguon: parsed.sourceHTML,
        noidung: parsed.studentHTML,
        essays,
        updated_at: Date.now()
      },
      answerKey: parsed.answerKey
    };
  }

  function fill(item) {
    $("#ktId").value = item.id || "";
    $("#ktMonHoc").value = item.monhoc || "";
    $("#ktLop").value = item.lop || "";
    $("#ktKyThi").value = item.kythi || "";
    $("#ktMaDe").value = item.maDe || "";
    $("#ktNgayRaDe").value = item.ngayRaDe || "";
    $("#ktNgayThi").value = item.ngayThi || item.ngay || "";
    $("#ktExamType").value = item.examType || "multiple_choice";
    $("#ktDiemTN").value = item.diemTN ?? 10;
    $("#ktThoiLuong").value = item.thoiLuong || "";
    $("#ktMp3List").value = (item.media?.mp3 || []).join("\n");
    $("#ktMp4List").value = (item.media?.mp4 || []).join("\n");
    $("#ktYoutubeList").value = (item.media?.youtube || []).join("\n");
    $("#ktNoiDung").innerHTML = cleanHTML(
      item.noidungNguon || restoreAnswerMarks(item.noidung || "", item.answerKey || {}),
      { preserveDriveMedia: true }
    );

    editor.setEssays(item.essays || []);

    editor.resolveDriveImages($("#ktNoiDung"));
    updateTypeUI();
  }

  function reset() {
    $("#ktId").value = "";
    ["#ktMonHoc", "#ktLop", "#ktKyThi"].forEach(s => $(s).value = "");
    $("#ktMaDe").value = "";
    $("#ktNgayRaDe").value = "";
    $("#ktNgayThi").value = "";
    $("#ktExamType").value = "multiple_choice";
    $("#ktDiemTN").value = 10;
    $("#ktThoiLuong").value = "";
    ["#ktMp3List", "#ktMp4List", "#ktYoutubeList"].forEach(s => $(s).value = "");
    $("#ktNoiDung").innerHTML = "";
    editor.setEssays([]);
    updateTypeUI();
  }

  function updateEndTime() {
    const start = $("#ktNgayThi").value;
    const minutes = Number($("#ktThoiLuong").value || 0);
    const output = $("#ktKetThucDuKien");
    if (!output) return;
    if (!start || minutes <= 0) { output.textContent = "Chưa xác định"; return; }
    const date = new Date(start);
    if (Number.isNaN(date.getTime())) { output.textContent = "Chưa xác định"; return; }
    date.setMinutes(date.getMinutes() + minutes);
    output.textContent = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(date);
  }

  function updateTypeUI() {
    const mixed = $("#ktExamType").value === "mixed";
    $("#ktTuLuanPanel").hidden = !mixed;
    $("#ktDiemTLDisplay").hidden = !mixed;
    const total = editor.getEssays().reduce((sum, x) => sum + x.score, 0);
    $("#ktEssayTotal").textContent = total.toFixed(2).replace(/\.00$/, "");
    updateEndTime();
  }

  return { read, fill, reset, updateTypeUI, updateEndTime };
}
