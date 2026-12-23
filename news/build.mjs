/**
 * Сборщик раздела новостей ALTRUM:
 *   news/data/posts.json + meta.json  →  news/index.html, news/feed.json, news/<id>/index.html
 *
 * Запуск: node news/build.mjs
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderFooter, renderHeader, replaceSection, syncAnalytics } from "../layout/sync.mjs";
import { BATCH_SIZE, CHANNEL_BY_SLUG, INITIAL_SSR_COUNT, NEWS_CHANNELS } from "./config.mjs";
import {
    collectComponentsText,
    discordToPlainText,
    escapeHtml,
    extractPostTitle,
    formatMskDate,
    renderDiscordMarkdown,
    replaceEmojiShortcodes,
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
    return "https://altrum.pro";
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

function renderMediaCollectionHtml(items, post, assetPrefix, { eagerFirst = false } = {}) {
    const images = items.filter(a => (a.type === "image" || a.kind === "image") && a.src);
    const others = items.filter(a => a.type !== "image" && a.kind !== "image");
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
                const rawAlt = img.description || img.alt;
                const alt = rawAlt ? escapeHtml(rawAlt) : `Изображение к новости ${escapeHtml(post.title)}`;
                const dims = img.width && img.height ? ` width="${img.width}" height="${img.height}"` : "";
                const loading = eagerFirst && i === 0 ? 'fetchpriority="high"' : 'loading="lazy"';
                const spoilerCls = img.spoiler ? " is-media-spoiler" : "";
                return `<button type="button" class="news-media-btn${spoilerCls}" data-lightbox-src="${escapeHtml(src)}" data-lightbox-alt="${alt}" aria-label="${img.spoiler ? "Показать скрытое изображение" : "Увеличить изображение"}">
                    <img src="${escapeHtml(src)}"${dims} alt="${alt}" ${loading} decoding="async" />
                    ${img.spoiler ? '<span class="dc-media-spoiler-badge">Спойлер · Нажмите</span>' : ""}
                </button>`;
            })
            .join("");

        html += `<div class="${gridClass}">${itemsHtml}</div>`;
    }

    if (others.length > 0) {
        const otherHtml = others
            .map(att => {
                const isVideo = att.type === "video" || att.kind === "video";
                const icon = isVideo ? "🎬" : "📎";
                const label = isVideo ? "Видео в Discord" : "Файл в Discord";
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

function renderAttachmentsHtml(post, assetPrefix, { eagerFirst = false } = {}) {
    const atts = post.attachments || [];
    if (atts.length === 0) return "";
    return renderMediaCollectionHtml(atts, post, assetPrefix, { eagerFirst });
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
            const cleanAuthor = replaceEmojiShortcodes(emb.authorName);
            const cleanTitle = replaceEmojiShortcodes(emb.title);
            const cleanFooter = replaceEmojiShortcodes(emb.footerText);
            const authorHtml = cleanAuthor ? `<div class="dc-embed-author">${escapeHtml(cleanAuthor)}</div>` : "";
            const titleHtml = cleanTitle
                ? emb.url
                    ? `<div class="dc-embed-title"><a href="${escapeHtml(emb.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(cleanTitle)}</a></div>`
                    : `<div class="dc-embed-title">${escapeHtml(cleanTitle)}</div>`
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
                                      <div class="dc-embed-field-name">${escapeHtml(replaceEmojiShortcodes(f.name))}</div>
                                      <div class="dc-embed-field-val">${renderDiscordMarkdown(f.value, ctx)}</div>
                                  </div>`,
                          )
                          .join("")}</div>`
                    : "";
            const thumbHtml = emb.thumbnail?.src
                ? `<img class="dc-embed-thumb" src="${escapeHtml(ctx.assetPrefix + emb.thumbnail.src)}" alt="" width="${emb.thumbnail.width || 80}" height="${emb.thumbnail.height || 80}" loading="lazy" decoding="async" />`
                : "";
            const imgHtml = emb.image?.src
                ? `<button type="button" class="news-media-btn dc-embed-img-btn" data-lightbox-src="${escapeHtml(ctx.assetPrefix + emb.image.src)}" data-lightbox-alt="${escapeHtml(cleanTitle || "Вложение")}">
                      <img src="${escapeHtml(ctx.assetPrefix + emb.image.src)}"${emb.image.width && emb.image.height ? ` width="${emb.image.width}" height="${emb.image.height}"` : ""} alt="" loading="lazy" decoding="async" />
                   </button>`
                : "";
            const footerHtml = cleanFooter ? `<div class="dc-embed-footer">${escapeHtml(cleanFooter)}</div>` : "";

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

function renderLinkButtonHtml(btn, ctx) {
    let emojiHtml = "";
    if (btn.emojiId && ctx.emojis?.[btn.emojiId]?.src) {
        emojiHtml = `<img class="dc-emoji" src="${escapeHtml(ctx.assetPrefix + ctx.emojis[btn.emojiId].src)}" alt="" width="18" height="18" loading="lazy" decoding="async" />`;
    } else if (btn.emojiName && !btn.emojiId) {
        emojiHtml = `<span aria-hidden="true">${escapeHtml(btn.emojiName)}</span>`;
    }
    return `<a class="dc-v2-btn" href="${escapeHtml(btn.url)}" target="_blank" rel="noopener noreferrer">${emojiHtml}<span>${escapeHtml(btn.label || "Открыть")}</span><span aria-hidden="true">↗</span></a>`;
}

function renderComponentsHtml(components, post, ctx, { eagerFirst = false } = {}) {
    if (!Array.isArray(components) || components.length === 0) return "";
    let usedEager = !eagerFirst;

    const renderList = list =>
        (list || [])
            .map(comp => {
                if (!comp) return "";

                if (comp.type === 17) {
                    const accent = embedColorHex(comp.accentColor);
                    const style = accent ? ` style="--dc-accent:${accent}"` : "";
                    const accentCls = accent ? "" : " no-accent";
                    const inner = renderList(comp.components);
                    if (!inner) return "";
                    return `<div class="dc-v2-container${accentCls}${comp.spoiler ? " is-spoiler" : ""}"${style}>${inner}</div>`;
                }

                if (comp.type === 9) {
                    const textHtml = renderList(comp.components);
                    let accHtml = "";
                    if (comp.accessory?.type === 11 && comp.accessory.media?.src) {
                        const m = comp.accessory.media;
                        const src = `${ctx.assetPrefix}${m.src.replace(/^\/+/, "")}`;
                        const alt = comp.accessory.description ? escapeHtml(comp.accessory.description) : "Миниатюра";
                        const dims = m.width && m.height ? ` width="${m.width}" height="${m.height}"` : "";
                        const sp = comp.accessory.spoiler ? " is-media-spoiler" : "";
                        accHtml = `<button type="button" class="news-media-btn dc-v2-thumb${sp}" data-lightbox-src="${escapeHtml(src)}" data-lightbox-alt="${alt}" aria-label="Увеличить изображение">
                            <img src="${escapeHtml(src)}"${dims} alt="${alt}" loading="lazy" decoding="async" />
                        </button>`;
                    } else if (comp.accessory?.type === 2 && comp.accessory.url) {
                        accHtml = renderLinkButtonHtml(comp.accessory, ctx);
                    }
                    return `<div class="dc-v2-section">
                        <div class="dc-v2-section-body">${textHtml}</div>
                        ${accHtml ? `<div class="dc-v2-section-acc">${accHtml}</div>` : ""}
                    </div>`;
                }

                if (comp.type === 10) {
                    const html = renderDiscordMarkdown(comp.content, ctx);
                    return html ? `<div class="news-prose">${html}</div>` : "";
                }

                if (comp.type === 11 && comp.media?.src) {
                    const m = comp.media;
                    const src = `${ctx.assetPrefix}${m.src.replace(/^\/+/, "")}`;
                    const alt = comp.description ? escapeHtml(comp.description) : "Изображение";
                    const dims = m.width && m.height ? ` width="${m.width}" height="${m.height}"` : "";
                    return `<button type="button" class="news-media-btn dc-v2-thumb${comp.spoiler ? " is-media-spoiler" : ""}" data-lightbox-src="${escapeHtml(src)}" data-lightbox-alt="${alt}">
                        <img src="${escapeHtml(src)}"${dims} alt="${alt}" loading="lazy" decoding="async" />
                    </button>`;
                }

                if (comp.type === 12 && Array.isArray(comp.items)) {
                    const useEager = !usedEager;
                    usedEager = true;
                    return renderMediaCollectionHtml(comp.items, post, ctx.assetPrefix, { eagerFirst: useEager });
                }

                if (comp.type === 13) {
                    const sizeText = comp.size ? ` · ${formatBytes(comp.size)}` : "";
                    return `<div class="news-files"><a class="news-file-chip" href="${escapeHtml(post.discordUrl)}" target="_blank" rel="noopener noreferrer">
                        <span class="news-file-ic" aria-hidden="true">📎</span>
                        <span class="news-file-meta">
                            <strong>${escapeHtml(comp.filename || "Файл")}</strong>
                            <small>Файл в Discord${escapeHtml(sizeText)} ↗</small>
                        </span>
                    </a></div>`;
                }

                if (comp.type === 14) {
                    const spClass = comp.spacing === 2 ? "sp-2" : "sp-1";
                    return comp.divider !== false
                        ? `<hr class="dc-v2-sep ${spClass}" />`
                        : `<div class="dc-v2-spacer ${spClass}" aria-hidden="true"></div>`;
                }

                if (comp.type === 1 && Array.isArray(comp.buttons) && comp.buttons.length > 0) {
                    return `<div class="dc-v2-actions">${comp.buttons.map(b => renderLinkButtonHtml(b, ctx)).join("")}</div>`;
                }

                return "";
            })
            .filter(Boolean)
            .join("\n");

    const rendered = renderList(components);
    return rendered ? `<div class="dc-v2-root">${rendered}</div>` : "";
}

function findFirstComponentImage(components = [], { skipSpoilers = false } = {}) {
    let fallbackThumb = null;
    const walk = list => {
        for (const c of list || []) {
            if (!c) continue;
            if (skipSpoilers && c.spoiler) continue;
            if (c.type === 12 && Array.isArray(c.items)) {
                const img = c.items.find(it => it.kind === "image" && it.src && (!skipSpoilers || !it.spoiler));
                if (img) return { src: img.src, width: img.width, height: img.height };
            }
            if (!fallbackThumb) {
                if (c.type === 11 && c.media?.src) fallbackThumb = { src: c.media.src, width: c.media.width, height: c.media.height };
                else if (c.accessory?.type === 11 && c.accessory.media?.src && (!skipSpoilers || !c.accessory.spoiler)) {
                    fallbackThumb = { src: c.accessory.media.src, width: c.accessory.media.width, height: c.accessory.media.height };
                }
            }
            if (Array.isArray(c.components)) {
                const nested = walk(c.components);
                if (nested) return nested;
            }
        }
        return null;
    };
    return walk(components) || fallbackThumb;
}

const HOME_NEWS_FALLBACK_SCENES = [
    { src: "assets/meadow.webp", width: 760, height: 507 },
    { src: "assets/rainbow.webp", width: 760, height: 324 },
    { src: "assets/copper.webp", width: 800, height: 342 },
];

function getPostCoverImage(post, { skipSpoilers = false, includeEmbedThumb = false } = {}) {
    const attImg = (post.attachments || []).find(a => a.type === "image" && a.src && (!skipSpoilers || !a.spoiler));
    const compImg = findFirstComponentImage(post.components, { skipSpoilers });
    const embImg =
        (post.embeds || []).find(e => e.image?.src)?.image ||
        (includeEmbedThumb ? (post.embeds || []).find(e => e.thumbnail?.src)?.thumbnail : null);
    return attImg || compImg || embImg || null;
}

function renderAuthorAvatar(post, assetPrefix) {
    if (post.author?.avatar) {
        return `<img class="news-avatar" src="${escapeHtml(assetPrefix + post.author.avatar)}" width="40" height="40" alt="" loading="lazy" decoding="async" />`;
    }
    const letter = escapeHtml((post.author?.name || "A").slice(0, 1).toUpperCase());
    return `<span class="news-avatar news-avatar-fallback" aria-hidden="true">${letter}</span>`;
}

function renderCardHeaderHtml(post, ctx, siteUrl, { isSingle = false } = {}) {
    const assetPrefix = isSingle ? "../../" : ctx.assetPrefix;
    const postRelUrl = `./${post.id}/`;
    const postAbsUrl = `${siteUrl}/news/${post.id}/`;
    const dateMsk = formatMskDate(post.timestamp, { includeTime: true });
    const editedBadge = post.editedTimestamp ? ` <span class="news-edited" title="Изменено">(изм.)</span>` : "";
    const forwardedBadge = post.forwarded ? `<span class="news-forwarded">Переслано</span>` : "";

    const tagHtml = isSingle
        ? `<a class="news-tag tag-${escapeHtml(post.category)}" href="../?tag=${escapeHtml(post.category)}" title="Показать только: ${escapeHtml(post.categoryLabel)}">
               <span class="news-tag-dot" aria-hidden="true"></span>
               <span>${escapeHtml(post.categoryLabel)}</span>
           </a>`
        : `<button type="button" class="news-tag tag-${escapeHtml(post.category)}" data-filter-tag="${escapeHtml(post.category)}" title="Показать только: ${escapeHtml(post.categoryLabel)}">
               <span class="news-tag-dot" aria-hidden="true"></span>
               <span>${escapeHtml(post.categoryLabel)}</span>
           </button>`;

    const dateHtml = isSingle
        ? `<span class="news-date-link">
               <time datetime="${escapeHtml(post.timestamp)}" data-post-time>${escapeHtml(dateMsk)}</time>${editedBadge}
           </span>`
        : `<a class="news-date-link" href="${escapeHtml(postRelUrl)}" title="Открыть страницу новости">
               <time datetime="${escapeHtml(post.timestamp)}" data-post-time>${escapeHtml(dateMsk)}</time>${editedBadge}
           </a>`;

    const openBtnHtml = isSingle ? "" : `<a class="news-action-btn" href="${escapeHtml(postRelUrl)}">Открыть</a>`;
    const copyLabel = isSingle ? "Скопировать ссылку" : "Ссылка";
    const discordLabel = isSingle ? "Открыть в Discord" : "Discord";

    return `<header class="news-card-head">
        <div class="news-author">
            ${renderAuthorAvatar(post, assetPrefix)}
            <div class="news-author-meta">
                <span class="news-author-name">${escapeHtml(post.author?.name || "ALTRUM")}</span>
                ${dateHtml}
            </div>
        </div>
        <div class="news-head-controls">
            ${forwardedBadge}
            ${tagHtml}
            <div class="news-card-actions">
                ${openBtnHtml}
                <button type="button" class="news-action-btn news-copy-btn" data-copy-url="${escapeHtml(postAbsUrl)}" aria-label="Скопировать ссылку на новость">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                    <span>${copyLabel}</span>
                </button>
                <a class="news-action-btn news-discord-btn" href="${escapeHtml(post.discordUrl)}" target="_blank" rel="noopener noreferrer" title="Открыть оригинал в Discord">
                    <span>${discordLabel}</span>
                    <span aria-hidden="true">↗</span>
                </a>
            </div>
        </div>
    </header>`;
}

function renderPostCard(post, ctx, siteUrl, { eagerFirst = false } = {}) {
    const bodyHtml = renderDiscordMarkdown(post.content, ctx);
    const componentsHtml = renderComponentsHtml(post.components, post, ctx, { eagerFirst });
    const embedsHtml = renderEmbedsHtml(post, ctx);
    const mediaHtml = renderAttachmentsHtml(post, ctx.assetPrefix, { eagerFirst: eagerFirst && !componentsHtml });

    return `<article class="news-card" data-id="${escapeHtml(post.id)}" data-category="${escapeHtml(post.category)}">
    ${renderCardHeaderHtml(post, ctx, siteUrl, { isSingle: false })}
    <div class="news-card-body">
        ${bodyHtml ? `<div class="news-prose">${bodyHtml}</div>` : ""}
        ${componentsHtml}
        ${embedsHtml}
        ${mediaHtml}
    </div>
</article>`;
}

function buildHeadCommon({ title, desc, canonical, ogType = "website", ogImage, ogWidth, ogHeight, ogAlt, jsonLd, rootPrefix }) {
    const ogDimsHtml = [
        ogWidth ? `<meta property="og:image:width" content="${ogWidth}" />` : "",
        ogHeight ? `<meta property="og:image:height" content="${ogHeight}" />` : "",
        ogAlt ? `<meta property="og:image:alt" content="${escapeHtml(ogAlt)}" />` : "",
    ]
        .filter(Boolean)
        .join("\n        ");

    return `<!doctype html>
<html lang="ru-RU" data-sky="night">
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${escapeHtml(title)}</title>
        <meta name="description" content="${escapeHtml(desc)}" />
        <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />
        <link rel="canonical" href="${escapeHtml(canonical)}" />
        <link rel="alternate" type="text/markdown" href="${rootPrefix}llms.txt" title="ALTRUM — LLM Context" />
        <meta property="og:type" content="${escapeHtml(ogType)}" />
        <meta property="og:site_name" content="ALTRUM" />
        <meta property="og:locale" content="ru_RU" />
        <meta property="og:title" content="${escapeHtml(title)}" />
        <meta property="og:description" content="${escapeHtml(desc)}" />
        <meta property="og:url" content="${escapeHtml(canonical)}" />
        <meta property="og:image" content="${escapeHtml(ogImage)}" />
        ${ogDimsHtml}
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
                    s = localStorage.getItem("altrum-sky");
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

function pickHomeNewsPosts(posts) {
    const chosen = [];
    const seen = new Set();

    for (const ch of NEWS_CHANNELS) {
        const match = posts.find(p => p.category === ch.slug);
        if (match && !seen.has(match.id)) {
            chosen.push(match);
            seen.add(match.id);
        }
    }

    for (const p of posts) {
        if (chosen.length >= NEWS_CHANNELS.length) break;
        if (!seen.has(p.id)) {
            chosen.push(p);
            seen.add(p.id);
        }
    }

    return chosen;
}

function renderHomeNewsSection(posts) {
    const latest = pickHomeNewsPosts(posts);
    const total = posts.length;

    const cardsHtml =
        latest.length > 0
            ? `<div class="home-news-grid">
                        ${latest
                            .map((p, idx) => {
                                const dateShort = formatMskDate(p.timestamp, { includeTime: false });
                                let bodyPreview = p.plainContent || "";
                                const titlePrefix = (p.title || "").replace(/…$/, "").trim();
                                if (titlePrefix && bodyPreview.toLowerCase().startsWith(titlePrefix.toLowerCase())) {
                                    let rest = bodyPreview.slice(titlePrefix.length);
                                    if (p.title.endsWith("…")) {
                                        const stop = rest.search(/[.!?\n]/);
                                        if (stop >= 0) rest = rest.slice(stop + 1);
                                    }
                                    bodyPreview = rest.replace(/^[\s.:;—–-]+/, "");
                                }
                                const previewText = trimExcerpt(
                                    bodyPreview || `${p.categoryLabel} сервера Minecraft ALTRUM — подробности внутри новости.`,
                                    160,
                                );

                                const cover = getPostCoverImage(p, { skipSpoilers: true, includeEmbedThumb: true });
                                const fallback = HOME_NEWS_FALLBACK_SCENES[idx % HOME_NEWS_FALLBACK_SCENES.length];
                                const sceneImg = cover?.src ? cover : fallback;
                                const imgSrc = escapeHtml(sceneImg.src.replace(/^\/+/, ""));
                                const dims = sceneImg.width && sceneImg.height ? ` width="${sceneImg.width}" height="${sceneImg.height}"` : "";
                                const imgAlt = escapeHtml(p.title);

                                return `<a class="home-news-card cat-${escapeHtml(p.category)}" href="news/${escapeHtml(p.id)}/">
                            <div class="home-news-scene">
                                <img class="home-news-ambient" src="${imgSrc}" alt="" aria-hidden="true" loading="lazy" decoding="async" />
                                <img class="home-news-img" src="${imgSrc}"${dims} loading="lazy" decoding="async" alt="${imgAlt}" />
                                <span class="home-news-badge tag-${escapeHtml(p.category)}"><i></i><span>${escapeHtml(p.categoryLabel)}</span></span>
                                <span class="home-news-date-pill">${escapeHtml(dateShort)}</span>
                            </div>
                            <div class="home-news-copy">
                                <h3>${escapeHtml(p.title)}</h3>
                                <p>${escapeHtml(previewText)}</p>
                                <span class="home-news-go" aria-hidden="true">↗</span>
                            </div>
                        </a>`;
                            })
                            .join("\n                        ")}
                    </div>`
            : "";

    return `${cardsHtml}
                    <div class="wiki-strip">
                        <div class="wiki-strip-copy">
                            <strong>Все обновления, пресса и ивенты сервера</strong>
                            <span>${total > 0 ? `На сайте уже ${total} публикаций из Discord — с фильтром по категориям и поиском.` : "Свежие посты из новостных каналов Discord обновляются автоматически."}</span>
                        </div>
                        <div class="wiki-strip-links">
                            <a class="btn btn-main btn-sm" href="news/">Перейти в новости →</a>
                            <a class="wiki-chip home-news-chip tag-news" href="news/?tag=news"><i></i><span>Новости</span></a>
                            <a class="wiki-chip home-news-chip tag-press" href="news/?tag=press"><i></i><span>Пресса</span></a>
                            <a class="wiki-chip home-news-chip tag-events" href="news/?tag=events"><i></i><span>Ивенты</span></a>
                        </div>
                    </div>`;
}

function updateHomeNewsBlock(posts) {
    const indexPath = join(root, "index.html");
    if (!existsSync(indexPath)) return;
    const html = readFileSync(indexPath, "utf8");
    if (!html.includes("<!-- LAYOUT:HOME_NEWS -->")) return;
    const updated = replaceSection(html, "HOME_NEWS", renderHomeNewsSection(posts));
    if (updated !== html) {
        writeFileSync(indexPath, updated);
    }
}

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
                collectComponentsText(p.components),
                ...(p.embeds || []).flatMap(e => [e.title, e.description, ...(e.fields || []).map(f => `${f.name}\n${f.value}`)]),
            ]
                .filter(Boolean)
                .join("\n"),
            listCtx,
        );
        const excerpt = trimExcerpt(plainContent || `${categoryLabel} сервера Minecraft ALTRUM.`, 160);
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
                <p>Лента синхронизируется с каналами Discord автоматически. Загляните чуть позже или откройте <a href="https://discord.gg/7jnWGDB2fP" target="_blank" rel="noopener">Discord-сервер ALTRUM</a>.</p>
            </div>`;

    const remainingCount = Math.max(0, posts.length - INITIAL_SSR_COUNT);

    const listHeader = renderHeader(headerTpl, { rootPrefix: "../", active: "news", isSolid: true });
    const listFooter = renderFooter(footerTpl, { rootPrefix: "../" });

    const listLd = JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "CollectionPage",
                name: "Новости сервера — ALTRUM (ранее ASTRUM) · Ванильный сервер Minecraft",
                url: `${SITE}/news/`,
                description: "Новости, пресса и анонсы ивентов ванильного сервера Minecraft ALTRUM (Альтрум, ранее ASTRUM) из официального Discord.",
                inLanguage: "ru-RU",
                isPartOf: {
                    "@type": "WebSite",
                    name: "ALTRUM",
                    alternateName: ["Альтрум", "Altrum", "ASTRUM", "Аструм", "Astrum"],
                    url: `${SITE}/`,
                },
            },
            {
                "@type": "BreadcrumbList",
                itemListElement: [
                    { "@type": "ListItem", position: 1, name: "ALTRUM", item: `${SITE}/` },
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
        title: "Новости сервера — ALTRUM (ранее ASTRUM) · Обновления, пресса и ивенты",
        desc: "Свежие новости ванильного сервера Minecraft ALTRUM (Альтрум, ранее ASTRUM): объявления администрации, серверная пресса и анонсы ивентов из Discord.",
        canonical: `${SITE}/news/`,
        ogImage: `${SITE}/assets/og.jpg`,
        ogWidth: 1200,
        ogHeight: 630,
        ogAlt: "ALTRUM — новости сервера Minecraft, пресса и ивенты",
        jsonLd: listLd,
        rootPrefix: "../",
    })}
    <body>
        <canvas id="fx" aria-hidden="true"></canvas>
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
        <script src="../assets/fx.js" defer></script>
        <script src="../assets/site-header.js" defer></script>
        <script src="../assets/rebrand-notice.js" defer></script>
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

        const chosenImg = getPostCoverImage(post);
        const ogImage = chosenImg?.src ? `${SITE}/${chosenImg.src.replace(/^\/+/, "")}` : `${SITE}/assets/og.jpg`;
        const ogWidth = chosenImg?.src ? chosenImg.width || undefined : 1200;
        const ogHeight = chosenImg?.src ? chosenImg.height || undefined : 630;
        const authorName = post.author?.name || "ALTRUM";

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
                        "@type": authorName === "ALTRUM" ? "Organization" : "Person",
                        name: authorName,
                    },
                    publisher: {
                        "@type": "Organization",
                        name: "ALTRUM",
                        alternateName: ["Альтрум", "Altrum", "ASTRUM", "Аструм", "Astrum"],
                        url: `${SITE}/`,
                        logo: { "@type": "ImageObject", url: `${SITE}/assets/logo.webp?v=20261112-1` },
                    },
                },
                {
                    "@type": "BreadcrumbList",
                    itemListElement: [
                        { "@type": "ListItem", position: 1, name: "ALTRUM", item: `${SITE}/` },
                        { "@type": "ListItem", position: 2, name: "Новости", item: `${SITE}/news/` },
                        { "@type": "ListItem", position: 3, name: post.title, item: postCanonical },
                    ],
                },
            ],
        });

        const bodyHtml = renderDiscordMarkdown(post.content, articleCtx);
        const componentsHtml = renderComponentsHtml(post.components, post, articleCtx, { eagerFirst: true });
        const embedsHtml = renderEmbedsHtml(post, articleCtx);
        const mediaHtml = renderAttachmentsHtml(post, "../../", { eagerFirst: !componentsHtml });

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
            title: `${post.title} — Новости ALTRUM`,
            desc: post.excerpt,
            canonical: postCanonical,
            ogType: "article",
            ogImage,
            ogWidth,
            ogHeight,
            ogAlt: post.title,
            jsonLd: articleLd,
            rootPrefix: "../../",
        })}
    <body>
        <canvas id="fx" aria-hidden="true"></canvas>
        <!-- LAYOUT:HEADER -->
        ${articleHeader}
        <!-- /LAYOUT:HEADER -->

        <main class="news-page news-single-page">
            <div class="wrap">
                <div class="news-single-wrap">
                    <nav class="news-breadcrumbs" aria-label="Навигация по разделу новостей">
                        <a href="../" class="news-back-btn">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
                            <span>Все новости</span>
                        </a>
                        <a href="../?tag=${escapeHtml(post.category)}" class="news-crumb-btn tag-${escapeHtml(post.category)}" title="Показать все посты из категории «${escapeHtml(post.categoryLabel)}»">
                            <span class="news-tag-dot" aria-hidden="true"></span>
                            <span>${escapeHtml(post.categoryLabel)}</span>
                            <svg class="news-crumb-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>
                        </a>
                    </nav>

                    <article class="news-card news-article">
                        ${renderCardHeaderHtml(post, articleCtx, SITE, { isSingle: true })}

                        <h1 class="news-article-title sr-only">${escapeHtml(post.title)}</h1>

                        <div class="news-card-body">
                            ${bodyHtml ? `<div class="news-prose">${bodyHtml}</div>` : ""}
                            ${componentsHtml}
                            ${embedsHtml}
                            ${mediaHtml}
                        </div>
                    </article>

                    ${prevNextHtml}
                </div>
            </div>
        </main>

        <!-- LAYOUT:FOOTER -->
        ${articleFooter}
        <!-- /LAYOUT:FOOTER -->
        ${LIGHTBOX_AND_TOAST_HTML}
        <script src="../../assets/fx.js" defer></script>
        <script src="../../assets/site-header.js" defer></script>
        <script src="../../assets/rebrand-notice.js" defer></script>
        <script src="../app.js" defer></script>
    </body>
</html>
`;

        if (analyticsTpl) pageHtml = syncAnalytics(pageHtml, analyticsTpl);
        const postDir = join(here, post.id);
        mkdirSync(postDir, { recursive: true });
        writeFileSync(join(postDir, "index.html"), pageHtml);
    }

    updateHomeNewsBlock(posts);

    console.log(`Новости: ${posts.length} постов · ${SITE}/news/`);
    return posts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    buildNews();
}
