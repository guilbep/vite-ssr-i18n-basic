// asset-processor.js
import { join, dirname, basename, extname, relative, resolve, sep } from "path";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  copyFileSync,
  readdirSync,
  statSync,
  rmSync,
  unlinkSync,
} from "fs";
import { parse } from "path";
import { availableParallelism } from "os";
import { contentKey, writeCacheFile } from "./cache.js";
import { generateHash } from "./locale-utils.js";
import { listFiles } from "./files.js";
import { minifyCss, minifyJs } from "./minify-assets.js";

// Image file extensions supported for optimization
export const OPTIMIZABLE_IMAGE_EXTENSIONS = [
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".avif",
];

// Image file extensions that can be converted to WebP
const WEBP_CONVERTIBLE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".avif"];

// Image file extensions that are recompressed
const ENCODED_EXTENSIONS = [...WEBP_CONVERTIBLE_EXTENSIONS, ".webp"];

/**
 * AssetProcessor - Processes the files under <srcDir>/assets
 * - Images are encoded in parallel, and kept between builds in Vite's cache
 * - CSS/JS minification and cache-busting hashes in production
 * - Image optimization with WebP generation via sharp (in production)
 * - Copies/optimizes public assets incrementally too
 */
export class AssetProcessor {
  constructor(options = {}) {
    this.srcDir = options.srcDir || "src";
    this.outputDir = options.outputDir || "dist";
    this.copyPublic = options.copyPublic !== false;
    this.isProduction = false;
    this.assetHashes = {};
    this.manifest = {};
    this.imageCacheDir = null; // Set by the plugin, in Vite's cache directory
  }

  setProduction(isProduction) {
    this.isProduction = isProduction;
  }

  getAssetHashes() {
    return this.assetHashes;
  }
  getManifest() {
    return this.manifest;
  }

