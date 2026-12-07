/**
 * Безопасный конвертер Discord Markdown, упоминаний, таймстампов и Components V2 в HTML.
 * - Удаляет @everyone, @here и упоминания ролей (<@&id>), сохраняя только @пользователей (<@id>).
 * - Экранирует опасные символы HTML, затем применяет разметку Discord.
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

const STANDARD_EMOJI_SHORTCODES = {
    arrows_counterclockwise: "🔄",
    twisted_rightwards_arrows: "🔀",
    left_right_arrow: "↔️",
    arrow_down: "⬇️",
    crystal_ball: "🔮",
    heart: "❤️",
    sparkles: "✨",
    tada: "🎉",
    partying_face: "🥳",
    star2: "🌟",
    star_struck: "🤩",
    sunglasses: "😎",
    melting_face: "🫠",
    rofl: "🤣",
    cry: "😢",
    grimacing: "😬",
    yum: "😋",
    compass: "🧭",
    books: "📚",
    orange_book: "📙",
    page_facing_up: "📄",
    page_with_curl: "📃",
    scroll: "📜",
    clipboard: "📋",
    pencil: "✏️",
    pushpin: "📌",
    gear: "⚙️",
    wrench: "🔧",
    nut_and_bolt: "🔩",
    hammer_and_wrench: "🛠️",
    pick: "⛏️",
    axe: "🪓",
    construction: "🚧",
    bricks: "🧱",
    gem: "💎",
    coin: "🪙",
    moneybag: "💰",
    dollar: "💵",
    chart_with_upwards_trend: "📈",
    chart_with_downwards_trend: "📉",
    bar_chart: "📊",
    bank: "🏦",
    classical_building: "🏛️",
    homes: "🏘️",
    dolls: "🎎",
    ribbon: "🎀",
    roll_of_paper: "🧻",
    clapper: "🎬",
    movie_camera: "🎥",
    performing_arts: "🎭",
    microphone2: "🎙️",
    loudspeaker: "📢",
    bell: "🔔",
    busts_in_silhouette: "👥",
    recycle: "♻️",
    shell: "🐚",
    earth_americas: "🌎",
    globe_with_meridians: "🌐",
    ringed_planet: "🪐",
    dizzy: "💫",
    crossed_swords: "⚔️",
    dagger: "🗡️",
    knife: "🔪",
    package: "📦",
    herb: "🌿",
    white_check_mark: "✅",
    check: "✅",
    x: "❌",
    warning: "⚠️",
    exclamation: "❗",
    question: "❓",
    red_circle: "🔴",
    green_circle: "🟢",
    yellow_circle: "🟡",
    triangular_flag_on_post: "🚩",
    flag_white: "🏳️",
    sweat_drops: "💦",
    bubbles: "🫧",
    snowflake: "❄️",
    snowman: "⛄",
    santa: "🎅",
    jack_o_lantern: "🎃",
    unlock: "🔓",
    lock: "🔒",
    tangerine: "🍊",
    cherries: "🍒",
    blueberries: "🫐",
    grapes: "🍇",
    green_apple: "🍏",
    beer: "🍺",
    handshake: "🤝",
    broom: "🧹",
    volleyball: "🏐",
    jigsaw: "🧩",
    ice_cube: "🧊",
    fish: "🐟",
    pig: "🐷",
    pig_nose: "🐽",
    three: "3️⃣",
    four: "4️⃣",
    envelope_with_arrow: "📩",
    fire: "🔥",
    crescent_moon: "🌙",
    new_moon_with_face: "🌚",
    first_place: "🥇",
    second_place: "🥈",
    third_place: "🥉",
    trophy: "🏆",
    medal: "🏅",
    mag: "🔍",
    mag_right: "🔎",
    oncoming_police_car: "🚔",
    skull: "💀",
    frame_photo: "🖼️",
    rainbow: "🌈",
    clock1: "🕐",
    clock2: "🕑",
    clock3: "🕒",
    clock4: "🕓",
    clock5: "🕔",
    clock10: "🕙",
    clock1030: "🕥",
};

export function replaceEmojiShortcodes(str) {
    return String(str ?? "").replace(/:([a-z0-9_+-]{2,32}):/gi, (full, code) => {
        return STANDARD_EMOJI_SHORTCODES[code] || STANDARD_EMOJI_SHORTCODES[code.toLowerCase()] || full;
    });
}

/**
 * Удаляет @everyone, @here и упоминания ролей (<@&id>), не оставляя лишних пробелов и пустых строк.
 */
