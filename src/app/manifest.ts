import type { MetadataRoute } from "next";
import { APP_NAME, APP_TAGLINE } from "@/lib/config/app";

/**
 * Makes Whitespace installable ("Add to Home Screen"). iPhone needs this for
 * notifications. On Android, the installed app also shows up in the share
 * menu (share_target) and has long-press shortcuts on its icon.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: APP_TAGLINE,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0b0e14",
    theme_color: "#0b0e14",
    shortcuts: [
      { name: "Snap to plan", short_name: "Snap", description: "Photo of a syllabus or flyer → plans", url: "/capture?camera=1", icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }] },
      { name: "Quick add", short_name: "Add", description: "Type or paste anything to plan", url: "/capture", icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }] },
      { name: "Today", short_name: "Today", url: "/", icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }] },
    ],
    share_target: {
      action: "/api/capture/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [{ name: "file", accept: ["image/*", "application/pdf"] }],
      },
    },
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
