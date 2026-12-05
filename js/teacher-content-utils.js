// Shared pure helpers for teacher content and topic views.

export function normalizeMedia(value) {
    if (!value) return [];

    return (Array.isArray(value) ? value : [value])
        .filter(item => typeof item === "string" && item.trim())
        .map(item => item.trim());
}

export function getDrivePreviewUrl(url) {
    try {
        const parsed = new URL(url);

        if (!parsed.hostname.includes("drive.google.com")) {
            return url;
        }

        const match = parsed.pathname.match(/\/file\/d\/([^/]+)/);
        const id = match?.[1] || parsed.searchParams.get("id");

        return id
            ? `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`
            : url;
    } catch {
        return url;
    }
}

export function isDirectMedia(url, extension) {
    try {
        return new URL(url).pathname.toLowerCase().endsWith(extension);
    } catch {
        return false;
    }
}

export function getYouTubeEmbedUrl(url) {
    try {
        const parsed = new URL(url);

        let videoId = "";

        if (parsed.hostname.includes("youtu.be")) {
            videoId = parsed.pathname.slice(1);
        } else if (parsed.hostname.includes("youtube.com")) {
            videoId = parsed.searchParams.get("v") || "";

            if (!videoId && parsed.pathname.startsWith("/embed/")) {
                videoId = parsed.pathname.split("/")[2] || "";
            }
        }

        return videoId
            ? `https://www.youtube.com/embed/${encodeURIComponent(videoId)}`
            : url;
    } catch {
        return url;
    }
}
