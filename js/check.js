const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const errors = [];

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === ".git" ? [] : walk(fullPath);
    return entry.name.endsWith(".html") ? [fullPath] : [];
  });
}

function hasTarget(rawTarget, sourceFile) {
  let target = rawTarget.split("#")[0].split("?")[0];
  if (!target) return true;
  if (/^(https?:|mailto:|tel:|data:)/i.test(target)) return true;
  try {
    target = decodeURIComponent(target);
  } catch (_) {
    errors.push(`${path.relative(ROOT, sourceFile)}: 无效的 URL 编码 ${rawTarget}`);
    return false;
  }

  const resolved = target.startsWith("/")
    ? path.join(ROOT, target.replace(/^\/+/, ""))
    : path.resolve(path.dirname(sourceFile), target);
  return fs.existsSync(resolved);
}

const htmlFiles = walk(ROOT);
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, "utf-8");
  const relative = path.relative(ROOT, file);

  if (!/<h1\b/i.test(html)) errors.push(`${relative}: 缺少 h1 标题`);
  if (/<!--POST_NEIGHBORS-->|\$\{neighbors\}/i.test(html)) {
    errors.push(`${relative}: 包含未替换的文章导航占位符`);
  }
  if (/<!--POST_RELATED-->|<!--POST_COMMENTS-->/i.test(html)) {
    errors.push(`${relative}: 包含未替换的相关推荐或评论占位符`);
  }

  const refs = [...html.matchAll(/(?:href|src)=["']([^"']+)["']/gi)];
  for (const match of refs) {
    if (!hasTarget(match[1], file)) {
      errors.push(`${relative}: 本地资源不存在 ${match[1]}`);
    }
  }
}

for (const required of ["index.html", "archive.html", "404.html", "sitemap.xml", "feed.xml", "robots.txt"]) {
  if (!fs.existsSync(path.join(ROOT, required))) errors.push(`缺少生成文件 ${required}`);
}

const mdFiles = fs.readdirSync(path.join(ROOT, "posts")).filter((name) => name.endsWith(".md"));
for (const mdName of mdFiles) {
  const baseName = mdName.replace(/\.md$/, "");
  const htmlPath = path.join(ROOT, "posts", baseName + ".html");
  if (!fs.existsSync(htmlPath)) errors.push(`缺少 Markdown 对应的 HTML: ${mdName}`);
}

if (errors.length) {
  console.error("站点检查失败：\n- " + errors.join("\n- "));
  process.exit(1);
}

console.log(`站点检查通过：${htmlFiles.length} 个 HTML 文件，${mdFiles.length} 篇文章`);
