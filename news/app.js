/**
 * Клиентская логика ленты и страниц новостей ASTRUM:
 * - Батчевая подгрузка ("Показать ещё" по 12 постов, без лагов при большом архиве)
 * - Фильтрация по тегам каналов (Все / Новости / Пресса / Ивенты) + клик по тегу под постом
 * - Поиск по тексту новостей
 * - Копирование постоянной ссылки /news/<id>/
 * - Просмотр картинок в лайтбоксе, раскрытие спойлеров и локализация дат
 */
(() => {
    const toast = document.getElementById("toast");
    let toastTimer = null;

    function showToast(message) {
        if (!toast) return;
        toast.textContent = message;
        toast.classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove("show"), 2300);
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.cssText = "position:fixed;left:-9999px;top:0";
            document.body.appendChild(ta);
            ta.select();
            let ok = false;
            try {
                ok = document.execCommand("copy");
            } catch {}
            ta.remove();
            return ok;
        }
    }

    function formatLocalTime(container = document) {
        const now = Date.now();

        container.querySelectorAll("time[data-post-time]").forEach(el => {
            if (el.dataset.localized) return;
            const iso = el.getAttribute("datetime");
            if (!iso) return;
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return;
            el.dataset.localized = "1";
            el.title = new Intl.DateTimeFormat("ru-RU", {
                dateStyle: "full",
                timeStyle: "short",
            }).format(d);
            el.textContent = new Intl.DateTimeFormat("ru-RU", {
                day: "numeric",
                month: "long",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
            }).format(d);
        });

        container.querySelectorAll("time.dc-time[data-ts]").forEach(el => {
            if (el.dataset.localized) return;
            const ts = Number(el.dataset.ts);
            const style = el.dataset.style || "f";
            if (!Number.isFinite(ts)) return;
            const d = new Date(ts * 1000);
            if (Number.isNaN(d.getTime())) return;
            el.dataset.localized = "1";
            el.title = new Intl.DateTimeFormat("ru-RU", { dateStyle: "full", timeStyle: "short" }).format(d);

            if (style === "R") {
                const diffSec = Math.round((d.getTime() - now) / 1000);
                const absSec = Math.abs(diffSec);
                const rtf = new Intl.RelativeTimeFormat("ru-RU", { numeric: "auto" });
                if (absSec < 60) el.textContent = rtf.format(diffSec, "second");
                else if (absSec < 3600) el.textContent = rtf.format(Math.round(diffSec / 60), "minute");
                else if (absSec < 86400) el.textContent = rtf.format(Math.round(diffSec / 3600), "hour");
                else if (absSec < 2592000) el.textContent = rtf.format(Math.round(diffSec / 86400), "day");
                else if (absSec < 31536000) el.textContent = rtf.format(Math.round(diffSec / 2592000), "month");
                else el.textContent = rtf.format(Math.round(diffSec / 31536000), "year");
            } else if (style === "t") {
                el.textContent = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" }).format(d);
            } else if (style === "T") {
                el.textContent = new Intl.DateTimeFormat("ru-RU", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                }).format(d);
            } else if (style === "d") {
                el.textContent = new Intl.DateTimeFormat("ru-RU", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                }).format(d);
            } else if (style === "D") {
                el.textContent = new Intl.DateTimeFormat("ru-RU", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                }).format(d);
            } else if (style === "F") {
                el.textContent = new Intl.DateTimeFormat("ru-RU", {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                }).format(d);
            } else {
                el.textContent = new Intl.DateTimeFormat("ru-RU", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                }).format(d);
            }
        });
    }

    // Лайтбокс для просмотра изображений
    const lightbox = document.getElementById("news-lightbox");
    const lightboxImg = document.getElementById("news-lightbox-img");
    const lightboxClose = document.getElementById("news-lightbox-close");
    let lastFocusedBeforeLightbox = null;

    function openLightbox(src, alt) {
        if (!lightbox || !lightboxImg || !src) return;
        lastFocusedBeforeLightbox = document.activeElement;
        lightboxImg.src = src;
        lightboxImg.alt = alt || "";
        lightbox.hidden = false;
        document.body.style.overflow = "hidden";
        if (lightboxClose) lightboxClose.focus();
    }

    function closeLightbox() {
        if (!lightbox || lightbox.hidden) return;
        lightbox.hidden = true;
        lightboxImg.removeAttribute("src");
        document.body.style.overflow = "";
        if (lastFocusedBeforeLightbox && typeof lastFocusedBeforeLightbox.focus === "function") {
            lastFocusedBeforeLightbox.focus({ preventScroll: true });
        }
    }

    if (lightbox) {
        lightbox.addEventListener("click", e => {
            if (e.target === lightbox || e.target === lightboxClose) closeLightbox();
        });
        document.addEventListener("keydown", e => {
            if (e.key === "Escape" && !lightbox.hidden) closeLightbox();
        });
    }

    // Делегированные клики: спойлеры, лайтбокс, копирование ссылки
    document.addEventListener("click", async e => {
        const spoiler = e.target.closest(".dc-spoiler");
        if (spoiler) {
            const revealed = spoiler.classList.toggle("is-revealed");
            spoiler.setAttribute("aria-pressed", String(revealed));
            return;
        }

        const mediaBtn = e.target.closest("[data-lightbox-src]");
        if (mediaBtn) {
            if (mediaBtn.classList.contains("is-media-spoiler")) {
                mediaBtn.classList.remove("is-media-spoiler");
                mediaBtn.setAttribute("aria-label", "Увеличить изображение");
                return;
            }
            openLightbox(mediaBtn.dataset.lightboxSrc, mediaBtn.dataset.lightboxAlt);
            return;
        }

        const copyBtn = e.target.closest("[data-copy-url]");
        if (copyBtn) {
            const url = copyBtn.dataset.copyUrl;
            const ok = await copyText(url);
            showToast(ok ? "Ссылка на новость скопирована" : url);
        }
    });

    formatLocalTime(document);

    // Дальше — только для ленты /news/
    const feedEl = document.getElementById("news-feed");
    const filtersEl = document.getElementById("news-filters");
    const searchInput = document.getElementById("news-search-input");
    const loadWrap = document.getElementById("news-load-wrap");
    const loadStatus = document.getElementById("news-load-status");
    const loadMoreBtn = document.getElementById("news-load-more");

    if (!feedEl || !filtersEl) return;

    const VALID_TAGS = new Set(["all", "news", "press", "events"]);
    let activeTag = "all";
    let searchQuery = "";
    let feedData = null;
    let feedPromise = null;
    let filteredPosts = [];
    let renderedCount = Number(feedEl.dataset.ssrCount) || 0;
    let batchSize = 12;

    async function loadFeed() {
        if (feedData) return feedData;
        if (!feedPromise) {
            feedPromise = fetch("./feed.json")
                .then(r => {
                    if (!r.ok) throw new Error(`HTTP ${r.status}`);
                    return r.json();
                })
                .then(data => {
                    feedData = data;
                    batchSize = Number(data.batchSize) || 12;
                    return data;
                });
        }
        return feedPromise;
    }

    function updateUrlParams() {
        const url = new URL(location.href);
        if (activeTag && activeTag !== "all") url.searchParams.set("tag", activeTag);
        else url.searchParams.delete("tag");
        if (searchQuery) url.searchParams.set("q", searchQuery);
        else url.searchParams.delete("q");
        history.replaceState(null, "", url.pathname + url.search);
    }

    function syncFilterButtons() {
        filtersEl.querySelectorAll("[data-filter]").forEach(btn => {
            const isActive = btn.dataset.filter === activeTag;
            btn.classList.toggle("is-active", isActive);
            btn.setAttribute("aria-pressed", String(isActive));
        });
    }

    function updateLoadControls(totalMatching) {
        if (!loadWrap || !loadStatus || !loadMoreBtn) return;
        const remaining = Math.max(0, totalMatching - renderedCount);
        if (totalMatching === 0 || remaining === 0) {
            loadWrap.hidden = true;
            return;
        }
        loadWrap.hidden = false;
        loadStatus.textContent = `Показано ${renderedCount} из ${totalMatching}`;
        loadMoreBtn.textContent = `Показать ещё (${Math.min(batchSize, remaining)})`;
    }

    function escapeRegex(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    function highlightInCard(cardEl, rawQuery) {
        const q = rawQuery.trim();
        if (!q || !cardEl) return;

        const targets = [
            cardEl.querySelector(".news-author-name"),
            cardEl.querySelector(".news-card-body"),
        ].filter(Boolean);

        const tryHighlight = patterns => {
            const re = new RegExp(patterns.map(escapeRegex).join("|"), "gi");
            let totalHits = 0;

            for (const rootEl of targets) {
                const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
                    acceptNode(node) {
                        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
                        const parent = node.parentElement;
                        if (!parent) return NodeFilter.FILTER_REJECT;
                        if (parent.closest("script, style, svg, mark, .dc-spoiler:not(.is-revealed), .dc-media-spoiler-badge")) {
                            return NodeFilter.FILTER_REJECT;
                        }
                        return NodeFilter.FILTER_ACCEPT;
                    },
                });

                const textNodes = [];
                let curr;
                while ((curr = walker.nextNode())) {
                    textNodes.push(curr);
                }

                for (const textNode of textNodes) {
                    const text = textNode.nodeValue;
                    re.lastIndex = 0;
                    if (!re.test(text)) continue;

                    re.lastIndex = 0;
                    const frag = document.createDocumentFragment();
                    let lastIdx = 0;
                    let match;
                    while ((match = re.exec(text)) !== null) {
                        if (match.index > lastIdx) {
                            frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
                        }
                        const mark = document.createElement("mark");
                        mark.className = "news-hit";
                        mark.textContent = match[0];
                        frag.appendChild(mark);
                        lastIdx = match.index + match[0].length;
                        totalHits++;
                        if (match[0].length === 0) break;
                    }
                    if (lastIdx < text.length) {
                        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
                    }
                    textNode.replaceWith(frag);
                }
            }
            return totalHits;
        };

        const hits = tryHighlight([q]);
        if (hits === 0 && /\s/.test(q)) {
            const words = [...new Set(q.split(/\s+/).filter(w => w.length >= 2))].sort((a, b) => b.length - a.length);
            if (words.length > 0) tryHighlight(words);
        }
    }

    function appendBatch(items) {
        const tpl = document.createElement("template");
        tpl.innerHTML = items.map(p => p.html).join("\n");
        const frag = tpl.content;
        formatLocalTime(frag);
        if (searchQuery) {
            frag.querySelectorAll(".news-card").forEach(card => highlightInCard(card, searchQuery));
        }
        feedEl.appendChild(frag);
    }

    async function applyFilters({ scrollToBar = false } = {}) {
        syncFilterButtons();
        updateUrlParams();

        const data = await loadFeed();
        const q = searchQuery.trim().toLowerCase();

        filteredPosts = (data.posts || []).filter(post => {
            if (activeTag !== "all" && post.category !== activeTag) return false;
            if (q && !post.search.includes(q)) return false;
            return true;
        });

        feedEl.replaceChildren();
        renderedCount = 0;

        if (filteredPosts.length === 0) {
            const empty = document.createElement("div");
            empty.className = "news-empty";
            empty.innerHTML = `<h2>Ничего не найдено</h2><p>Попробуйте выбрать другой раздел или изменить поисковый запрос.</p>`;
            feedEl.appendChild(empty);
            updateLoadControls(0);
            return;
        }

        const firstBatch = filteredPosts.slice(0, batchSize);
        appendBatch(firstBatch);
        renderedCount = firstBatch.length;
        updateLoadControls(filteredPosts.length);

        if (scrollToBar) {
            const bar = document.querySelector(".news-toolbar");
            if (bar) {
                const top = bar.getBoundingClientRect().top + scrollY - 82;
                if (scrollY > top) window.scrollTo({ top, behavior: "smooth" });
            }
        }
    }

    // Клики по верхней панели фильтров
    filtersEl.addEventListener("click", e => {
        const btn = e.target.closest("[data-filter]");
        if (!btn) return;
        const nextTag = btn.dataset.filter;
        if (!VALID_TAGS.has(nextTag) || nextTag === activeTag) return;
        activeTag = nextTag;
        applyFilters().catch(err => console.error("Ошибка загрузки ленты:", err));
    });

    // Клики по тегам под каждым постом
    feedEl.addEventListener("click", e => {
        const tagBtn = e.target.closest("[data-filter-tag]");
        if (!tagBtn) return;
        const tag = tagBtn.dataset.filterTag;
        if (!VALID_TAGS.has(tag)) return;
        if (activeTag === tag) {
            activeTag = "all";
            showToast("Фильтр сброшен: все новости");
        } else {
            activeTag = tag;
        }
        applyFilters({ scrollToBar: true }).catch(err => console.error("Ошибка фильтрации:", err));
    });

    // Поиск с небольшим debounce
    if (searchInput) {
        let searchTimer = null;
        searchInput.addEventListener("input", () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => {
                searchQuery = searchInput.value.trim();
                applyFilters().catch(err => console.error("Ошибка поиска:", err));
            }, 180);
        });
    }

    // Кнопка "Показать ещё"
    if (loadMoreBtn) {
        loadMoreBtn.addEventListener("click", async () => {
            loadMoreBtn.disabled = true;
            try {
                const data = await loadFeed();
                if (activeTag === "all" && !searchQuery && filteredPosts.length === 0) {
                    filteredPosts = data.posts || [];
                }
                const nextBatch = filteredPosts.slice(renderedCount, renderedCount + batchSize);
                if (nextBatch.length > 0) {
                    appendBatch(nextBatch);
                    renderedCount += nextBatch.length;
                }
                updateLoadControls(filteredPosts.length);
            } catch (err) {
                console.error("Ошибка подгрузки новостей:", err);
                showToast("Не удалось загрузить следующие новости");
            } finally {
                loadMoreBtn.disabled = false;
            }
        });
    }

    // Восстановление состояния ?tag=...&q=... при открытии ссылки
    const initParams = new URLSearchParams(location.search);
    const initTag = initParams.get("tag");
    const initQuery = initParams.get("q") || "";
    if (initQuery && searchInput) {
        searchInput.value = initQuery;
        searchQuery = initQuery;
    }
    if (initTag && VALID_TAGS.has(initTag) && initTag !== "all") {
        activeTag = initTag;
    }
    if (activeTag !== "all" || searchQuery) {
        applyFilters().catch(err => console.error("Ошибка инициализации фильтра:", err));
    }
})();
