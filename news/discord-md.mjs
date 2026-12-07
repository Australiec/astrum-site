/**
 * Безопасный конвертер Discord Markdown, упоминаний, таймстампов и эмбедов в HTML.
 * Сначала экранирует опасные символы HTML, затем аккуратно применяет разметку Discord.
 */

export function escapeHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function isSafeHttpUrl(url) {
    try {
        const parsed = new URL(url);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
        return false;
    }
}

export function formatMskDate(isoOrUnixSec, { includeTime = true } = {}) {
    const date = typeof isoOrUnixSec === "number" ? new Date(isoOrUnixSec * 1000) : new Date(isoOrUnixSec);
    if (Number.isNaN(date.getTime())) return "";
    const opts = includeTime
        ? {
              timeZone: "Europe/Moscow",
              day: "numeric",
              month: "long",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
          }
        : {
              timeZone: "Europe/Moscow",
              day: "numeric",
              month: "long",
              year: "numeric",
          };
    return new Intl.DateTimeFormat("ru-RU", opts).format(date);
}

function formatDiscordTimestampFallback(unixSec, style) {
    const date = new Date(unixSec * 1000);
    if (Number.isNaN(date.getTime())) return "";
    switch (style) {
        case "t":
            return new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" }).format(date);
        case "T":
            return new Intl.DateTimeFormat("ru-RU", {
                timeZone: "Europe/Moscow",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
            }).format(date);
        case "d":
            return new Intl.DateTimeFormat("ru-RU", {
                timeZone: "Europe/Moscow",
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
            }).format(date);
        case "D":
            return formatMskDate(unixSec, { includeTime: false });
        case "F":
            return new Intl.DateTimeFormat("ru-RU", {
                timeZone: "Europe/Moscow",
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
            }).format(date);
        case "f":
        case "R":
        default:
            return formatMskDate(unixSec, { includeTime: true }) + " МСК";
    }
}

function roleColorHex(colorNum) {
    if (!colorNum || typeof colorNum !== "number" || colorNum <= 0) return "";
    return `#${colorNum.toString(16).padStart(6, "0")}`;
}

/**
 * Превращает текст сообщения Discord в безопасный HTML.
 *
 * @param {string} rawText
 * @param {object} ctx
 * @param {string} [ctx.assetPrefix="../"] Префикс до корня сайта для локальных картинок эмодзи
 * @param {Record<string, string>} [ctx.users]
 * @param {Record<string, { name: string, color?: number }>} [ctx.roles]
 * @param {Record<string, string>} [ctx.channels]
 * @param {Record<string, { src: string, name: string }>} [ctx.emojis]
 */
