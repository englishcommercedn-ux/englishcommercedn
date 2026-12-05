// Shared, behavior-preserving media helpers used by the lesson and assignment editors.

export function getDocumentEmbed(url) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();

      if (host === "drive.google.com" || host.endsWith(".drive.google.com")) {
        const match = parsed.pathname.match(/\/file\/d\/([^/]+)/);

        if (match) {
          const id = encodeURIComponent(match[1]);
          return {
            type: "Google Drive",
            src: `https://drive.google.com/file/d/${id}/preview`
          };
        }
      }

      if (host === "docs.google.com") {
        const match = parsed.pathname.match(/\/presentation\/d\/([^/]+)/);

        if (match) {
          return {
            type: "Google Slides",
            src: `https://docs.google.com/presentation/d/${encodeURIComponent(match[1])}/embed`
          };
        }
      }

      if (
        host.includes("fliphtml5.com") ||
        host.includes("flipbookpdf.net")
      ) {
        return { type: "FlipHTML5", src: parsed.href };
      }

      if (/\.(pptx|ppt)(?:$|\?)/i.test(parsed.href)) {
        return {
          type: "PPTX",
          src: `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(parsed.href)}`
        };
      }

      return { type: "HTML", src: parsed.href };
    } catch {
      return null;
    }
  }

export function getDriveAudioPreviewUrl(url) {
  if (!url) return "";

  const match = url.match(/drive\.google\.com\/file\/d\/([^/]+)/);

  if (match) {
    return `https://drive.google.com/file/d/${match[1]}/preview`;
  }

  return "";
}

export function getYoutubeEmbed(url) {
    try {
      const parsed = new URL(url);
      let id = "";

      if (parsed.hostname.includes("youtu.be")) {
        id = parsed.pathname.split("/").filter(Boolean)[0] || "";
      } else if (parsed.hostname.includes("youtube.com")) {
        id = parsed.searchParams.get("v") || "";

        if (!id && parsed.pathname.startsWith("/embed/")) {
          id = parsed.pathname.split("/")[2] || "";
        }

        if (!id && parsed.pathname.startsWith("/shorts/")) {
          id = parsed.pathname.split("/")[2] || "";
        }
      }

      return id ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}` : "";
    } catch {
      return "";
    }
  }

export function safeHttpURL(value) {
    try {
      const url = new URL(value, window.location.href);
      return ["http:", "https:"].includes(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  }

export function closeMediaPreview(previewModal) {
    previewModal.hidden = true;
    document.body.classList.remove("bg-preview-open");
}