  // Paths of the files in <srcDir>/assets/<folder>, at any depth
  #assetFiles(folder, extensions) {
    const dir = join(this.srcDir, "assets", folder);
    return listFiles(dir, extensions).map((rel) => join(dir, rel));
  }

  #saveManifest() {
    try {
      writeFileSync(
        join(this.outputDir, "asset-manifest.json"),
        JSON.stringify(this.manifest, null, 2),
      );
    } catch (error) {
      console.warn("Failed to save asset manifest:", error.message);
    }
  }

  // inside the class
  #toSafeKey(base) {
    // turn "landing-page", "landing_page", "landing page" → "landingPage"
    const camel = base.trim().replace(/[^a-zA-Z0-9]+(.)/g, (_, ch) => (ch ? ch.toUpperCase() : ""));
    const normalized = camel ? camel[0].toLowerCase() + camel.slice(1) : camel;
    // identifiers can't start with a digit; prefix with "_" if so
    return /^[a-zA-Z]/.test(normalized) ? normalized : `_${normalized}`;
  }

  // Requires: import { parse } from "path" (or node:path)
  // import { parse } from "node:path"
  #imageOutputsFor(fileName, hash, ext, imgDir, publicImgDir, withWebp) {
    const { name } = parse(fileName);
    const extLower = ext.toLowerCase();

    // Logical/physical PUBLIC urls (for templates)
    const mainLogical = `${publicImgDir}/${fileName}`;
    const mainPhysical = this.isProduction
      ? `${publicImgDir}/${name}.${hash}${extLower}`
      : mainLogical;

    // Register main asset
    this.manifest[mainLogical] = mainPhysical;

    // Optional webp sibling (for png/jpg/jpeg/avif)
    let webpPhysical = null;
    const hasOwnWebp = this.imageNames.has(`${name}.webp`); // made by hand: use that
    if (withWebp && WEBP_CONVERTIBLE_EXTENSIONS.includes(extLower) && !hasOwnWebp) {
      const webpLogical = `${publicImgDir}/${name}.webp`;
      webpPhysical = this.isProduction ? `${publicImgDir}/${name}.${hash}.webp` : webpLogical;

      this.manifest[webpLogical] = webpPhysical;
    }

    // Still return file-system paths if you need them elsewhere
    const mainFs = this.isProduction
      ? `${imgDir}/${name}.${hash}${extLower}`
      : `${imgDir}/${fileName}`;

    const webpFs = webpPhysical
      ? this.isProduction
        ? `${imgDir}/${name}.${hash}.webp`
        : `${imgDir}/${name}.webp`
      : null;

    return {
      // FS paths (write/copy work)
      fs: { main: mainFs, webp: webpFs },
      // Public URLs (templating)
      url: { main: mainPhysical, webp: webpPhysical },
    };
  }

  // Remove old name.<hash>.<ext> siblings, but none that this build makes:
  // `logo.big.png` looks like a version of `logo.png`
  #pruneOldHashedFiles(dir, baseName, ext) {
    const prefix = `${baseName}.`;
    try {
      for (const f of readdirSync(dir)) {
        if (f.startsWith(prefix) && f.endsWith(ext) && !this.imageOutputs.has(f)) {
          try {
            unlinkSync(join(dir, f));
          } catch {}
        }
      }
    } catch {}
  }

  // ---------- Minifiers ----------
  async minifyCSS(cssContent) {
    return this.isProduction ? minifyCss(cssContent) : cssContent;
  }

  async minifyJS(jsContent, file = "script.js") {
    if (!this.isProduction) return jsContent;
    try {
      return await minifyJs(jsContent, file);
    } catch (error) {
      console.warn(`⚠️  ${file} is shipped unminified: ${error.message}`);
      return jsContent;
    }
  }

  // ---------- CSS Dependency Resolution ----------
  /**
   * Resolves CSS @import statements and returns all dependencies
   * @param {string} cssFilePath - Path to the CSS file
   * @param {Set} visited - Set of already visited files to prevent circular dependencies
   * @returns {Array} Array of resolved file paths
   */
  resolveCssDependencies(cssFilePath, visited = new Set()) {
    if (visited.has(cssFilePath)) {
      return []; // Prevent circular dependencies
    }

    visited.add(cssFilePath);
    const dependencies = [];

    try {
      const content = readFileSync(cssFilePath, "utf8");

      // Match @import statements
      const importRegex = /@import\s+(?:url\()?["'](.*?)(?:["']\)?);?/g;
      let match;

      while ((match = importRegex.exec(content)) !== null) {
        const importPath = match[1];

        // Skip external URLs and absolute paths
        if (importPath.startsWith("http") || importPath.startsWith("/")) {
          continue;
        }

        // Resolve relative path
        const resolvedPath = resolve(dirname(cssFilePath), importPath);

        // Recursively resolve dependencies
        const nestedDeps = this.resolveCssDependencies(resolvedPath, visited);
        dependencies.push(...nestedDeps);
      }
    } catch (error) {
      console.warn(`⚠️  Failed to resolve CSS dependencies for ${cssFilePath}:`, error.message);
    }

    dependencies.push(cssFilePath); // after its imports, as in a browser, to override them
    return dependencies;
  }

  /**
   * Reads and concatenates all CSS files in the dependency chain
   * @param {string} entryFilePath - Path to the entry CSS file
   * @returns {string} Concatenated CSS content
   */
  async concatenateCssDependencies(entryFilePath) {
    const dependencies = this.resolveCssDependencies(entryFilePath);
    let concatenatedContent = "";

    // Use a Set to avoid duplicate files
    const uniqueDependencies = [...new Set(dependencies)];

    for (const filePath of uniqueDependencies) {
      try {
        if (existsSync(filePath)) {
          const content = readFileSync(filePath, "utf8");
          // Remove @import statements since we're concatenating
          const cleanedContent = content.replace(/@import\s+(?:url\()?["'].*?(?:["']\)?);?/g, "");
          concatenatedContent += cleanedContent + "\n";
        }
      } catch (error) {
        console.warn(`⚠️  Failed to read CSS file ${filePath}:`, error.message);
      }
    }

    return concatenatedContent;
  }

  // ---------- Images ----------
  // sharp is an optional dependency: undefined, with a warning, when it is missing
  async loadSharp(imageCount) {
    try {
      return (await import("sharp")).default;
    } catch (error) {
      const reason =
        error.code === "ERR_MODULE_NOT_FOUND"
          ? "sharp is not installed: run `npm install --save-dev sharp`"
          : `sharp does not load: ${error.message}`;
      console.warn(
        `⚠️  ${imageCount} image(s) shipped as they are, without a WebP version. ${reason}`,
      );
      return undefined;
    }
  }

  // The files made from an image: the image itself, recompressed, and a WebP
  // version for the formats that get one. Encoding takes from 0.1 to several
  // seconds, so the results are kept in imageCacheDir.
  async optimizeImage(content, ext, sharp, withWebp) {
    if (!sharp || !ENCODED_EXTENSIONS.includes(ext)) return { main: content };

    const encoders = {
      ".png": (image) => image.png({ quality: 85, compressionLevel: 9, effort: 7 }),
      ".avif": (image) => image.avif({ quality: 75, effort: 6 }),
      ".webp": (image) => image.webp({ quality: 75, effort: 6, lossless: false }),
      ".jpg": (image) => image.jpeg({ quality: 85, progressive: true, mozjpeg: true }),
    };
    const encode = async (format) => {
      const encoder = encoders[format] ?? encoders[".jpg"];
      const key = contentKey(`${encoder}${JSON.stringify(sharp.versions)}${contentKey(content)}`);
      const cached = this.imageCacheDir && join(this.imageCacheDir, key);
      this.usedImages.add(key);
      if (cached && existsSync(cached)) return readFileSync(cached);
      const encoded = await encoder(sharp(content)).toBuffer();
      if (cached) writeCacheFile(cached, encoded);
      return encoded;
    };
    const [main, webp] = await Promise.all([encode(ext), withWebp ? encode(".webp") : undefined]);
    return { main, webp };
  }

  // Forget the cached images this build did not use
  #pruneImageCache() {
    if (!this.imageCacheDir || !existsSync(this.imageCacheDir)) return;
    for (const file of readdirSync(this.imageCacheDir)) {
      if (!this.usedImages.has(file)) rmSync(join(this.imageCacheDir, file), { force: true });
    }
  }

  // ---------- Public assets (incremental) ----------
  async copyPublicAssets() {
    const publicDir = "public";
    if (!existsSync(publicDir)) {
      console.warn("Public directory not found, skipping public assets copy");
      return;
    }

    const excludePatterns = ["site.webmanifest"];

    const shouldExclude = (relativePath) => excludePatterns.some((p) => relativePath.includes(p));

    const copyRecursively = async (sourceDir, targetDir, basePath = "") => {
      if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true });
      const items = readdirSync(sourceDir, { withFileTypes: true });

      for (const item of items) {
        const sourcePath = join(sourceDir, item.name);
        const targetPath = join(targetDir, item.name);
        const relativePath = join(basePath, item.name).replace(/\\/g, "/");

        if (item.isDirectory()) {
          await copyRecursively(sourcePath, targetPath, relativePath);
          continue;
        }
        if (!item.isFile() || shouldExclude(relativePath)) continue;

        // For public assets, we don't optimize images during build
        // fast copy only when needed
        const needCopy =
          !existsSync(targetPath) ||
          (existsSync(targetPath) && statSync(targetPath).mtimeMs < statSync(sourcePath).mtimeMs);
        if (needCopy) copyFileSync(sourcePath, targetPath);
        console.log(`  ✓ ${relativePath} → ${relativePath}${needCopy ? "" : " (unchanged)"}`);
      }
    };

    await copyRecursively(publicDir, this.outputDir);
  }

  // ---------- Pipeline ----------
  async processAssets() {
    if (this.copyPublic) {
      console.log("📁 Copying public directory...");
      await this.copyPublicAssets();
    }

    console.log("🎨 Processing styled assets...");
    // Ensure output directory exists
    if (!existsSync(this.outputDir)) {
      mkdirSync(this.outputDir, { recursive: true });
    }
    const assetsDir = join(this.outputDir, "assets");
    if (!existsSync(assetsDir)) mkdirSync(assetsDir, { recursive: true });

    this.assetHashes = {};

    await this.processCSSFiles(assetsDir);
    await this.processJSFiles(assetsDir);
    await this.processImages(assetsDir);
    await this.processMarkdown(assetsDir);

    this.#saveManifest();
  }

  // ---------- CSS ----------
  async processCSSFiles(assetsDir) {
    const cssDir = join(assetsDir, "styles");
    if (!existsSync(cssDir)) mkdirSync(cssDir, { recursive: true });

    const cssFiles = this.#assetFiles("css", [".css"]);
    if (cssFiles.length === 0) {
      console.log(`  ℹ️  No CSS files found in assets/css`);
      return;
    }

    // Define core CSS files that should be excluded from individual processing
    // These are bundled in core.css
    // TODO: Make this configurable if needed, or detect automatically via convention?
    // to be honest for instance components/navbar.css imports tokens, utilities, layout...
    // should be excluded too since they are already in navbar.css imported

    const coreCssFiles = [
      "00-reset.css",
      "01-tokens.css",
      "02-layout.css",
      "03-utilities.css",
      "04-components.css",
    ];

    // Calculate base path for preserving directory structure
    const cssBasePath = join(this.srcDir, "assets", "css");

    // Process each CSS file individually with dependency resolution
    for (const filePath of cssFiles) {
      const fileName = basename(filePath);

      // Skip core CSS files as they're already bundled in core.css
      if (coreCssFiles.includes(fileName)) {
        continue;
      }

      if (!existsSync(filePath)) continue;
      try {
        // Preserve directory structure by calculating relative path
        const relativePath = relative(cssBasePath, filePath).replaceAll(sep, "/");
        const dirName = dirname(relativePath);

        // Concatenate CSS with its dependencies
        const concatenatedContent = await this.concatenateCssDependencies(filePath);
        const processedContent = await this.minifyCSS(concatenatedContent);

        // Generate hash based on the concatenated content
        const hash = generateHash(processedContent);

        const outputFileName = this.isProduction
          ? fileName.replace(".css", `.${hash}.css`)
          : fileName;

        // Preserve directory structure in output
        const outputDir = join(cssDir, dirName);
        if (!existsSync(outputDir)) {
          mkdirSync(outputDir, { recursive: true });
        }

        // Clean up the directory name to avoid leading dots
        const cleanDirName = dirName === "." ? "" : dirName;
        this.manifest[`/assets/styles/${relativePath}`] =
          `/assets/styles/${cleanDirName ? cleanDirName + "/" : ""}${outputFileName}`;

        writeFileSync(join(outputDir, outputFileName), processedContent);

        if (this.isProduction) {
          const savings = (
            ((concatenatedContent.length - processedContent.length) / concatenatedContent.length) *
            100
          ).toFixed(1);
          console.log(
            `  🎨 ${relativePath} → assets/styles/${dirName ? dirName + "/" : ""}${outputFileName} (${concatenatedContent.length}B → ${processedContent.length}B, -${savings}%)`,
          );
        } else {
          console.log(
            `  ✓ ${relativePath} → assets/styles/${dirName ? dirName + "/" : ""}${outputFileName}`,
          );
        }
      } catch (error) {
        console.warn(`⚠️  Failed to process CSS file ${filePath}:`, error.message);
        continue;
      }
    }
  }

  // ---------- JS ----------
  async processJSFiles(assetsDir) {
    const jsDir = join(assetsDir, "js");
    if (!existsSync(jsDir)) mkdirSync(jsDir, { recursive: true });

    const jsFiles = this.#assetFiles("js", [".js"]);
    if (jsFiles.length === 0) {
      console.log(`  ℹ️  No JS files found in assets/js`);
      return;
    }

    // Calculate base path for preserving directory structure
    const jsBasePath = join(this.srcDir, "assets", "js");

    for (const jsPath of jsFiles) {
      if (!existsSync(jsPath)) continue;

      // Preserve directory structure by calculating relative path
      const relativePath = relative(jsBasePath, jsPath).replaceAll(sep, "/");
      const fileName = basename(jsPath);
      const dirName = dirname(relativePath);
      const content = readFileSync(jsPath, "utf8");
      const minifiedContent = await this.minifyJS(content, jsPath);
      const hash = generateHash(minifiedContent);

      const fileBase = fileName.replace(/\.js$/i, "");
      const unsafeKey = `${fileBase}Hash`;
      const safeKey = `${this.#toSafeKey(fileBase)}Hash`;

      // expose both: original (may contain -) and safe camelCase
      this.assetHashes[unsafeKey] = hash;
      this.assetHashes[safeKey] = hash;

      const outputFileName = this.isProduction ? fileName.replace(".js", `.${hash}.js`) : fileName;

      // Preserve directory structure in output
      const outputDir = join(jsDir, dirName);
      if (!existsSync(outputDir)) {
        mkdirSync(outputDir, { recursive: true });
      }

      // Clean up the directory name to avoid leading dots
      const cleanDirName = dirName === "." ? "" : dirName;
      writeFileSync(join(outputDir, outputFileName), minifiedContent);
      this.manifest[`/assets/js/${relativePath}`] =
        `/assets/js/${cleanDirName ? cleanDirName + "/" : ""}${outputFileName}`;
      if (this.isProduction) {
        const savings = (
          ((content.length - minifiedContent.length) / content.length) *
          100
        ).toFixed(1);
        console.log(
          `  ⚡ ${relativePath} → assets/js/${dirName ? dirName + "/" : ""}${outputFileName} (${content.length}B → ${minifiedContent.length}B, -${savings}%)`,
        );
      } else {
        console.log(
          `  ✓ ${relativePath} → assets/js/${dirName ? dirName + "/" : ""}${outputFileName}`,
        );
      }
    }
  }

  // ---------- Images (incremental, hashed in prod) ----------
  async processImages(assetsDir) {
    const imgDir = join(assetsDir, "images");
    if (!existsSync(imgDir)) mkdirSync(imgDir, { recursive: true });

    const imageFiles = this.#assetFiles("images", OPTIMIZABLE_IMAGE_EXTENSIONS);
    this.usedImages = new Set();
    this.imageNames = new Set(imageFiles.map((file) => basename(file)));
    this.imageOutputs = new Set(); // names of the files that this build makes
    if (imageFiles.length === 0) {
      console.log(`  ℹ️  No image files found in assets/images`);
      return;
    }

    const encoded = imageFiles.filter((file) => ENCODED_EXTENSIONS.includes(extname(file)));
    const sharp =
      this.isProduction && encoded.length > 0 ? await this.loadSharp(encoded.length) : undefined;
    // In development, the manifest lists the WebP version that a build makes
    const withWebp = !this.isProduction || Boolean(sharp);

    const jobs = [];
    for (const imagePath of imageFiles) {
      if (!existsSync(imagePath)) continue;

      const fileName = basename(imagePath);
      const content = readFileSync(imagePath);
      const hash = generateHash(content);
      const ext = extname(fileName);

      // template hashes
      const name = basename(fileName, ext);
      const unsafeKey = `${name}Hash`;
      const safeKey = `${this.#toSafeKey(name)}Hash`;

      this.assetHashes[unsafeKey] = hash;
      this.assetHashes[safeKey] = hash;
      if (fileName === "logo.svg") this.assetHashes.imgHash = hash;

      const publicImgDir = "/assets/images"; // public URL base
      const outputs = this.#imageOutputsFor(fileName, hash, ext, imgDir, publicImgDir, withWebp);
      for (const file of [outputs.fs.main, outputs.fs.webp]) {
        if (file) this.imageOutputs.add(basename(file));
      }

      if (!this.isProduction) {
        const needCopy =
          !existsSync(outputs.fs.main) ||
          (existsSync(outputs.fs.main) &&
            statSync(outputs.fs.main).mtimeMs < statSync(imagePath).mtimeMs);
        if (needCopy) {
          copyFileSync(imagePath, outputs.fs.main);
          console.log(`  ✓ ${fileName} → assets/images/${basename(outputs.fs.main)}`);
        } else {
          console.log(`  ↺ ${fileName} (unchanged)`);
        }
        continue;
      }

      jobs.push(async () => {
        let files = { main: content };
        let result = "copied";
        try {
          files = await this.optimizeImage(content, ext, sharp, Boolean(outputs.fs.webp));
          if (files.main !== content) {
            const change = (files.main.length / content.length - 1) * 100;
            result = `${content.length}B → ${files.main.length}B, ${change.toFixed(1)}%`;
          }
        } catch (error) {
          console.warn(`⚠️  Image optimization failed for ${imagePath}:`, error.message);
        }
        // Remove the outputs of earlier versions of the image
        this.#pruneOldHashedFiles(imgDir, name, ext);
        writeFileSync(outputs.fs.main, files.main);
        if (files.webp) {
          this.#pruneOldHashedFiles(imgDir, name, ".webp");
          writeFileSync(outputs.fs.webp, files.webp);
        }
        console.log(
          `  🖼️  ${fileName} → assets/images/${basename(outputs.fs.main)}${files.webp ? " + webp" : ""} (${result})`,
        );
      });
    }

    // sharp uses one thread per image: encode as many as there are cores
    const next = jobs.values();
    const worker = async () => {
      for (const job of next) await job();
    };
    await Promise.all(Array.from({ length: availableParallelism() }, worker));
    if (this.isProduction) this.#pruneImageCache();
  }

  // ---------- Markdown (no hashing in prod for now) ----------
  async processMarkdown(assetsDir) {
    const mdDir = join(assetsDir, "markdown");
    if (!existsSync(mdDir)) mkdirSync(mdDir, { recursive: true });

    const mdFiles = this.#assetFiles("markdown", [".md"]);
    if (mdFiles.length === 0) {
      console.log(`  ℹ️  No markdown files found in assets/markdown directory.`);
      return;
    }

    const markdownBasePath = join(this.srcDir, "assets", "markdown");

    for (const mdPath of mdFiles) {
      if (!existsSync(mdPath)) continue;

      const relativePath = relative(markdownBasePath, mdPath).replaceAll(sep, "/");
      const fileName = basename(mdPath);
      const dirName = dirname(relativePath);
      const content = readFileSync(mdPath, "utf8");
      const hash = generateHash(content);

      // Generate hashes for templates
      const name = basename(fileName, ".md");
      const unsafeKey = `${name}Hash`;
      const safeKey = `${this.#toSafeKey(name)}Hash`;

      this.assetHashes[unsafeKey] = hash;
      this.assetHashes[safeKey] = hash;

      const outputFileName = this.isProduction ? fileName.replace(".md", `.${hash}.md`) : fileName;

      // Preserve directory structure in output
      const outputDir = join(mdDir, dirName);
      if (!existsSync(outputDir)) {
        mkdirSync(outputDir, { recursive: true });
      }

      const outputPath = join(outputDir, outputFileName);

      // Clean up the directory name to avoid leading dots
      const cleanDirName = dirName === "." ? "" : dirName;

      const needCopy =
        !this.isProduction ||
        !existsSync(outputPath) ||
        (existsSync(outputPath) && statSync(outputPath).mtimeMs < statSync(mdPath).mtimeMs);

      if (needCopy) {
        copyFileSync(mdPath, outputPath);

        if (this.isProduction) {
          console.log(
            `  📝 ${relativePath} → assets/markdown/${cleanDirName ? cleanDirName + "/" : ""}${outputFileName}`,
          );
        } else {
          console.log(
            `  ✓ ${relativePath} → assets/markdown/${cleanDirName ? cleanDirName + "/" : ""}${outputFileName}`,
          );
        }
      } else {
        console.log(`  ↺ ${relativePath} (unchanged)`);
      }

      this.manifest[`/assets/markdown/${relativePath}`] =
        `/assets/markdown/${cleanDirName ? cleanDirName + "/" : ""}${outputFileName}`;
    }
  }
}
