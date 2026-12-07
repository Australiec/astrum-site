/**
 * Сборщик раздела новостей ASTRUM:
 *   news/data/posts.json + meta.json  →  news/index.html, news/feed.json, news/<id>/index.html
 *
 * Запуск: node news/build.mjs
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderFooter, renderHeader, syncAnalytics } from "../layout/sync.mjs";
import { BATCH_SIZE, CHANNEL_BY_SLUG, INITIAL_SSR_COUNT, NEWS_CHANNELS } from "./config.mjs";
import {
    discordToPlainText,
    escapeHtml,
    extractPostTitle,
    formatMskDate,
    renderDiscordMarkdown,
    trimExcerpt,
} from "./discord-md.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const dataDir = join(here, "data");
const postsPath = join(dataDir, "posts.json");
const metaPath = join(dataDir, "meta.json");

function readJsonSafe(filePath, fallback) {
    try {
        if (!existsSync(filePath)) return fallback;
        return JSON.parse(readFileSync(filePath, "utf8"));
    } catch {
        return fallback;
    }
}

function getSiteUrl() {
    if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
    try {
        const site = readJsonSafe(join(root, "site.json"), {});
        if (site.url) return site.url.replace(/\/$/, "");
    } catch {}
    return "https://astrums.pro";
}

function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "";
    if (bytes < 1024) return `${bytes} Б`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

function embedColorHex(colorNum) {
    if (!colorNum || typeof colorNum !== "number" || colorNum <= 0) return "";
    return `#${colorNum.toString(16).padStart(6, "0")}`;
}

function renderAttachmentsHtml(post, assetPrefix, { eagerFirst = false } = {}) {
    const atts = post.attachments || [];
    if (atts.length === 0) return "";

    const images = atts.filter(a => a.type === "image" && a.src);
    const others = atts.filter(a => a.type !== "image");
    let html = "";

    if (images.length > 0) {
        const gridClass =
            images.length === 1
                ? "news-gallery cols-1"
                : images.length === 2
                  ? "news-gallery cols-2"
                  : images.length === 3
                    ? "news-gallery cols-3"
                    : "news-gallery cols-grid";

        const itemsHtml = images
            .map((img, i) => {
                const src = `${assetPrefix}${img.src.replace(/^\/+/, "")}`;
                const alt = img.alt ? escapeHtml(img.alt) : `Изображение к новости ${escapeHtml(post.title)}`;
                const dims = img.width && img.height ? ` width="${img.width}" height="${img.height}"` : "";
                const loading = eagerFirst && i === 0 ? 'fetchpriority="high"' : 'loading="lazy"';
                return `<button type="button" class="news-media-btn" data-lightbox-src="${escapeHtml(src)}" data-lightbox-alt="${alt}" aria-label="Увеличить изображение">
                    <img src="${escapeHtml(src)}"${dims} alt="${alt}" ${loading} decoding="async" />
                </button>`;
            })
            .join("");

        html += `<div class="${gridClass}">${itemsHtml}</div>`;
    }

    if (others.length > 0) {
        const otherHtml = others
            .map(att => {
                const icon = att.type === "video" ? "🎬" : "📎";
                const label = att.type === "video" ? "Видео в Discord" : "Файл в Discord";
                const sizeText = att.size ? ` · ${formatBytes(att.size)}` : "";
                return `<a class="news-file-chip" href="${escapeHtml(post.discordUrl)}" target="_blank" rel="noopener noreferrer">
                    <span class="news-file-ic" aria-hidden="true">${icon}</span>
                    <span class="news-file-meta">
                        <strong>${escapeHtml(att.filename || label)}</strong>
                        <small>${label}${escapeHtml(sizeText)} ↗</small>
                    </span>
                </a>`;
            })
            .join("");
        html += `<div class="news-files">${otherHtml}</div>`;
    }

    return html;
}

function renderEmbedsHtml(post, ctx) {
    const embeds = post.embeds || [];
    if (embeds.length === 0) return "";

    return embeds
        .map(emb => {
            if (emb.type === "youtube" && emb.youtubeId) {
                const ytUrl = emb.url || `https://www.youtube.com/watch?v=${emb.youtubeId}`;
                const thumbSrc = `https://i.ytimg.com/vi/${encodeURIComponent(emb.youtubeId)}/hqdefault.jpg`;
                return `<a class="dc-yt-card" href="${escapeHtml(ytUrl)}" target="_blank" rel="noopener noreferrer">
                    <div class="dc-yt-thumb">
                        <img src="${escapeHtml(thumbSrc)}" alt="${escapeHtml(emb.title || "YouTube видео")}" width="480" height="360" loading="lazy" decoding="async" />
                        <span class="dc-yt-play" aria-hidden="true">▶</span>
                    </div>
                    <div class="dc-yt-info">
                        <span class="dc-yt-kicker">YouTube</span>
                        <strong>${escapeHtml(emb.title || "Смотреть видео")}</strong>
                    </div>
                </a>`;
            }

            const accent = embedColorHex(emb.color);
            const style = accent ? ` style="--embed-accent:${accent}"` : "";
            const authorHtml = emb.authorName ? `<div class="dc-embed-author">${escapeHtml(emb.authorName)}</div>` : "";
            const titleHtml = emb.title
                ? emb.url
                    ? `<div class="dc-embed-title"><a href="${escapeHtml(emb.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(emb.title)}</a></div>`
                    : `<div class="dc-embed-title">${escapeHtml(emb.title)}</div>`
                : "";
            const descHtml = emb.description
                ? `<div class="dc-embed-desc">${renderDiscordMarkdown(emb.description, ctx)}</div>`
                : "";
            const fieldsHtml =
                emb.fields && emb.fields.length > 0
                    ? `<div class="dc-embed-fields">${emb.fields
                          .map(
                              f =>
                                  `<div class="dc-embed-field${f.inline ? " inline" : ""}">
                                      <div class="dc-embed-field-name">${escapeHtml(f.name)}</div>
                                      <div class="dc-embed-field-val">${renderDiscordMarkdown(f.value, ctx)}</div>
                                  </div>`,
                          )
                          .join("")}</div>`
                    : "";
            const thumbHtml = emb.thumbnail?.src
                ? `<img class="dc-embed-thumb" src="${escapeHtml(ctx.assetPrefix + emb.thumbnail.src)}" alt="" width="${emb.thumbnail.width || 80}" height="${emb.thumbnail.height || 80}" loading="lazy" decoding="async" />`
                : "";
            const imgHtml = emb.image?.src
                ? `<button type="button" class="news-media-btn dc-embed-img-btn" data-lightbox-src="${escapeHtml(ctx.assetPrefix + emb.image.src)}" data-lightbox-alt="${escapeHtml(emb.title || "Вложение")}">
                      <img src="${escapeHtml(ctx.assetPrefix + emb.image.src)}"${emb.image.width && emb.image.height ? ` width="${emb.image.width}" height="${emb.image.height}"` : ""} alt="" loading="lazy" decoding="async" />
                   </button>`
                : "";
            const footerHtml = emb.footerText ? `<div class="dc-embed-footer">${escapeHtml(emb.footerText)}</div>` : "";

            return `<div class="dc-embed"${style}>
                <div class="dc-embed-main">
                    <div class="dc-embed-body">
                        ${authorHtml}
                        ${titleHtml}
                        ${descHtml}
                        ${fieldsHtml}
                    </div>
                    ${thumbHtml}
                </div>
                ${imgHtml}
                ${footerHtml}
            </div>`;
        })
        .join("");
}

function renderAuthorAvatar(post, assetPrefix) {
    if (post.author?.avatar) {
        return `<img class="news-avatar" src="${escapeHtml(assetPrefix + post.author.avatar)}" width="40" height="40" alt="" loading="lazy" decoding="async" />`;
    }
    const letter = escapeHtml((post.author?.name || "A").slice(0, 1).toUpperCase());
    return `<span class="news-avatar news-avatar-fallback" aria-hidden="true">${letter}</span>`;
}

function renderPostCard(post, ctx, siteUrl, { eagerFirst = false } = {}) {
    const postRelUrl = `./${post.id}/`;
    const postAbsUrl = `${siteUrl}/news/${post.id}/`;
    const dateMsk = formatMskDate(post.timestamp, { includeTime: true });
    const bodyHtml = renderDiscordMarkdown(post.content, ctx);
    const embedsHtml = renderEmbedsHtml(post, ctx);
    const mediaHtml = renderAttachmentsHtml(post, ctx.assetPrefix, { eagerFirst });
    const editedBadge = post.editedTimestamp ? ` <span class="news-edited" title="Изменено">(изм.)</span>` : "";
    const forwardedBadge = post.forwarded ? `<span class="news-forwarded">Переслано</span>` : "";

    return `<article class="news-card" data-id="${escapeHtml(post.id)}" data-category="${escapeHtml(post.category)}">
    <header class="news-card-head">
        <div class="news-author">
            ${renderAuthorAvatar(post, ctx.assetPrefix)}
            <div class="news-author-meta">
                <span class="news-author-name">${escapeHtml(post.author?.name || "ASTRUM")}</span>
                <a class="news-date-link" href="${escapeHtml(postRelUrl)}" title="Открыть страницу новости">
                    <time datetime="${escapeHtml(post.timestamp)}" data-post-time>${escapeHtml(dateMsk)}</time>${editedBadge}
                </a>
            </div>
        </div>
        ${forwardedBadge}
    </header>
    <div class="news-card-body">
        ${bodyHtml ? `<div class="news-prose">${bodyHtml}</div>` : ""}
        ${embedsHtml}
        ${mediaHtml}
    </div>
    <footer class="news-card-foot">
        <div class="news-card-tags">
            <button type="button" class="news-tag tag-${escapeHtml(post.category)}" data-filter-tag="${escapeHtml(post.category)}" title="Показать только: ${escapeHtml(post.categoryLabel)}">
                <span class="news-tag-dot" aria-hidden="true"></span>
                <span>${escapeHtml(post.categoryLabel)}</span>
            </button>
        </div>
        <div class="news-card-actions">
            <a class="news-action-btn" href="${escapeHtml(postRelUrl)}">Открыть</a>
            <button type="button" class="news-action-btn news-copy-btn" data-copy-url="${escapeHtml(postAbsUrl)}" aria-label="Скопировать ссылку на новость">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                <span>Ссылка</span>
            </button>
            <a class="news-action-btn news-discord-btn" href="${escapeHtml(post.discordUrl)}" target="_blank" rel="noopener noreferrer" title="Открыть оригинал в Discord">
                <span>Discord</span>
                <span aria-hidden="true">↗</span>
            </a>
        </div>
    </footer>
</article>`;
}

function buildHeadCommon({ title, desc, canonical, ogType = "website", ogImage, jsonLd, rootPrefix }) {
    return `<!doctype html>
<html lang="ru-RU" data-sky="night">
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${escapeHtml(title)}</title>
        <meta name="description" content="${escapeHtml(desc)}" />
        <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
        <link rel="canonical" href="${escapeHtml(canonical)}" />
        <meta property="og:type" content="${escapeHtml(ogType)}" />
        <meta property="og:site_name" content="ASTRUM" />
        <meta property="og:locale" content="ru_RU" />
        <meta property="og:title" content="${escapeHtml(title)}" />
        <meta property="og:description" content="${escapeHtml(desc)}" />
        <meta property="og:url" content="${escapeHtml(canonical)}" />
        <meta property="og:image" content="${escapeHtml(ogImage)}" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content="${escapeHtml(title)}" />
        <meta name="twitter:description" content="${escapeHtml(desc)}" />
        <meta name="twitter:image" content="${escapeHtml(ogImage)}" />
        <script type="application/ld+json">${jsonLd.replace(/</g, "\\u003c")}</script>
        <meta name="theme-color" content="#010101" />
        <meta name="color-scheme" content="dark light" />
        <meta name="darkreader-lock" />
        <link rel="icon" href="${rootPrefix}favicon.ico?v=20261106-2" sizes="16x16 32x32 48x48 64x64" />
        <link rel="icon" href="${rootPrefix}assets/logo.webp?v=20261112-1" type="image/webp" />
        <link rel="apple-touch-icon" href="${rootPrefix}assets/apple-touch-icon.png?v=20261106-2" />
        <script>
            (function () {
                var s = null;
                try {
                    s = localStorage.getItem("astrum-sky");
                } catch (e) {}
                if (s !== "night" && s !== "day") {
                    s = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "day" : "night";
                }
                document.documentElement.dataset.sky = s;
                var tc = document.querySelector('meta[name="theme-color"]');
                if (tc) tc.content = s === "night" ? "#010101" : "#fff7fd";
            })();
        </script>
        <link rel="preload" as="font" href="${rootPrefix}assets/fonts/rubik.woff2" type="font/woff2" crossorigin />
        <link rel="preload" as="font" href="${rootPrefix}assets/fonts/onest.woff2" type="font/woff2" crossorigin />
        <link rel="stylesheet" href="${rootPrefix}assets/brand-palette.css" />
        <link rel="stylesheet" href="${rootPrefix}assets/site-header.css" />
        <link rel="stylesheet" href="${rootPrefix}assets/news.css" />
    </head>`;
}

const LIGHTBOX_AND_TOAST_HTML = `
        <div class="news-lightbox" id="news-lightbox" hidden role="dialog" aria-modal="true" aria-label="Просмотр изображения">
            <button type="button" class="news-lightbox-close" id="news-lightbox-close" aria-label="Закрыть просмотр">✕</button>
            <img id="news-lightbox-img" src="" alt="" />
        </div>
        <div class="toast" id="toast" role="status" aria-live="polite"></div>`;

export function buildNews() {
    const SITE = getSiteUrl();
    const headerTpl = readFileSync(join(root, "layout", "header.html"), "utf8").replace(/\r\n/g, "\n");
    const footerTpl = readFileSync(join(root, "layout", "footer.html"), "utf8").replace(/\r\n/g, "\n");
    const analyticsPath = join(root, "layout", "analytics.html");
    const analyticsTpl = existsSync(analyticsPath) ? readFileSync(analyticsPath, "utf8").replace(/\r\n/g, "\n") : "";

    const rawPosts = readJsonSafe(postsPath, []);
    const meta = readJsonSafe(metaPath, { users: {}, roles: {}, channels: {}, emojis: {} });

    const listCtx = {
        assetPrefix: "../",
        users: meta.users || {},
        roles: meta.roles || {},
        channels: meta.channels || {},
        emojis: meta.emojis || {},
    };

    // Обогащаем посты заголовком, описанием и текстом для поиска
    const posts = rawPosts.map(p => {
        const ch = CHANNEL_BY_SLUG.get(p.category);
        const categoryLabel = ch?.label || p.categoryLabel || "Новости";
        const enriched = { ...p, categoryLabel };
        const title = extractPostTitle(enriched, listCtx);
        const plainContent = discordToPlainText(
            [
                p.content || "",
                ...(p.embeds || []).flatMap(e => [e.title, e.description, ...(e.fields || []).map(f => `${f.name} ${f.value}`)]),
            ].join(" "),
            listCtx,
        );
        const excerpt = trimExcerpt(plainContent || `${categoryLabel} сервера Minecraft ASTRUM.`, 160);
        return {
            ...enriched,
            title,
            plainContent,
            excerpt,
        };
    });

    const counts = {
        all: posts.length,
        news: posts.filter(p => p.category === "news").length,
        press: posts.filter(p => p.category === "press").length,
        events: posts.filter(p => p.category === "events").length,
    };

    // 1. Генерируем news/feed.json и начальный срез для news/index.html
    const feedItems = posts.map((post, idx) => ({
        id: post.id,
        category: post.category,
        title: post.title,
        search: `${post.title} ${post.plainContent} ${post.author?.name || ""} ${post.categoryLabel}`.toLowerCase(),
        html: renderPostCard(post, listCtx, SITE, { eagerFirst: idx === 0 }),
    }));

    writeFileSync(
        join(here, "feed.json"),
        JSON.stringify({
            batchSize: BATCH_SIZE,
            total: posts.length,
            counts,
            posts: feedItems,
        }),
    );

    const initialPostsHtml =
        feedItems.length > 0
            ? feedItems
                  .slice(0, INITIAL_SSR_COUNT)
                  .map(item => item.html)
                  .join("\n")
            : `<div class="news-empty">
                <h2>Новостей пока нет</h2>
                <p>Лента синхронизируется с каналами Discord автоматически. Загляните чуть позже или откройте <a href="https://discord.gg/7jnWGDB2fP" target="_blank" rel="noopener">Discord-сервер ASTRUM</a>.</p>
            </div>`;

    const remainingCount = Math.max(0, posts.length - INITIAL_SSR_COUNT);

    const listHeader = renderHeader(headerTpl, { rootPrefix: "../", active: "news", isSolid: true });
    const listFooter = renderFooter(footerTpl, { rootPrefix: "../" });

    const listLd = JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "CollectionPage",
                name: "Новости сервера — ASTRUM · Ванильный сервер Minecraft",
                url: `${SITE}/news/`,
                description: "Новости, пресса и анонсы ивентов ванильного сервера Minecraft ASTRUM из официального Discord.",
                inLanguage: "ru-RU",
                isPartOf: {
                    "@type": "WebSite",
                    name: "ASTRUM",
                    alternateName: ["Аструм", "Astrum"],
                    url: `${SITE}/`,
                },
            },
            {
                "@type": "BreadcrumbList",
                itemListElement: [
                    { "@type": "ListItem", position: 1, name: "ASTRUM", item: `${SITE}/` },
                    { "@type": "ListItem", position: 2, name: "Новости", item: `${SITE}/news/` },
                ],
            },
        ],
    });

    const filterButtonsHtml = [
        { slug: "all", label: "Все", count: counts.all },
        ...NEWS_CHANNELS.map(ch => ({ slug: ch.slug, label: ch.label, count: counts[ch.slug] || 0 })),
    ]
        .map(
            (btn, i) =>
                `<button type="button" class="news-filter-btn${btn.slug !== "all" ? ` tag-${btn.slug}` : ""}${i === 0 ? " is-active" : ""}" data-filter="${btn.slug}" aria-pressed="${i === 0 ? "true" : "false"}">
                    ${btn.slug !== "all" ? '<span class="news-tag-dot" aria-hidden="true"></span>' : ""}
                    <span>${escapeHtml(btn.label)}</span>
                    <span class="news-filter-count">${btn.count}</span>
                </button>`,
        )
        .join("\n                        ");

    let listHtml = `${buildHeadCommon({
        title: "Новости сервера — ASTRUM · Обновления, пресса и ивенты",
        desc: "Свежие новости ванильного сервера Minecraft ASTRUM: объявления администрации, серверная пресса и анонсы ивентов из Discord.",
        canonical: `${SITE}/news/`,
        ogImage: `${SITE}/assets/og.jpg`,
        jsonLd: listLd,
        rootPrefix: "../",
    })}
    <body>
        <!-- LAYOUT:HEADER -->
        ${listHeader}
        <!-- /LAYOUT:HEADER -->

        <main class="news-page">
            <div class="wrap">
                <section class="news-head">
                    <span class="kicker">✦ Лента сообщества</span>
                    <h1><span>Новости</span> сервера</h1>
                    <p>
                        Объявления администрации, выпуски серверной прессы и анонсы ивентов — автоматически из нашего
                        <a href="https://discord.gg/7jnWGDB2fP" target="_blank" rel="noopener">Discord-сервера</a>.
                    </p>
                </section>

                <section class="news-toolbar" aria-label="Фильтр новостей">
                    <div class="news-filters" id="news-filters" role="group" aria-label="Фильтр по разделам">
                        ${filterButtonsHtml}
                    </div>
                    <label class="news-search">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
                        <input type="search" id="news-search-input" placeholder="Поиск по новостям…" autocomplete="off" />
                    </label>
                </section>

                <section class="news-feed" id="news-feed" aria-live="polite" data-ssr-count="${Math.min(INITIAL_SSR_COUNT, posts.length)}">
                    ${initialPostsHtml}
                </section>

                <div class="news-load-wrap" id="news-load-wrap"${remainingCount === 0 ? " hidden" : ""}>
                    <p class="news-load-status" id="news-load-status">Показано ${Math.min(INITIAL_SSR_COUNT, posts.length)} из ${posts.length}</p>
                    <button type="button" class="btn btn-main news-load-btn" id="news-load-more">
                        Показать ещё (${Math.min(BATCH_SIZE, remainingCount)})
                    </button>
                </div>
            </div>
        </main>

        <!-- LAYOUT:FOOTER -->
        ${listFooter}
        <!-- /LAYOUT:FOOTER -->
        ${LIGHTBOX_AND_TOAST_HTML}
        <script src="../assets/site-header.js" defer></script>
        <script src="./app.js" defer></script>
    </body>
</html>
`;

    if (analyticsTpl) listHtml = syncAnalytics(listHtml, analyticsTpl);
    writeFileSync(join(here, "index.html"), listHtml);

    // 2. Генерируем отдельные страницы news/<id>/index.html
    const validIds = new Set(posts.map(p => p.id));
    for (const entry of readdirSync(here, { withFileTypes: true })) {
        if (entry.isDirectory() && /^\d+$/.test(entry.name) && !validIds.has(entry.name)) {
            rmSync(join(here, entry.name), { recursive: true, force: true });
        }
    }

    const articleCtx = {
        ...listCtx,
        assetPrefix: "../../",
    };
    const articleHeader = renderHeader(headerTpl, { rootPrefix: "../../", active: "news", isSolid: true });
    const articleFooter = renderFooter(footerTpl, { rootPrefix: "../../" });

    for (let i = 0; i < posts.length; i++) {
        const post = posts[i];
        const newerPost = i > 0 ? posts[i - 1] : null;
        const olderPost = i < posts.length - 1 ? posts[i + 1] : null;
        const postCanonical = `${SITE}/news/${post.id}/`;

        const firstImage =
            (post.attachments || []).find(a => a.type === "image" && a.src)?.src ||
            (post.embeds || []).find(e => e.image?.src)?.image?.src ||
            "";
        const ogImage = firstImage ? `${SITE}/${firstImage.replace(/^\/+/, "")}` : `${SITE}/assets/og.jpg`;

        const articleLd = JSON.stringify({
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "NewsArticle",
                    headline: post.title,
                    name: post.title,
                    inLanguage: "ru-RU",
                    url: postCanonical,
                    mainEntityOfPage: postCanonical,
                    description: post.excerpt,
                    datePublished: post.timestamp,
                    dateModified: post.editedTimestamp || post.timestamp,
                    articleSection: post.categoryLabel,
                    image: ogImage,
                    author: {
                        "@type": "Person",
                        name: post.author?.name || "ASTRUM",
                    },
                    publisher: {
                        "@type": "Organization",
                        name: "ASTRUM",
                        alternateName: ["Аструм", "Astrum"],
                        url: `${SITE}/`,
                        logo: { "@type": "ImageObject", url: `${SITE}/assets/logo.webp?v=20261112-1` },
                    },
                },
                {
                    "@type": "BreadcrumbList",
                    itemListElement: [
                        { "@type": "ListItem", position: 1, name: "ASTRUM", item: `${SITE}/` },
                        { "@type": "ListItem", position: 2, name: "Новости", item: `${SITE}/news/` },
                        { "@type": "ListItem", position: 3, name: post.title, item: postCanonical },
                    ],
                },
            ],
        });

        const dateMsk = formatMskDate(post.timestamp, { includeTime: true });
        const bodyHtml = renderDiscordMarkdown(post.content, articleCtx);
        const embedsHtml = renderEmbedsHtml(post, articleCtx);
        const mediaHtml = renderAttachmentsHtml(post, "../../", { eagerFirst: true });

        const prevNextHtml =
            newerPost || olderPost
                ? `<nav class="news-pn" aria-label="Навигация по новостям">
                    ${
                        newerPost
                            ? `<a class="news-pn-link" href="../${escapeHtml(newerPost.id)}/" rel="prev">
                                   <small>← Новее</small>
                                   <b>${escapeHtml(newerPost.title)}</b>
                               </a>`
                            : "<span></span>"
                    }
                    ${
                        olderPost
                            ? `<a class="news-pn-link next" href="../${escapeHtml(olderPost.id)}/" rel="next">
                                   <small>Ранее →</small>
                                   <b>${escapeHtml(olderPost.title)}</b>
                               </a>`
                            : ""
                    }
                </nav>`
                : "";

        let pageHtml = `${buildHeadCommon({
            title: `${post.title} — Новости ASTRUM`,
            desc: post.excerpt,
            canonical: postCanonical,
            ogType: "article",
            ogImage,
            jsonLd: articleLd,
            rootPrefix: "../../",
        })}
    <body>
        <!-- LAYOUT:HEADER -->
        ${articleHeader}
        <!-- /LAYOUT:HEADER -->

        <main class="news-page news-single-page">
            <div class="wrap">
                <div class="news-single-wrap">
                    <div class="news-breadcrumbs">
                        <a href="../" class="news-back-link">← Все новости</a>
                        <span aria-hidden="true">/</span>
                        <a href="../?tag=${escapeHtml(post.category)}" class="news-crumb-tag tag-${escapeHtml(post.category)}">${escapeHtml(post.categoryLabel)}</a>
                    </div>

                    <article class="news-card news-article">
                        <header class="news-card-head">
                            <div class="news-author">
                                ${renderAuthorAvatar(post, "../../")}
                                <div class="news-author-meta">
                                    <span class="news-author-name">${escapeHtml(post.author?.name || "ASTRUM")}</span>
                                    <span class="news-date-link">
                                        <time datetime="${escapeHtml(post.timestamp)}" data-post-time>${escapeHtml(dateMsk)}</time>${post.editedTimestamp ? ' <span class="news-edited">(изм.)</span>' : ""}
                                    </span>
                                </div>
                            </div>
                            ${post.forwarded ? '<span class="news-forwarded">Переслано</span>' : ""}
                        </header>

                        <h1 class="news-article-title sr-only">${escapeHtml(post.title)}</h1>

                        <div class="news-card-body">
                            ${bodyHtml ? `<div class="news-prose">${bodyHtml}</div>` : ""}
                            ${embedsHtml}
                            ${mediaHtml}
                        </div>

                        <footer class="news-card-foot">
                            <div class="news-card-tags">
                                <a class="news-tag tag-${escapeHtml(post.category)}" href="../?tag=${escapeHtml(post.category)}">
                                    <span class="news-tag-dot" aria-hidden="true"></span>
                                    <span>${escapeHtml(post.categoryLabel)}</span>
                                </a>
                            </div>
                            <div class="news-card-actions">
                                <button type="button" class="news-action-btn news-copy-btn" data-copy-url="${escapeHtml(postCanonical)}">
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                                    <span>Скопировать ссылку</span>
                                </button>
                                <a class="news-action-btn news-discord-btn" href="${escapeHtml(post.discordUrl)}" target="_blank" rel="noopener noreferrer">
                                    <span>Открыть в Discord</span>
                                    <span aria-hidden="true">↗</span>
                                </a>
                            </div>
                        </footer>
                    </article>

                    ${prevNextHtml}
                </div>
            </div>
        </main>

        <!-- LAYOUT:FOOTER -->
        ${articleFooter}
        <!-- /LAYOUT:FOOTER -->
        ${LIGHTBOX_AND_TOAST_HTML}
        <script src="../../assets/site-header.js" defer></script>
        <script src="../app.js" defer></script>
    </body>
</html>
`;

        if (analyticsTpl) pageHtml = syncAnalytics(pageHtml, analyticsTpl);
        const postDir = join(here, post.id);
        mkdirSync(postDir, { recursive: true });
        writeFileSync(join(postDir, "index.html"), pageHtml);
    }

    console.log(`Новости: ${posts.length} постов · ${SITE}/news/`);
    return posts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    buildNews();
}
