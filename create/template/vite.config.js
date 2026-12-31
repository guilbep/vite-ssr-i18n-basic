import { defineConfig } from "vite";
import { createMultiLocalePlugin } from "vite-ssr-i18n-basic";

export default defineConfig({
  plugins: [
    createMultiLocalePlugin({
      locales: ["en", "fr"],
      defaultLocale: "en",
      localesMeta: { en: { name: "English" }, fr: { name: "Français" } },
      siteUrl: "https://example.com", // your site's address, for search engines
    }),
  ],
});
