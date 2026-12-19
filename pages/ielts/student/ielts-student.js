export function initIeltsStudent(root) {
  if (!root) return () => {};
  root.dataset.ieltsInitialized = "true";
  return () => { delete root.dataset.ieltsInitialized; };
}
