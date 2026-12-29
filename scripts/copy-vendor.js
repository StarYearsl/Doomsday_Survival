import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = path.join(root, "node_modules", "three", "build");
const destDir = path.join(root, "public", "vendor");
const files = ["three.module.js", "three.core.js"];

if (!fs.existsSync(path.join(buildDir, "three.module.js"))) {
  console.warn("three.module.js not found, skip vendor copy");
  process.exit(0);
}

fs.mkdirSync(destDir, { recursive: true });
for (const file of files) {
  fs.copyFileSync(path.join(buildDir, file), path.join(destDir, file));
}
console.log("copied three vendor files to public/vendor");
