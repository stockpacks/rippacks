/* Minimal static server so the app runs over http://localhost (MetaMask will NOT
   inject window.ethereum into file:// pages — this is why "connect wallet" said
   no EVM wallet). Run: node serve.mjs  →  http://127.0.0.1:8080 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "frontend");
const PORT = 8080;
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".webp": "image/webp", ".mp4": "video/mp4", ".webm": "video/webm",
  ".ico": "image/x-icon", ".woff2": "font/woff2",
};

http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || "/").split("?")[0]);
  if (p === "/") p = "/index.html";
  const full = path.join(ROOT, path.normalize(p).replace(/^([.\\/])+/, ""));
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("404 not found");
  }
  const st = fs.statSync(full);
  const type = MIME[path.extname(full).toLowerCase()] || "application/octet-stream";
  const range = req.headers.range;
  // HTTP Range support — REQUIRED for reliable <video> streaming (Chrome requests 206 chunks)
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [s, e] = range.replace("bytes=", "").split("-");
    const start = s ? parseInt(s, 10) : 0;
    const end = e ? parseInt(e, 10) : st.size - 1;
    if (start >= st.size || end >= st.size || start > end) { res.writeHead(416, { "Content-Range": `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Accept-Ranges": "bytes", "Content-Length": end - start + 1, "Cache-Control": "no-cache" });
    return fs.createReadStream(full, { start, end }).pipe(res);
  }
  res.writeHead(200, { "Content-Type": type, "Content-Length": st.size, "Accept-Ranges": "bytes", "Cache-Control": "no-cache" });
  fs.createReadStream(full).pipe(res);
}).listen(PORT, "127.0.0.1", () => {
  console.log(`PACKS running → http://127.0.0.1:${PORT}  (open this in Chrome so MetaMask injects)`);
});
