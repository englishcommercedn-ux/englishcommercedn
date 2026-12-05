// Các tiện ích thuần dùng chung trong khu vực sinh viên.

export function formatDate(value) {
    if (!value) return "—";
    const date = typeof value === "number" ? new Date(value) : new Date(String(value));
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("vi-VN");
}
