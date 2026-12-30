(function () {
    if (typeof window !== "undefined") {
        window.addEventListener("DOMContentLoaded", init);
    }

    function init() {
        initTheme();
        initFilters();
        initLikes();
        initArticleTools();
    }

    function initTheme() {
        var toggles = document.querySelectorAll("[data-theme-toggle]");
        toggles.forEach(function (toggle) {
            updateThemeLabel(toggle);
            toggle.addEventListener("click", function () {
                var next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
                document.documentElement.dataset.theme = next;
                localStorage.setItem("blog-theme", next);
                toggles.forEach(updateThemeLabel);
                syncGiscusTheme(next);
            });
        });
        syncGiscusTheme(document.documentElement.dataset.theme);
        var observer = new MutationObserver(function () {
            syncGiscusTheme(document.documentElement.dataset.theme);
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    function syncGiscusTheme(theme) {
        var iframe = document.querySelector("iframe.giscus-frame");
        if (!iframe || !iframe.contentWindow) return;
        iframe.contentWindow.postMessage(
            { giscus: { setConfig: { theme: theme === "dark" ? "dark" : "light" } } },
            "https://giscus.app"
        );
    }

    function updateThemeLabel(toggle) {
        var dark = document.documentElement.dataset.theme === "dark";
        var icon = toggle.querySelector("[data-theme-icon]");
        var label = toggle.querySelector("[data-theme-label]");
        if (icon) icon.textContent = dark ? "☾" : "☀";
        if (label) label.textContent = dark ? "夜间" : "日间";
        toggle.setAttribute("aria-label", dark ? "切换到日间主题" : "切换到夜间主题");
    }

    function initFilters() {
        var list = document.getElementById("post-list");
        var search = document.getElementById("post-search");
        var sort = document.getElementById("post-sort");
        var tagFilter = document.getElementById("tag-filter");
        var empty = document.getElementById("filter-empty");
        var cards = Array.from(document.querySelectorAll("[data-post-card]"));
        if (!list || !search || !sort || cards.length === 0) return;

        var posts = Array.isArray(window.BLOG_POSTS) ? window.BLOG_POSTS : [];
        var tags = [];
        posts.forEach(function (post) {
            (post.tags || []).forEach(function (tag) {
                if (tags.indexOf(tag) === -1) tags.push(tag);
            });
        });

        var selectedTag = new URLSearchParams(location.search).get("tag") || "";
        var allButton = document.createElement("button");
        allButton.type = "button";
        allButton.className = "tag-chip active";
        allButton.dataset.tag = "";
        allButton.textContent = "全部";
        tagFilter.appendChild(allButton);

        tags.forEach(function (tag) {
            var button = document.createElement("button");
            button.type = "button";
            button.className = "tag-chip";
            button.dataset.tag = tag;
            button.textContent = tag;
            tagFilter.appendChild(button);
        });

        if (tags.indexOf(selectedTag) !== -1) {
            applyTagSelection(selectedTag);
        } else {
            selectedTag = "";
        }

        tagFilter.addEventListener("click", function (event) {
            var button = event.target.closest("[data-tag]");
            if (!button) return;
            selectedTag = button.dataset.tag;
            applyTagSelection(selectedTag);
            updateUrlTag(selectedTag);
            applyFilters();
        });

        search.addEventListener("input", applyFilters);
        sort.addEventListener("change", applyFilters);
        applyFilters();

        function applyTagSelection(tag) {
            tagFilter.querySelectorAll("[data-tag]").forEach(function (button) {
                button.classList.toggle("active", button.dataset.tag === tag);
            });
        }

        function updateUrlTag(tag) {
            var url = new URL(location.href);
            if (tag) url.searchParams.set("tag", tag);
            else url.searchParams.delete("tag");
            history.replaceState(null, "", url);
        }

        function applyFilters() {
            var keyword = search.value.trim().toLowerCase();
            var visible = cards.filter(function (card) {
                var cardTags = (card.dataset.tags || "").split(",");
                var matchesTag = !selectedTag || cardTags.indexOf(selectedTag) !== -1;
                var haystack = [
                    card.dataset.title,
                    card.dataset.tags,
                    card.querySelector(".post-desc")?.textContent || ""
                ].join(" ").toLowerCase();
                var matchesSearch = !keyword || haystack.indexOf(keyword) !== -1;
                var show = matchesTag && matchesSearch;
                card.hidden = !show;
                return show;
            });

            visible.sort(function (a, b) {
                switch (sort.value) {
                    case "date-asc": return a.dataset.date.localeCompare(b.dataset.date);
                    case "likes-desc": return Number(b.dataset.likes) - Number(a.dataset.likes);
                    case "title-asc": return a.dataset.title.localeCompare(b.dataset.title, "zh-CN");
                    default: return b.dataset.date.localeCompare(a.dataset.date);
                }
            }).forEach(function (card) { list.appendChild(card); });

            empty.hidden = visible.length !== 0;
        }
    }

    function initArticleTools() {
        var toc = document.querySelector(".article-toc");
        var headings = Array.from(document.querySelectorAll(".post-content h2[id], .post-content h3[id]"));

        if (toc && headings.length) {
            var links = Array.from(toc.querySelectorAll('a[href^="#"]'));
            var updateActiveHeading = function () {
                var active = headings[0];
                var threshold = 120;
                headings.forEach(function (heading) {
                    if (heading.getBoundingClientRect().top <= threshold) active = heading;
                });
                links.forEach(function (link) {
                    var selected = link.getAttribute("href") === "#" + active.id;
                    link.classList.toggle("active", selected);
                    if (selected) link.setAttribute("aria-current", "location");
                    else link.removeAttribute("aria-current");
                });
            };
            addEventListener("scroll", updateActiveHeading, { passive: true });
            updateActiveHeading();
        }

        document.querySelectorAll(".post-content pre").forEach(function (pre) {
            if (pre.querySelector(".code-copy")) return;
            var button = document.createElement("button");
            button.type = "button";
            button.className = "code-copy";
            button.textContent = "复制";
            button.setAttribute("aria-label", "复制代码");
            button.addEventListener("click", async function () {
                var code = pre.querySelector("code");
                try {
                    await navigator.clipboard.writeText(code ? code.innerText : pre.innerText);
                    button.textContent = "已复制";
                    setTimeout(function () { button.textContent = "复制"; }, 1600);
                } catch (_) {
                    button.textContent = "复制失败";
                }
            });
            pre.appendChild(button);
        });

        if (document.querySelector(".post-content")) {
            var top = document.createElement("button");
            top.type = "button";
            top.className = "back-to-top";
            top.textContent = "↑";
            top.setAttribute("aria-label", "返回顶部");
            top.addEventListener("click", function () { scrollTo({ top: 0, behavior: "smooth" }); });
            document.body.appendChild(top);
            var updateTop = function () { top.classList.toggle("visible", scrollY > 500); };
            addEventListener("scroll", updateTop, { passive: true });
            updateTop();
        }
    }

    function initLikes() {
        var button = document.querySelector("[data-like-button]");
        if (!button) return;

        var key = "blog-like:" + location.pathname;
        var base = Number(button.dataset.likes) || 0;
        var liked = localStorage.getItem(key) === "1";
        var count = button.querySelector("[data-like-count]");

        function render() {
            count.textContent = String(base + (liked ? 1 : 0));
            button.classList.toggle("liked", liked);
            button.firstChild.textContent = liked ? "♥ " : "♡ ";
            button.setAttribute("aria-pressed", liked ? "true" : "false");
        }

        button.addEventListener("click", function () {
            liked = !liked;
            if (liked) localStorage.setItem(key, "1");
            else localStorage.removeItem(key);
            render();
        });
        render();
    }
}());
