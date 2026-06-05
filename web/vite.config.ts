import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// No dev compression: on localhost the loopback transfer of the pre-built JSON
// is faster raw than the CPU cost of compressing it (the 41 MB opponent file
// serves in ~0.25s raw vs ~0.8s gzipped). Production hosts (Vercel / Cloudflare)
// serve their own cached Brotli/gzip, so the deployed app is compressed anyway.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
});
