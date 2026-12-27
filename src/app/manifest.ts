import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "EduCRM", short_name: "EduCRM", start_url: "/desk", display: "standalone", background_color: "#F2F5F3", theme_color: "#17594A",
    icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
  };
}
