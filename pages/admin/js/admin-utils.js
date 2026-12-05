// Shared pure helpers for Admin modules.

export function isValidLink(value) {
    if (!value) return true;

    try {
        const url = new URL(value);
        return ["http:", "https:"].includes(url.protocol);
    } catch {
        return false;
    }
}

export function setAdminMessage(messageElement, text, type = "error") {
    messageElement.textContent = text;
    messageElement.className = `catalog-message ${type}`;
}
