// Copies the ONNX Runtime files (used to run the background-removal model
// in the browser) from node_modules into public/ort, so the app serves them
// itself instead of downloading them from another website.
// Runs automatically after `npm install` (see "postinstall" in package.json).
import { cpSync, mkdirSync } from "node:fs";

const files = ["ort.wasm.min.js", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];
mkdirSync("public/ort", { recursive: true });
for (const file of files) {
  cpSync(`node_modules/onnxruntime-web/dist/${file}`, `public/ort/${file}`);
}
console.log("Copied ONNX Runtime files to public/ort");