export function renderDiscordMarkdown(rawText, ctx = {}) {
    const text = String(rawText ?? "").replace(/\r\n/g, "\n").trim();
    if (!text) return "";

    const assetPrefix = ctx.assetPrefix ?? "../";
    const users = ctx.users || {};
    const roles = ctx.roles || {};
    const channels = ctx.channels || {};
    const emojis = ctx.emojis || {};

    const tokens = [];
    const stash = html => {
        const key = `\u0000TOK${tokens.length}\u0000`;
        tokens.push(html);
        return key;
    };

    // 1. Защищаем многострочные и строчные блоки кода
    let work = text.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
        const cleanCode = escapeHtml(code.replace(/\n$/, ""));
        const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : "";
        return stash(`<pre class="dc-pre"><code${langAttr}>${cleanCode}</code></pre>`);
    });

    work = work.replace(/`([^`\n]+)`/g, (_, code) => {
        return stash(`<code class="dc-code">${escapeHtml(code)}</code>`);
    });

    // 2. Защищаем ссылки [текст](url), <url> и голые URL до экранирования/форматирования
    work = work.replace(/\[([^\]\n]+)\]\(<?(https?:\/\/[^\s>)]+)>?\)/g, (full, label, url) => {
        if (!isSafeHttpUrl(url)) return full;
        return stash(
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`,
        );
    });

    work = work.replace(/<(https?:\/\/[^\s>]+)>/g, (full, url) => {
        if (!isSafeHttpUrl(url)) return full;
        return stash(
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`,
        );
    });

    // 3. Токены Discord (упоминания, каналы, роли, эмодзи, таймстампы)
    work = work.replace(/<@!?(\d+)>/g, (_, id) => {
        const name = users[id] || "участник";
        return stash(`<span class="dc-mention">@${escapeHtml(name)}</span>`);
    });

    work = work.replace(/<@&(\d+)>/g, (_, id) => {
        const role = roles[id];
        const name = role?.name || "роль";
        const color = roleColorHex(role?.color);
        const style = color ? ` style="--dc-role:${color}"` : "";
        return stash(`<span class="dc-mention dc-role"${style}>@${escapeHtml(name)}</span>`);
    });

    work = work.replace(/<#(\d+)>/g, (_, id) => {
        const name = channels[id] || "канал";
        return stash(`<span class="dc-mention dc-channel">#${escapeHtml(name)}</span>`);
    });

    work = work.replace(/<(a?):([a-zA-Z0-9_]+):(\d+)>/g, (_, animated, name, id) => {
        const local = emojis[id];
        const ext = animated ? "gif" : "webp";
        const src = local?.src
            ? `${assetPrefix}${local.src.replace(/^\/+/, "")}`
            : `https://cdn.discordapp.com/emojis/${id}.${ext}?size=48`;
        return stash(
            `<img class="dc-emoji" src="${escapeHtml(src)}" alt=":${escapeHtml(name)}:" title=":${escapeHtml(name)}:" width="20" height="20" loading="lazy" decoding="async">`,
        );
    });

    work = work.replace(/<t:(-?\d+)(?::([tTdDfFR]))?>/g, (_, rawTs, style = "f") => {
        const ts = Number(rawTs);
        const iso = new Date(ts * 1000).toISOString();
        const fallback = formatDiscordTimestampFallback(ts, style);
        return stash(
            `<time class="dc-time" datetime="${escapeHtml(iso)}" data-ts="${ts}" data-style="${escapeHtml(style)}">${escapeHtml(fallback)}</time>`,
        );
    });

    // 4. Голые URL вне тегов/токенов
    work = work.replace(/(^|[\s(*~|])(https?:\/\/[^\s<>"\u0000]+)/g, (full, prefix, rawUrl) => {
        let url = rawUrl;
        let suffix = "";
        while (/[.,!?;:)\]*~|]$/.test(url)) {
            if (url.endsWith(")") && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) {
                break;
            }
            suffix = url.slice(-1) + suffix;
            url = url.slice(0, -1);
        }
        if (!isSafeHttpUrl(url)) return full;
        const display = url.length > 64 ? url.slice(0, 61) + "…" : url;
        return `${prefix}${stash(`<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(display)}</a>`)}${suffix}`;
    });

    // 5. Экранируем весь оставшийся текст
    work = escapeHtml(work);

    // 6. Форматирование инлайн-элементов (сначала внутри одной строки)
    const formatInline = s =>
        s
            .replace(/\|\|([\s\S]+?)\|\|/g, '<button type="button" class="dc-spoiler" aria-pressed="false" title="Нажмите, чтобы открыть спойлер">$1</button>')
            .replace(/\*\*\*([^*\n]+?)\*\*\*/g, "<strong><em>$1</em></strong>")
            .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
            .replace(/__([^_\n]+?)__/g, "<u>$1</u>")
            .replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>")
            .replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, "$1<em>$2</em>")
            .replace(/~~([^~\n]+?)~~/g, "<s>$1</s>")
            .replace(/(^|\s)(@(?:everyone|here))\b/g, '$1<span class="dc-mention">$2</span>');

    // 7. Блочный разбор построчно
    const lines = work.split("\n");
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
            i++;
            continue;
        }

        // Изолированный блок кода
        if (/^\u0000TOK\d+\u0000$/.test(trimmed) && tokens[Number(trimmed.slice(4, -1))]?.startsWith("<pre")) {
            blocks.push(trimmed);
            i++;
            continue;
        }

        // Многострочная цитата >>> до конца сообщения
        if (/^&gt;&gt;&gt;\s?/.test(line)) {
            const rest = [line.replace(/^&gt;&gt;&gt;\s?/, ""), ...lines.slice(i + 1)];
            const inner = rest.map(l => formatInline(l)).join("<br>");
            blocks.push(`<blockquote class="dc-quote">${inner}</blockquote>`);
            break;
        }

        // Обычная цитата >
        if (/^&gt;\s?/.test(line)) {
            const qLines = [];
            while (i < lines.length && /^&gt;\s?/.test(lines[i])) {
                qLines.push(formatInline(lines[i].replace(/^&gt;\s?/, "")));
                i++;
            }
            blocks.push(`<blockquote class="dc-quote">${qLines.join("<br>")}</blockquote>`);
            continue;
        }

        // Подзаголовок Discord -#
        if (/^-#\s+/.test(line)) {
            blocks.push(`<p class="dc-subtext">${formatInline(line.replace(/^-#\s+/, ""))}</p>`);
            i++;
            continue;
        }

        // Заголовки #, ##, ###
        const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
        if (hMatch) {
            const lvl = Math.min(4, hMatch[1].length + 2);
            blocks.push(`<h${lvl} class="dc-h">${formatInline(hMatch[2])}</h${lvl}>`);
            i++;
            continue;
        }

        // Горизонтальная черта
        if (/^-{3,}$/.test(trimmed)) {
            blocks.push("<hr>");
            i++;
            continue;
        }

        // Маркированный список
        if (/^\s*[-*•]\s+/.test(line)) {
            const items = [];
            while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
                items.push(`<li>${formatInline(lines[i].replace(/^\s*[-*•]\s+/, ""))}</li>`);
                i++;
            }
            blocks.push(`<ul>${items.join("")}</ul>`);
            continue;
        }

        // Нумерованный список
        if (/^\s*\d+\.\s+/.test(line)) {
            const items = [];
            while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
                items.push(`<li>${formatInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
                i++;
            }
            blocks.push(`<ol>${items.join("")}</ol>`);
            continue;
        }

        // Обычный абзац (до пустой строки или нового блочного элемента)
        const pLines = [];
        while (
            i < lines.length &&
            lines[i].trim() !== "" &&
            !/^(&gt;\s?|&gt;&gt;&gt;\s?|-#\s+|#{1,3}\s+|-{3,}$|\s*[-*•]\s+|\s*\d+\.\s+)/.test(lines[i]) &&
            !(/^\u0000TOK\d+\u0000$/.test(lines[i].trim()) && tokens[Number(lines[i].trim().slice(4, -1))]?.startsWith("<pre"))
        ) {
            pLines.push(formatInline(lines[i]));
            i++;
        }
        if (pLines.length > 0) {
            blocks.push(`<p>${pLines.join("<br>")}</p>`);
        }
    }

    // 8. Возвращаем сохранённые токены (поддерживаем токены, оказавшиеся внутри токенов? нет, 1 проход достаточен)
    let html = blocks.join("\n");
    html = html.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? "");
    return html;
}

/**
 * Превращает текст Discord в чистую строку (для <title>, <meta description>, поиска).
 */
export function discordToPlainText(rawText, ctx = {}) {
    const users = ctx.users || {};
    const roles = ctx.roles || {};
    const channels = ctx.channels || {};

    return String(rawText ?? "")
        .replace(/\r\n/g, "\n")
        .replace(/```[a-zA-Z0-9_+-]*\n?([\s\S]*?)```/g, " $1 ")
        .replace(/`([^`\n]+)`/g, "$1")
        .replace(/\[([^\]\n]+)\]\(<?https?:\/\/[^\s>)]+>?\)/g, "$1")
        .replace(/<@!?(\d+)>/g, (_, id) => `@${users[id] || "участник"}`)
        .replace(/<@&(\d+)>/g, (_, id) => `@${roles[id]?.name || "роль"}`)
        .replace(/<#(\d+)>/g, (_, id) => `#${channels[id] || "канал"}`)
        .replace(/<a?:([a-zA-Z0-9_]+):\d+>/g, "")
        .replace(/<t:(-?\d+)(?::[tTdDfFR])?>/g, (_, ts) => formatMskDate(Number(ts), { includeTime: false }))
        .replace(/\|\|([\s\S]+?)\|\|/g, "$1")
        .replace(/^\s*(?:-#\s+|#{1,3}\s+|>{1,3}\s?|[-*•]\s+|\d+\.\s+)/gm, "")
        .replace(/^\s*-{3,}\s*$/gm, " ")
        .replace(/\*\*\*|\*\*|__|~~|[*`]/g, "")
        .replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, "$1$2")
        .replace(/\s+/g, " ")
        .trim();
}

/**
 * Извлекает аккуратный заголовок новости из сообщения Discord.
 */
export function extractPostTitle(post, ctx = {}) {
    const raw = String(post.content ?? "").replace(/\r\n/g, "\n");
    const lines = raw
        .split("\n")
        .map(l => l.trim())
        .filter(Boolean);

    // Пропускаем первую строку, если она состоит только из пингов (@everyone, @here, <@&...>)
    const meaningfulLines = lines.filter(line => {
        const withoutPings = line
            .replace(/@(?:everyone|here)/g, "")
            .replace(/<@&?\d+>/g, "")
            .replace(/<a?:[a-zA-Z0-9_]+:\d+>/g, "")
            .trim();
        return withoutPings.length > 0;
    });

    const firstLine = meaningfulLines[0] || "";
    if (firstLine) {
        const headingMatch = firstLine.match(/^#{1,3}\s+(.+)$/);
        const boldLineMatch = firstLine.match(/^\*\*(.+?)\*\*$/);
        const candidate = discordToPlainText(headingMatch ? headingMatch[1] : boldLineMatch ? boldLineMatch[1] : firstLine, ctx);
        if (candidate && candidate.length <= 96) {
            return candidate;
        }
        if (candidate) {
            const cut = candidate.slice(0, 78).replace(/\s+\S*$/, "");
            return (cut.length > 32 ? cut : candidate.slice(0, 78)).replace(/[.,;:—–-]+$/, "") + "…";
        }
    }

    const richEmbedTitle = (post.embeds || []).find(e => e.title)?.title;
    if (richEmbedTitle) {
        const plain = discordToPlainText(richEmbedTitle, ctx);
        if (plain) return plain.slice(0, 96);
    }

    const dateShort = formatMskDate(post.timestamp, { includeTime: false });
    return `${post.categoryLabel || "Новость"} от ${dateShort}`;
}

export function trimExcerpt(text, max = 160) {
    const clean = String(text ?? "").replace(/\s+/g, " ").trim();
    if (!clean) return "";
    if (clean.length <= max) return clean;
    const cut = clean.slice(0, max);
    const trimmed = cut.replace(/\s+\S*$/, "");
    return (trimmed.length > 60 ? trimmed : cut).replace(/[.,;:—–-]+$/, "") + "…";
}
