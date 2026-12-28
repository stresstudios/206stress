import type { MetadataRoute } from "next";

const base = (process.env.APP_URL || "https://madebystress.com").replace(/\/$/, "");

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/book"],
      disallow: ["/api/", "/admin", "/dashboard", "/account", "/pay/", "/auth/", "/login"],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}
