import type { MetadataRoute } from "next";

const base = (process.env.APP_URL || "https://madebystress.com").replace(/\/$/, "");

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: base, changeFrequency: "monthly", priority: 1 },
    { url: `${base}/book`, changeFrequency: "weekly", priority: 0.9 },
  ];
}
