// Shared helpers for the teacher essay and oral exam editors.
// Dependencies are injected so each editor retains its own Firebase and DOM scope.
export function createExamEditorHelpers({
  auth,
  db,
  ref,
  get,
  esc,
  catalogs,
  $,
  getSavedRange,
  setSavedRange
}) {
  async function waitForUser() {
    if (auth.currentUser) return auth.currentUser;
    const { onAuthStateChanged } = await import("https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js");
    return new Promise(resolve => {
      let off = () => {};
      off = onAuthStateChanged(auth, user => { off(); resolve(user); }, () => { off(); resolve(null); });
    });
  }

  async function loadCatalog(path, select, placeholder) {
    const snap = await get(ref(db, path));
    const data = snap.exists() ? snap.val() || {} : {};
    const rows = Object.entries(data).map(([id, value]) => ({
      id,
      name: typeof value === "string" ? value : (value?.name || value?.ten || value?.title || value?.tenMon || id)
    })).sort((a, b) => a.name.localeCompare(b.name, "vi"));
    select.innerHTML = `<option value="">${esc(placeholder)}</option>` + rows.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
    return Object.fromEntries(rows.map(x => [x.id, x.name]));
  }

  async function loadCatalogs() {
    catalogs.subjects = await loadCatalog("catalog/monhoc", $("#ktMonHoc"), "-- Chọn môn học --");
    catalogs.classes = await loadCatalog("catalog/lop", $("#ktLop"), "-- Chọn lớp --");
    for (const path of ["catalog/kythi", "config/danh_muc/kythi", "catalog/danh_muc/kythi"]) {
      try {
        catalogs.terms = await loadCatalog(path, $("#ktKyThi"), "-- Chọn kỳ thi --");
        if (Object.keys(catalogs.terms).length) break;
      } catch (error) { console.warn(`Không tải được ${path}`, error); }
    }
  }

  function rememberSelection(target) {
    const selection = window.getSelection();
    if (selection?.rangeCount && target.contains(selection.anchorNode)) {
      setSavedRange(selection.getRangeAt(0).cloneRange());
    }
  }

  function restoreSelection(target) {
    target.focus();
    const savedRange = getSavedRange();
    if (!savedRange) return;
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(savedRange);
  }

  function updateEndTime() {
    const start = $("#ktNgayThi").value;
    const minutes = Number($("#ktThoiLuong").value || 0);
    if (!start || minutes <= 0) { $("#ktKetThucDuKien").textContent = "Chưa xác định"; return; }
    const date = new Date(start);
    if (Number.isNaN(date.getTime())) { $("#ktKetThucDuKien").textContent = "Chưa xác định"; return; }
    date.setMinutes(date.getMinutes() + minutes);
    $("#ktKetThucDuKien").textContent = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" }).format(date);
  }

  return {
    waitForUser,
    loadCatalogs,
    rememberSelection,
    restoreSelection,
    updateEndTime
  };
}
