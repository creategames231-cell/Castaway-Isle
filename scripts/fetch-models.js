// Downloads the 3D model files from the live hosted copy of the game into
// public/models/. These are binary assets (~32MB total) that ship separately
// from the code. Run once after `npm install`, before `npm start`.
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = "https://castaway-isle.higgsfield.app/models/";
const FILES = ["castaway.glb", "castaway2.glb", "creature.glb", "tree.glb", "pillar.glb"];
const OUT_DIR = path.join(__dirname, "..", "public", "models");

fs.mkdirSync(OUT_DIR, { recursive: true });

function download(file) {
  return new Promise((resolve, reject) => {
    const dest = path.join(OUT_DIR, file);
    const req = https.get(BASE + file, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(file + ": HTTP " + res.statusCode));
        return;
      }
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      out.on("finish", () => out.close(() => resolve(file)));
    });
    req.on("error", reject);
  });
}

(async () => {
  console.log("Fetching 3D models from the live site into public/models/ ...");
  for (const file of FILES) {
    try {
      await download(file);
      console.log("  ✓ " + file);
    } catch (err) {
      console.error("  ✗ " + file + " — " + err.message);
      console.error("    You can also just open https://castaway-isle.higgsfield.app/models/" + file);
      console.error("    in a browser and save it manually into public/models/" + file);
    }
  }
  console.log("Done.");
})();
