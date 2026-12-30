const fs = require("fs");
const path = require("path");
const { marked } = require("marked");
const hljs = require("highlight.js");

const ROOT_DIR = path.join(__dirname, "..");
const POSTS_DIR = path.join(ROOT_DIR, "posts");
const IMAGES_DIR = path.join(POSTS_DIR, "images");

const SITE = {
  name: "博客",
  description: "记录技术学习与日常笔记的静态博客",
  baseUrl: "https://txdb-d.github.io",
};
let missingImages = [];

/* ------------------------------ 通用工具 ------------------------------ */

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatDate(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

// 把 Obsidian 图片语法 ![[images/x.png]] 统一成标准 Markdown 图片语法
function preprocessMarkdown(md) {
  return md.replace(/!\[\[([^\]]+?\.(?:png|jpe?g|gif|webp|svg|bmp))\]\]/gi, (match, src) => {
    const fileName = src.replace(/^.*\//, "");
    return "![" + fileName + "](images/" + fileName + ")";
  });
}

// 去掉行内 Markdown 标记，得到纯文本
function stripInline(text) {
  return String(text)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// 取正文第一个一级标题作为文章标题，没有则退回文件名
function extractTitle(md, fallbackTitle) {
  const match = md.match(/^#\s+(.+?)\s*$/m);
  return match ? stripInline(match[1]) || fallbackTitle : fallbackTitle;
}

// 去掉正文里的一级标题，避免与页面标题重复
function stripArticleTitle(md) {
  return md.replace(/^#\s+.*(?:\r?\n+|$)/m, "");
}

// 取正文前几段里最长的一段作为摘要
function extractDescription(md) {
  // 标题行不参与摘要，避免混入章节名
  const blocks = md.replace(/^#{1,6}\s+.*$/gm, "").split(/\n\s*\n/);
  const candidates = [];

  for (const block of blocks) {
    if (candidates.length >= 3) break;

    const text = block.trim();
    if (!text) continue;
    if (/^(#{1,6}\s|```|!\[|[-*+]\s|\d+\.\s|\||>)/.test(text)) continue;

    const plain = stripInline(text);
    if (plain.length >= 20) candidates.push(plain);
  }

  if (candidates.length === 0) return "";

  const longest = candidates.reduce((a, b) => (b.length > a.length ? b : a));
  return longest.length > 150 ? longest.slice(0, 150) + "..." : longest;
}

function parseFrontMatter(md) {
  const match = md.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!match) return { data: {}, body: md };

  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (!key) continue;

    if (/^\[(.*)\]$/.test(value)) {
      data[key] = value
        .slice(1, -1)
        .split(",")
        .map((item) => item.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    } else if (/^(true|false)$/i.test(value)) {
      data[key] = /^true$/i.test(value);
    } else if (/^\d+$/.test(value)) {
      data[key] = Number(value);
    } else {
      data[key] = value.replace(/^["']|["']$/g, "");
    }
  }

  return { data, body: md.slice(match[0].length) };
}

/* ------------------------------ 图片处理 ------------------------------ */

function readImageSize(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    // PNG: 第 16-24 字节为宽高
    if (buf.length >= 24 && buf.toString("ascii", 1, 4) === "PNG") {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
  } catch (err) {
    // 读取失败时不输出尺寸，交由浏览器自行计算
  }
  return null;
}

function findImageSource(href, mdFileDir) {
  const fileName = path.basename(href);
  const candidates = [
    path.join(mdFileDir, href),
    path.join(POSTS_DIR, href),
    path.join(ROOT_DIR, href),
    path.join(mdFileDir, fileName),
    path.join(POSTS_DIR, fileName),
    path.join(ROOT_DIR, "images", fileName),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// 把本地图片复制到 posts/images，并返回可用的 src 与宽高
function prepareImage(href, mdFileDir) {
  if (typeof href !== "string" || !href) return null;

  // 外链、data URI、绝对路径保持原样
  if (/^(https?:|data:)/i.test(href) || path.isAbsolute(href)) {
    return { url: href };
  }

  const fileName = path.basename(href);
  const destPath = path.join(IMAGES_DIR, fileName);
  const sourcePath = findImageSource(href, mdFileDir);

  if (!sourcePath) {
    const warning = '未找到图片源文件 "' + href + '"';
    missingImages.push(warning);
    console.warn("警告：" + warning);
  } else if (!fs.existsSync(destPath)) {
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
    fs.copyFileSync(sourcePath, destPath);
    console.log("复制图片：" + sourcePath + " -> " + destPath);
  }

  const size = sourcePath ? readImageSize(sourcePath) : null;

  return {
    url: "./images/" + fileName,
    width: size && size.width,
    height: size && size.height,
  };
}

/* ------------------------------ Markdown 渲染 ------------------------------ */

function createRenderer(mdFileDir, toc) {
  const renderer = new marked.Renderer();
  let imageCount = 0;
  let headingCount = 0;

  // 标题 id 在渲染阶段直接写入，避免事后字符串替换失败
  renderer.heading = function ({ tokens, depth }) {
    const inner = this.parser.parseInline(tokens);
    const plain = inner.replace(/<[^>]+>/g, "").trim();
    const id = depth >= 2 ? "heading-" + headingCount++ : "";

    if (depth >= 2 && depth <= 3) {
      toc.push({ depth, title: plain, id });
    }

    return "<h" + depth + (id ? ' id="' + id + '"' : "") + ">" + inner + "</h" + depth + ">";
  };

  renderer.image = function ({ href, title, text }) {
    const info = prepareImage(href, mdFileDir);
    if (!info) return "";

    const attrs = [
      'src="' + escapeHtml(info.url) + '"',
      'alt="' + escapeHtml(text || "") + '"',
    ];

    if (title) attrs.push('title="' + escapeHtml(title) + '"');
    if (info.width && info.height) {
      attrs.push('width="' + info.width + '"', 'height="' + info.height + '"');
    }

    // 首屏第一张图优先加载，其余懒加载
    attrs.push(imageCount++ === 0 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"');
    attrs.push('decoding="async"');

    return "<img " + attrs.join(" ") + " />";
  };

  // marked 新版本已移除 highlight 选项，改为在 code 渲染器中高亮
  renderer.code = function ({ text, lang }) {
    const language = (lang || "").trim().split(/\s+/)[0];
    const highlighted =
      language && hljs.getLanguage(language)
        ? hljs.highlight(text, { language }).value
        : hljs.highlightAuto(text).value;

    const cls = language ? "hljs language-" + escapeHtml(language) : "hljs";
    return '<pre><code class="' + cls + '">' + highlighted + "</code></pre>";
  };

  return renderer;
}

function renderToc(toc) {
  if (toc.length === 0) return "";

  const items = toc
    .map(
      (item) =>
        '            <li class="toc-level-' +
        item.depth +
        '"><a href="#' +
        item.id +
        '">' +
        escapeHtml(item.title) +
        "</a></li>"
    )
    .join("\n");

  return (
    '        <aside class="article-toc" aria-label="文章目录">\n' +
    '            <h2 class="toc-title">目录</h2>\n' +
    "            <ul>\n" +
    items +
    "\n            </ul>\n" +
    "        </aside>"
  );
}

// 让宽表格可以横向滚动，避免撑破页面
function wrapTables(html) {
  return html
    .replace(/<table>/g, '<div class="table-wrap"><table>')
    .replace(/<\/table>/g, "</table></div>");
}

function estimateReadingTime(markdown) {
  const plain = stripInline(markdown)
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9\s]/g, " ");
  const chinese = (plain.match(/[\u4e00-\u9fa5]/g) || []).length;
  const latin = (plain.replace(/[\u4e00-\u9fa5]/g, "").match(/[A-Za-z0-9]+/g) || []).length;
  return Math.max(1, Math.ceil((chinese / 400) + (latin / 220)));
}

function escapeXml(str = "") {
  return escapeHtml(str).replace(/'/g, "&apos;");
}

function renderNeighbors(posts, currentIndex) {
  const newer = posts[currentIndex - 1];
  const older = posts[currentIndex + 1];
  if (!newer && !older) return "";

  return (
    '                <nav class="post-neighbors" aria-label="相邻文章">\n' +
    (older
      ? '                    <a class="post-neighbor post-neighbor-prev" href="../' + escapeHtml(older.link) + '"><span>上一篇</span><strong>' + escapeHtml(older.title) + "</strong></a>\n"
      : '                    <span class="post-neighbor post-neighbor-empty"></span>\n') +
    (newer
      ? '                    <a class="post-neighbor post-neighbor-next" href="../' + escapeHtml(newer.link) + '"><span>下一篇</span><strong>' + escapeHtml(newer.title) + "</strong></a>\n"
      : '                    <span class="post-neighbor post-neighbor-empty"></span>\n') +
    "                </nav>"
  );
}

function renderRelatedPosts(posts, currentPost) {
  const candidates = posts
    .filter((post) => post.link !== currentPost.link)
    .map((post) => {
      const sharedTags = post.tags.filter((tag) => currentPost.tags.includes(tag)).length;
      return { post, sharedTags };
    })
    .sort((a, b) => {
      if (b.sharedTags !== a.sharedTags) return b.sharedTags - a.sharedTags;
      return b.post.date.localeCompare(a.post.date);
    })
    .slice(0, 3);

  if (candidates.length === 0) return "";

  const cards = candidates.map(({ post }) =>
    '                    <a class="related-post-card" href="../' + escapeHtml(post.link) + '">\n' +
    '                        <span class="related-post-meta">' + escapeHtml(post.date) + '</span>\n' +
    '                        <strong>' + escapeHtml(post.title) + '</strong>\n' +
    '                        <span>' + escapeHtml(post.description) + '</span>\n' +
    "                    </a>"
  ).join("\n");

  return (
    '                <section class="related-posts" aria-labelledby="related-posts-title">\n' +
    '                    <h2 id="related-posts-title">相关文章</h2>\n' +
    '                    <div class="related-post-grid">\n' +
    cards +
    "\n                    </div>\n" +
    "                </section>"
  );
}

function renderGiscusComments(config) {
  if (!config || !config.repoId || !config.categoryId) return "";

  const attrs = [
    'repo="' + escapeHtml(config.repo) + '"',
    'repo-id="' + escapeHtml(config.repoId) + '"',
    'category="' + escapeHtml(config.category) + '"',
    'category-id="' + escapeHtml(config.categoryId) + '"',
    'mapping="' + escapeHtml(config.mapping || "pathname") + '"',
    'strict="' + escapeHtml(config.strict || "1") + '"',
    'reactions-enabled="' + escapeHtml(config.reactionsEnabled || "1") + '"',
    'emit-metadata="' + escapeHtml(config.emitMetadata || "0") + '"',
    'input-position="' + escapeHtml(config.inputPosition || "bottom") + '"',
    'theme="preferred_color_scheme"',
    'lang="' + escapeHtml(config.lang || "zh-CN") + '"',
    'loading="' + escapeHtml(config.loading || "lazy") + '"',
  ];

  return (
    '                <section class="post-comments" aria-labelledby="post-comments-title">\n' +
    '                    <h2 id="post-comments-title">评论</h2>\n' +
    '                    <script src="https://giscus.app/client.js" ' + attrs.join(" ") + ' crossorigin="anonymous" async></script>\n' +
    "                </section>"
  );
}

/* ------------------------------ 页面生成 ------------------------------ */

function renderPostPage({
  title,
  description,
  date,
  updated,
  tags,
  likes,
  readingTime,
  canonical,
  cover,
  tocHtml,
  content,
  neighbors = "",
}) {
  const tagHtml = tags.length
    ? '                    <div class="post-tags">' +
      tags.map((tag) => '<a class="tag" href="../index.html?tag=' + encodeURIComponent(tag) + '">' + escapeHtml(tag) + "</a>").join("") +
      "</div>\n"
    : "";

  return `<!DOCTYPE html>
<html lang="zh-CN">

<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="description" content="${escapeHtml(description || SITE.description)}">
    <link rel="canonical" href="${escapeHtml(canonical)}">
    <meta property="og:type" content="article">
    <meta property="og:locale" content="zh_CN">
    <meta property="og:site_name" content="${escapeHtml(SITE.name)}">
    <meta property="og:title" content="${escapeHtml(title)}">
    <meta property="og:description" content="${escapeHtml(description || SITE.description)}">
    <meta property="og:url" content="${escapeHtml(canonical)}">
${cover ? '    <meta property="og:image" content="' + escapeHtml(cover.startsWith("http") ? cover : SITE.baseUrl + "/posts/" + cover) + '">\n' : ""}
    <meta name="twitter:card" content="summary${cover ? "_large_image" : ""}">
    <meta name="article:published_time" content="${date}">
${updated ? '    <meta name="article:modified_time" content="' + updated + '">\n' : ""}
    <title>${escapeHtml(title)} - ${escapeHtml(SITE.name)}</title>
    <link rel="stylesheet" type="text/css" href="../css/style.css">
    <link rel="stylesheet" type="text/css" href="../css/vs-dark.css">
    <script>
        (function () {
            var saved = localStorage.getItem("blog-theme");
            var theme = saved || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
            document.documentElement.dataset.theme = theme;
        }());
    </script>
</head>

<body>

    <!-- 顶部导航栏 -->
    <nav class="navbar" aria-label="主导航">
        <div class="navbar-inner">
            <a class="brand" href="../index.html" aria-label="博客首页"><span class="brand-mark">B</span><span>博客</span></a>
            <div class="navbar-links">
                <a href="../index.html">首页</a>
                <a href="../archive.html">归档</a>
            </div>
            <button class="theme-toggle" type="button" data-theme-toggle aria-label="切换主题"><span data-theme-icon aria-hidden="true">◐</span><span data-theme-label>主题</span></button>
        </div>
    </nav>

    <!-- 主体布局 -->
    <div class="layout">
${tocHtml}
        <main class="content">
            <article class="post">
                <header class="post-header">
                    <h1>${escapeHtml(title)}</h1>
                    <div class="post-meta-row">
                        <p class="post-meta"><time datetime="${date}">${date}</time><span>·</span><span>约 ${readingTime} 分钟阅读</span><span>·</span><span>${likes} 次点赞</span></p>
                        <button class="like-button" type="button" data-like-button data-likes="${likes}" aria-label="点赞文章">♡ <span data-like-count>${likes}</span></button>
                    </div>
${tagHtml}
                </header>
                <div class="post-content">
${content}
                </div>
${neighbors || "<!--POST_NEIGHBORS-->"}
                <!--POST_RELATED-->
                <!--POST_COMMENTS-->
            </article>
        </main>

    </div>

    <footer>
        <p>© ${new Date().getFullYear()} ${escapeHtml(SITE.name)}</p>
    </footer>
    <script src="../js/site.js"></script>

</body>

</html>`;
}

function buildPost(mdPath, posts) {
  let md = fs.readFileSync(mdPath, "utf-8");
  const parsed = parseFrontMatter(md);
  md = parsed.body;
  const frontMatter = parsed.data;
  md = preprocessMarkdown(md);

  const baseName = path.basename(mdPath, ".md");
  const fallbackTitle = baseName.replace(/-/g, " ");
  const title = String(frontMatter.title || extractTitle(md, fallbackTitle));
  const body = stripArticleTitle(md);
  const description = String(frontMatter.description || extractDescription(body));
  const date = String(frontMatter.date || formatDate(fs.statSync(mdPath).mtime));
  const updated = String(frontMatter.updated || "");
  const tags = Array.isArray(frontMatter.tags)
    ? frontMatter.tags.map((tag) => String(tag))
    : typeof frontMatter.tags === "string" && frontMatter.tags
      ? frontMatter.tags.split(",").map((tag) => tag.trim()).filter(Boolean)
      : [];
  const likes = Number.isFinite(Number(frontMatter.likes)) ? Number(frontMatter.likes) : 0;
  const cover = String(frontMatter.cover || "");
  const featured = frontMatter.featured === true;
  const draft = frontMatter.draft === true;
  if (draft) {
    console.log("跳过草稿：" + mdPath);
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('文章 "' + mdPath + '" 的 date 必须使用 YYYY-MM-DD 格式');
  }
  if (!description) {
    throw new Error('文章 "' + mdPath + '" 缺少有效的 description');
  }
  if (!title) {
    throw new Error('文章 "' + mdPath + '" 缺少标题');
  }
  const mdFileDir = path.dirname(mdPath);

  const toc = [];
  const htmlContent = marked.parse(body, {
    renderer: createRenderer(mdFileDir, toc),
    gfm: true,
  });

  const html = renderPostPage({
    title,
    description,
    date,
    updated,
    tags,
    likes,
    readingTime: estimateReadingTime(body),
    canonical: SITE.baseUrl + "/posts/" + encodeURIComponent(baseName) + ".html",
    cover,
    tocHtml: renderToc(toc),
    content: wrapTables(htmlContent).trim(),
  });

  const outPath = path.join(POSTS_DIR, baseName + ".html");
  fs.writeFileSync(outPath, html, "utf-8");
  console.log("生成：" + outPath);

  posts.push({
    title,
    description,
    date,
    updated,
    tags,
    likes,
    cover,
    featured,
    link: "posts/" + encodeURIComponent(baseName) + ".html",
  });
}

/* ------------------------------ 入口 ------------------------------ */

const mdFiles = fs
  .readdirSync(POSTS_DIR)
  .filter((f) => f.endsWith(".md"))
  .map((f) => path.join(POSTS_DIR, f));

const posts = [];

if (mdFiles.length === 0) {
  console.log("posts 目录里没有 .md 文件");
} else {
  mdFiles.forEach((mdPath) => buildPost(mdPath, posts));
}

// 首页与归档按日期倒序
posts.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

const giscusConfigPath = path.join(ROOT_DIR, "giscus.json");
const giscusConfig = fs.existsSync(giscusConfigPath)
  ? JSON.parse(fs.readFileSync(giscusConfigPath, "utf-8"))
  : null;

// 清理已删除 Markdown 对应的旧文章 HTML
const validPostNames = new Set(posts.map((post) => decodeURIComponent(post.link.split("/").pop()).replace(/\.html$/, "")));
for (const fileName of fs.readdirSync(POSTS_DIR).filter((name) => name.endsWith(".html"))) {
  const baseName = fileName.replace(/\.html$/, "");
  if (!validPostNames.has(baseName)) {
    fs.unlinkSync(path.join(POSTS_DIR, fileName));
    console.log("清理旧文章：" + fileName);
  }
}

// 为每篇文章补充按日期排序后的上下篇导航
posts.forEach((post, index) => {
  const htmlPath = path.join(ROOT_DIR, decodeURIComponent(post.link));
  if (!fs.existsSync(htmlPath)) return;
  let html = fs.readFileSync(htmlPath, "utf-8");
  html = html.replace("<!--POST_NEIGHBORS-->", () => renderNeighbors(posts, index));
  html = html.replace("<!--POST_RELATED-->", () => renderRelatedPosts(posts, post));
  html = html.replace("<!--POST_COMMENTS-->", () => renderGiscusComments(giscusConfig));
  fs.writeFileSync(htmlPath, html, "utf-8");
});

function xmlTime(post) {
  return new Date(post.updated || post.date + "T00:00:00Z").toUTCString();
}

const sitemapUrls = [
  { loc: SITE.baseUrl + "/", lastmod: posts[0]?.updated || posts[0]?.date || "" },
  { loc: SITE.baseUrl + "/archive.html", lastmod: posts[0]?.updated || posts[0]?.date || "" },
  ...posts.map((post) => ({
    loc: SITE.baseUrl + "/" + post.link,
    lastmod: post.updated || post.date,
  })),
];

const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  sitemapUrls.map((item) =>
    "  <url>\n" +
    "    <loc>" + escapeXml(item.loc) + "</loc>\n" +
    (item.lastmod ? "    <lastmod>" + escapeXml(item.lastmod) + "</lastmod>\n" : "") +
    "  </url>"
  ).join("\n") +
  "\n</urlset>\n";
fs.writeFileSync(path.join(ROOT_DIR, "sitemap.xml"), sitemap, "utf-8");

const feedItems = posts.slice(0, 20).map((post) => {
  const url = SITE.baseUrl + "/" + post.link;
  return (
    "    <item>\n" +
    "      <title>" + escapeXml(post.title) + "</title>\n" +
    "      <link>" + escapeXml(url) + "</link>\n" +
    "      <guid>" + escapeXml(url) + "</guid>\n" +
    "      <pubDate>" + escapeXml(xmlTime(post)) + "</pubDate>\n" +
    "      <description>" + escapeXml(post.description) + "</description>\n" +
    "    </item>"
  );
}).join("\n");

const rss = '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<rss version="2.0">\n' +
  "  <channel>\n" +
  "    <title>" + escapeXml(SITE.name) + "</title>\n" +
  "    <link>" + escapeXml(SITE.baseUrl + "/") + "</link>\n" +
  "    <description>" + escapeXml(SITE.description) + "</description>\n" +
  "    <language>zh-CN</language>\n" +
  feedItems +
  "\n  </channel>\n</rss>\n";
fs.writeFileSync(path.join(ROOT_DIR, "feed.xml"), rss, "utf-8");

fs.writeFileSync(
  path.join(ROOT_DIR, "robots.txt"),
  "User-agent: *\nAllow: /\n\nSitemap: " + SITE.baseUrl + "/sitemap.xml\n",
  "utf-8"
);

if (missingImages.length > 0) {
  throw new Error("构建失败，存在未解析的图片：\n- " + missingImages.join("\n- "));
}

const { buildIndex } = require("./buildIndex");
buildIndex(posts, SITE);