function stripMassAndRolePings(text) {
    return text
        .replace(/\|\|[ \t]*(?:<@&\d+>|@(?:everyone|here)\b)[ \t]*\|\|/gi, "")
        .replace(/[ \t]*[|•·][ \t]*(?=(?:<@&\d+>|@(?:everyone|here)\b))/gi, "")
        .replace(/(?:<@&\d+>|(?:^|[^\w@])@(?:everyone|here)\b)[ \t]*[|•·][ \t]*/gi, m => (m[0] && !/^[<@\s]/.test(m[0]) ? m[0] : ""))
        .replace(/<@&\d+>[ \t]*/g, "")
        .replace(/(^|[^\w@])@(?:everyone|here)\b[ \t]*/gi, "$1")
        .replace(/\|\|[ \t]*\|\|/g, "")
        .replace(/^[ \t]*(?:-#|#{1,3}|>{1,3})[ \t]*$/gm, "")
        .replace(/^[ \t]*[,;:|•·–—-]+[ \t]*$/gm, "")
        .replace(/(?<=\S)[ \t]{2,}/g, " ")
        .replace(/[ \t]+$/gm, "")
        .replace(/^\n+/, "")
        .replace(/\n{3,}/g, "\n\n")
        .trimEnd();
}

/**
 * Превращает текст сообщения Discord в безопасный HTML.
 *
 * @param {string} rawText
 * @param {object} ctx
 * @param {string} [ctx.assetPrefix="../"] Префикс до корня сайта для локальных картинок эмодзи
 * @param {Record<string, string>} [ctx.users]
 * @param {Record<string, string>} [ctx.channels]
 * @param {Record<string, { src: string, name: string }>} [ctx.emojis]
 */
export function renderDiscordMarkdown(rawText, ctx = {}) {
    const text = String(rawText ?? "").replace(/\r\n/g, "\n").trim();
    if (!text) return "";

    const assetPrefix = ctx.assetPrefix ?? "../";
    const users = ctx.users || {};
    const channels = ctx.channels || {};
    const emojis = ctx.emojis || {};

    const tokens = [];
    const stash = html => {
        const key = `\u0000TOK${tokens.length}\u0000`;
        tokens.push(html);
        return key;
    };

    // 1. Защищаем многострочные и строчные блоки кода до удаления пингов и экранирования
    let work = text.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
        const cleanCode = escapeHtml(code.replace(/\n$/, ""));
        const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : "";
        return stash(`<pre class="dc-pre"><code${langAttr}>${cleanCode}</code></pre>`);
    });

    work = work.replace(/`([^`\n]+)`/g, (_, code) => {
        return stash(`<code class="dc-code">${escapeHtml(code)}</code>`);
    });

    // 2. Удаляем @everyone, @here и упоминания ролей <@&role_id>
    work = stripMassAndRolePings(work);
    if (!work) return "";

    // 3. Защищаем ссылки [текст](url) и <url> до экранирования/форматирования
    work = work.replace(/\[([^\]\n]+)\]\(<?(https?:\/\/[^\s>)]+)>?(?:\s+"[^"\n]*")?\)/g, (full, label, url) => {
        if (!isSafeHttpUrl(url)) return full;
        const cleanLabel = escapeHtml(label)
            .replace(/\*\*\*([^*\n]+?)\*\*\*/g, "<strong><em>$1</em></strong>")
            .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
            .replace(/__([^_\n]+?)__/g, "<u>$1</u>")
            .replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
        return stash(
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${cleanLabel}</a>`,
        );
    });

    work = work.replace(/<(https?:\/\/[^\s>]+)>/g, (full, url) => {
        if (!isSafeHttpUrl(url)) return full;
        const display = url.length > 64 ? url.slice(0, 61) + "…" : url;
        return stash(
            `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(display)}</a>`,
        );
    });

    // 4. Токены Discord (оставляем только @пользователей, #каналы, эмодзи и таймстампы)
    work = work.replace(/<@!?(\d+)>/g, (_, id) => {
        const name = users[id] || "участник";
        return stash(`<span class="dc-mention">@${escapeHtml(name)}</span>`);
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

    // 5. Голые URL вне тегов/токенов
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

    // 5.5 Заменяем стандартные шорткоды эмодзи (:heart:, :tada:, ...) на Unicode
    work = replaceEmojiShortcodes(work);

    // 6. Экранируем весь оставшийся текст
    work = escapeHtml(work);

    // 7. Форматирование инлайн-элементов
    const formatInline = s =>
        s
            .replace(/\|\|([\s\S]+?)\|\|/g, '<button type="button" class="dc-spoiler" aria-pressed="false" title="Нажмите, чтобы открыть спойлер">$1</button>')
            .replace(/\*\*\*([^*\n]+?)\*\*\*/g, "<strong><em>$1</em></strong>")
            .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
            .replace(/__([^_\n]+?)__/g, "<u>$1</u>")
            .replace(/~~([^~\n]+?)~~/g, "<s>$1</s>")
            .replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>")
            .replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, "$1<em>$2</em>");

    // 8. Блочный разбор построчно (включая вложенные списки и рекурсивные блоки внутри цитат)
    function parseList(linesArr, startIdx) {
        const listMatch = linesArr[startIdx].match(/^(\s*)([-*•]|\d+\.)\s+(.*)$/);
        if (!listMatch) return { html: "", nextIdx: startIdx };

        const baseIndent = listMatch[1].length;
        const isOrdered = /^\d+\.$/.test(listMatch[2]);
        const tag = isOrdered ? "ol" : "ul";
        const items = [];
        let idx = startIdx;

        while (idx < linesArr.length) {
            const m = linesArr[idx].match(/^(\s*)([-*•]|\d+\.)\s+(.*)$/);
            if (!m) break;
            const indent = m[1].length;
            const itemOrdered = /^\d+\.$/.test(m[2]);

            if (indent < baseIndent) break;
            if (indent === baseIndent && itemOrdered !== isOrdered) break;

            if (indent > baseIndent) {
                if (items.length > 0) {
                    const nested = parseList(linesArr, idx);
                    items[items.length - 1] = items[items.length - 1].replace(/<\/li>$/, `${nested.html}</li>`);
                    idx = nested.nextIdx;
                    continue;
                }
            }

            items.push(`<li>${formatInline(m[3])}</li>`);
            idx++;
        }

        return { html: `<${tag}>${items.join("")}</${tag}>`, nextIdx: idx };
    }

    function parseBlocks(linesArr) {
        const blocks = [];
        let i = 0;

        while (i < linesArr.length) {
            const line = linesArr[i];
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

            // Многострочная цитата >>> до конца блока
            if (/^\s*&gt;&gt;&gt;\s?/.test(line)) {
                const rest = [line.replace(/^\s*&gt;&gt;&gt;\s?/, ""), ...linesArr.slice(i + 1)];
                blocks.push(`<blockquote class="dc-quote">${parseBlocks(rest)}</blockquote>`);
                break;
            }

            // Обычная цитата > (с поддержкой заголовков/списков/отступов внутри цитаты)
            if (/^\s*&gt;\s?/.test(line)) {
                const qLines = [];
                while (i < linesArr.length && /^\s*&gt;\s?/.test(linesArr[i])) {
                    qLines.push(linesArr[i].replace(/^\s*&gt;\s?/, ""));
                    i++;
                }
                blocks.push(`<blockquote class="dc-quote">${parseBlocks(qLines)}</blockquote>`);
                continue;
            }

            // Подзаголовок Discord -# (включая -# с отступом или -# > ...)
            if (/^\s*-#\s+/.test(line)) {
                const innerSub = line.replace(/^\s*-#\s+/, "");
                if (/^&gt;\s?/.test(innerSub)) {
                    blocks.push(`<div class="dc-subtext"><blockquote class="dc-quote">${parseBlocks([innerSub.replace(/^&gt;\s?/, "")])}</blockquote></div>`);
                } else {
                    blocks.push(`<p class="dc-subtext">${formatInline(innerSub)}</p>`);
                }
                i++;
                continue;
            }

            // Заголовки #, ##, ###
            const hMatch = line.match(/^\s*(#{1,3})\s+(.+)$/);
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

            // Маркированный или нумерованный список (с поддержкой вложенности)
            if (/^\s*(?:[-*•]|\d+\.)\s+/.test(line)) {
                const parsed = parseList(linesArr, i);
                if (parsed.html) blocks.push(parsed.html);
                i = parsed.nextIdx;
                continue;
            }

            // Обычный абзац (до пустой строки или нового блочного элемента)
            const pLines = [];
            while (
                i < linesArr.length &&
                linesArr[i].trim() !== "" &&
                !/^\s*(?:&gt;\s?|&gt;&gt;&gt;\s?|-?#\s+|#{1,3}\s+|-{3,}$|(?:[-*•]|\d+\.)\s+)/.test(linesArr[i]) &&
                !(/^\u0000TOK\d+\u0000$/.test(linesArr[i].trim()) && tokens[Number(linesArr[i].trim().slice(4, -1))]?.startsWith("<pre"))
            ) {
                pLines.push(formatInline(linesArr[i]));
                i++;
            }
            if (pLines.length > 0) {
                blocks.push(`<p>${pLines.join("<br>")}</p>`);
            }
        }

        return blocks.join("\n");
    }

    let html = parseBlocks(work.split("\n"));
    html = html.replace(/\u0000TOK(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] ?? "");
    return html;
}

/**
 * Собирает весь текст из дерева Discord Components V2.
 */
export function collectComponentsText(components = []) {
    const out = [];
    const walk = list => {
        for (const c of list || []) {
            if (!c) continue;
            if (c.type === 10 && c.content) out.push(c.content);
            if (c.type === 9 || c.type === 17) {
                if (Array.isArray(c.components)) walk(c.components);
            }
            if (c.accessory?.type === 2 && c.accessory.label) out.push(c.accessory.label);
        }
    };
    walk(components);
    return out.join("\n\n");
}

/**
 * Превращает текст Discord в чистую строку (для <title>, <meta description>, поиска).
 */
export function discordToPlainText(rawText, ctx = {}) {
    const users = ctx.users || {};
    const channels = ctx.channels || {};

    const cleaned = stripMassAndRolePings(
        String(rawText ?? "")
            .replace(/\r\n/g, "\n")
            .replace(/```[a-zA-Z0-9_+-]*\n?([\s\S]*?)```/g, " $1 ")
            .replace(/`([^`\n]+)`/g, "$1")
            .replace(/\[([^\]\n]+)\]\(<?https?:\/\/[^\s>)]+>?(?:\s+"[^"\n]*")?\)/g, "$1")
            .replace(/<@!?(\d+)>/g, (_, id) => `@${users[id] || "участник"}`)
            .replace(/<#(\d+)>/g, (_, id) => `#${channels[id] || "канал"}`)
            .replace(/<a?:([a-zA-Z0-9_]+):\d+>/g, "")
            .replace(/<t:(-?\d+)(?::[tTdDfFR])?>/g, (_, ts) => formatMskDate(Number(ts), { includeTime: false }))
            .replace(/\|\|([\s\S]+?)\|\|/g, "$1")
            .replace(/:([a-z0-9_+-]{2,32}):/gi, (full, code) => STANDARD_EMOJI_SHORTCODES[code] || STANDARD_EMOJI_SHORTCODES[code.toLowerCase()] || full),
    );

    return cleaned
        .replace(/^[ \t]*(?:>{1,3}[ \t]*|-#\s+|#{1,3}\s+|[-*•]\s+|\d+\.\s+)+/gm, "")
        .replace(/^[ \t]*-{3,}[ \t]*$/gm, " ")
        .replace(/\*\*\*|\*\*|__|~~|[*`]/g, "")
        .replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, "$1$2")
        .replace(/\s+/g, " ")
        .trim();
}

/**
 * Извлекает аккуратный заголовок новости из сообщения Discord (обычного или Components V2).
 */
export function extractPostTitle(post, ctx = {}) {
    const compText = collectComponentsText(post.components);
    const embedFirst = (post.embeds || []).map(e => [e.title, e.description].filter(Boolean).join("\n")).filter(Boolean).join("\n");
    const raw = stripMassAndRolePings([post.content || "", compText, embedFirst].filter(Boolean).join("\n").replace(/\r\n/g, "\n"));
    const lines = raw
        .split("\n")
        .map(l => l.trim())
        .filter(Boolean);

    const meaningfulLines = lines.filter(line => {
        const plain = discordToPlainText(line, ctx);
        return plain.length > 0;
    });

    const firstLine = meaningfulLines[0] || "";
    if (firstLine) {
        const strippedQuote = firstLine.replace(/^>{1,3}\s?/, "");
        const headingMatch = strippedQuote.match(/^#{1,3}\s+(.+)$/);
        const boldLineMatch = strippedQuote.match(/^\*\*(.+?)\*\*$/);
        const candidate = discordToPlainText(headingMatch ? headingMatch[1] : boldLineMatch ? boldLineMatch[1] : strippedQuote, ctx);
        if (candidate && candidate.length <= 96) {
            return candidate;
        }
        if (candidate) {
            const cut = candidate.slice(0, 78).replace(/\s+\S*$/, "");
            return (cut.length > 32 ? cut : candidate.slice(0, 78)).replace(/[.,;:—–-]+$/, "") + "…";
        }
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
