/**
 * Синхронизация новостей из 3 каналов Discord в репозиторий (news/data/ + assets/news/).
 * Парсит только сообщения от ботов и вебхуков (игнорируя сообщения обычных пользователей),
 * поддерживает как обычные сообщения/эмбеды, так и Discord Components V2.
 *
 * Использование:
 *   DISCORD_BOT_TOKEN=... node news/fetch.mjs           # Обычная синхронизация
 *   DISCORD_BOT_TOKEN=... node news/fetch.mjs --full    # Полный пересбор истории каналов
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { imageSize } from "image-size";
import { NEWS_CHANNELS } from "./config.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const dataDir = join(here, "data");
const postsPath = join(dataDir, "posts.json");
const metaPath = join(dataDir, "meta.json");

const mediaDir = join(root, "assets", "news", "media");
const avatarsDir = join(root, "assets", "news", "avatars");
const emojisDir = join(root, "assets", "news", "emojis");

const API_BASE = "https://discord.com/api/v10";
const USER_AGENT = "AstrumNewsSync (https://astrums.pro, 1.0.0)";
const SCHEMA_VERSION = 2;
const ALLOWED_MSG_TYPES = new Set([0, 19, 20, 21, 23]);
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|avif|gif)(\?|$)/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)(\?|$)/i;

function loadDotEnv() {
    const envPath = join(root, ".env");
    if (!existsSync(envPath)) return;
    const raw = readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        let val = trimmed.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        if (!process.env[key]) process.env[key] = val;
    }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function discordFetch(path, token, attempt = 0) {
    const res = await fetch(`${API_BASE}${path}`, {
        headers: {
            Authorization: `Bot ${token}`,
            "User-Agent": USER_AGENT,
            Accept: "application/json",
        },
    });

    if (res.status === 429 && attempt < 4) {
        let waitMs = 2000;
        try {
            const body = await res.json();
            if (typeof body?.retry_after === "number") waitMs = Math.ceil(body.retry_after * 1000) + 250;
        } catch {
            const headerRetry = Number(res.headers.get("retry-after"));
            if (Number.isFinite(headerRetry) && headerRetry > 0) waitMs = Math.ceil(headerRetry * 1000) + 250;
        }
        console.warn(`[Discord 429] Ожидаем ${waitMs} мс перед повтором ${path}...`);
        await sleep(Math.min(waitMs, 30000));
        return discordFetch(path, token, attempt + 1);
    }

    const remaining = res.headers.get("x-ratelimit-remaining");
    const resetAfter = Number(res.headers.get("x-ratelimit-reset-after"));
    if (remaining === "0" && Number.isFinite(resetAfter) && resetAfter > 0) {
        await sleep(Math.min(Math.ceil(resetAfter * 1000) + 100, 10000));
    }

    if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`Discord API ${path} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    return res.json();
}

async function fetchChannelMessages(channelId, token, maxMessages) {
    const all = [];
    let before = null;
    let reachedEnd = false;

    while (all.length < maxMessages) {
        const batchLimit = Math.min(100, maxMessages - all.length);
        const query = before ? `?limit=${batchLimit}&before=${before}` : `?limit=${batchLimit}`;
        const batch = await discordFetch(`/channels/${channelId}/messages${query}`, token);

        if (!Array.isArray(batch) || batch.length === 0) {
            reachedEnd = true;
            break;
        }

        all.push(...batch);
        before = batch[batch.length - 1].id;

        if (batch.length < batchLimit) {
            reachedEnd = true;
            break;
        }
    }

    return { messages: all, reachedEnd };
}

async function downloadBuffer(url) {
    const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
    });
    if (!res.ok) {
        throw new Error(`HTTP ${res.status} при скачивании ${url}`);
    }
    return Buffer.from(await res.arrayBuffer());
}

function readLocalDimensions(absPath) {
    try {
        const buf = readFileSync(absPath);
        const dims = imageSize(buf);
        if (dims?.width && dims?.height) {
            return { width: dims.width, height: dims.height };
        }
    } catch {}
    return { width: null, height: null };
}

async function saveOptimizedImage(url, relOutPath, { maxWidth = 1400, quality = 84, isGifHint = false, fallbackUrl = "" } = {}) {
    const absOutPath = join(root, relOutPath);
    if (existsSync(absOutPath)) {
        return {
            src: relOutPath.replace(/\\/g, "/"),
            ...readLocalDimensions(absOutPath),
        };
    }

    let buf;
    try {
        buf = await downloadBuffer(url);
    } catch (err) {
        if (fallbackUrl && fallbackUrl !== url) {
            buf = await downloadBuffer(fallbackUrl);
        } else {
            throw err;
        }
    }

    let outBuf;
    const looksGif = isGifHint || (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46);

    if (looksGif && buf.length <= 8 * 1024 * 1024) {
        try {
            const animBuf = await sharp(buf, { animated: true, pages: -1 })
                .resize({ width: Math.min(maxWidth, 1000), withoutEnlargement: true })
                .webp({ quality: Math.min(quality, 76), effort: 4 })
                .toBuffer();
            if (animBuf.length <= 2.5 * 1024 * 1024) {
                outBuf = animBuf;
            }
        } catch {}
    }

    if (!outBuf) {
        outBuf = await sharp(buf)
            .rotate()
            .resize({ width: maxWidth, withoutEnlargement: true })
            .webp({ quality })
            .toBuffer();
    }

    mkdirSync(dirname(absOutPath), { recursive: true });
    writeFileSync(absOutPath, outBuf);
    const dims = readLocalDimensions(absOutPath);
    return {
        src: relOutPath.replace(/\\/g, "/"),
        ...dims,
    };
}

async function ensureAvatar(author) {
    if (!author?.id) return "";
    const hash = author.avatar || "default";
    const relPath = `assets/news/avatars/${author.id}-${hash}.webp`;
    const absPath = join(root, relPath);
    if (existsSync(absPath)) return relPath;

    let url;
    if (author.avatar) {
        url = `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.png?size=128`;
    } else {
        const index = author.discriminator && author.discriminator !== "0"
            ? Number(author.discriminator) % 5
            : Number((BigInt(author.id) >> 22n) % 6n);
        url = `https://cdn.discordapp.com/embed/avatars/${index}.png`;
    }

    try {
        const buf = await downloadBuffer(url);
        const outBuf = await sharp(buf).resize(64, 64, { fit: "cover" }).webp({ quality: 82 }).toBuffer();
        mkdirSync(dirname(absPath), { recursive: true });
        writeFileSync(absPath, outBuf);
        return relPath;
    } catch (err) {
        console.warn(`[Аватар] Не удалось скачать аватар ${author.id}:`, err.message);
        return "";
    }
}

async function ensureCustomEmojiById(id, name, animated, emojisMeta) {
    if (!id) return;
    const relPath = `assets/news/emojis/${id}.webp`;
    const absPath = join(root, relPath);
    if (!existsSync(absPath)) {
        const url = animated
            ? `https://cdn.discordapp.com/emojis/${id}.gif?size=48`
            : `https://cdn.discordapp.com/emojis/${id}.webp?size=48`;
        try {
            await saveOptimizedImage(url, relPath, {
                maxWidth: 48,
                quality: 82,
                isGifHint: Boolean(animated),
            });
        } catch (err) {
            console.warn(`[Эмодзи] Пропущен ${name}:${id}:`, err.message);
            return;
        }
    }
    emojisMeta[id] = { name: name || "emoji", src: relPath };
}

async function ensureCustomEmojis(textList, emojisMeta) {
    const re = /<(a?):([a-zA-Z0-9_]+):(\d+)>/g;
    for (const raw of textList) {
        if (!raw) continue;
        let m;
        while ((m = re.exec(raw)) !== null) {
            const [, animated, name, id] = m;
            await ensureCustomEmojiById(id, name, Boolean(animated), emojisMeta);
        }
    }
}

function isImageUrlOrMime(contentType, urlOrName) {
    if (contentType && contentType.startsWith("image/")) return true;
    return IMAGE_EXT_RE.test(urlOrName || "");
}

function isVideoUrlOrMime(contentType, urlOrName) {
    if (contentType && contentType.startsWith("video/")) return true;
    return VIDEO_EXT_RE.test(urlOrName || "");
}

function extractYoutubeId(url) {
    if (!url) return "";
    try {
        const u = new URL(url);
        if (u.hostname === "youtu.be") {
            return u.pathname.replace(/^\//, "").split("/")[0];
        }
        if (u.hostname.endsWith("youtube.com")) {
            if (u.pathname === "/watch") return u.searchParams.get("v") || "";
            const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]+)/);
            if (m) return m[1];
        }
    } catch {}
    return "";
}

function collectRawTextsFromComponents(components = []) {
    const texts = [];
    const emojis = [];
    const walk = list => {
        for (const c of list || []) {
            if (!c) continue;
            if (typeof c.content === "string" && c.content) texts.push(c.content);
            if (typeof c.description === "string" && c.description) texts.push(c.description);
            if (typeof c.label === "string" && c.label) texts.push(c.label);
            if (c.emoji?.id) emojis.push(c.emoji);
            if (Array.isArray(c.items)) {
                for (const item of c.items) {
                    if (item?.description) texts.push(item.description);
                }
            }
            if (c.accessory) walk([c.accessory]);
            if (Array.isArray(c.components)) walk(c.components);
        }
    };
    walk(components);
    return { texts, emojis };
}

function normalizeMessageSnapshot(msg) {
    const hasMain =
        Boolean(msg.content?.trim()) ||
        (msg.attachments && msg.attachments.length > 0) ||
        (msg.embeds && msg.embeds.length > 0) ||
        (msg.components && msg.components.length > 0);

    if (hasMain) {
        return {
            content: msg.content || "",
            attachments: msg.attachments || [],
            embeds: msg.embeds || [],
            components: msg.components || [],
            forwarded: false,
        };
    }

    const snap = msg.message_snapshots?.[0]?.message;
    if (snap) {
        return {
            content: snap.content || "",
            attachments: snap.attachments || [],
            embeds: snap.embeds || [],
            components: snap.components || [],
            forwarded: true,
        };
    }

    return { content: "", attachments: [], embeds: [], components: [], forwarded: false };
}

function resolveMediaRef(mediaObj, rawAttachments, consumedAttIds) {
    if (!mediaObj) return { url: "", proxyUrl: "", contentType: "", filename: "", size: 0 };
    let url = mediaObj.url || "";
    const proxyUrl = mediaObj.proxy_url || "";
    let contentType = mediaObj.content_type || "";
    let filename = "";
    let size = 0;

    if (url.startsWith("attachment://")) {
        const targetName = url.slice("attachment://".length);
        const att = rawAttachments.find(a => a.filename === targetName);
        if (att) {
            consumedAttIds.add(att.id);
            url = att.url;
            contentType = contentType || att.content_type || "";
            filename = att.filename || targetName;
            size = att.size || 0;
        }
    } else if (url) {
        // Если медиа из Components V2 дублирует файл из msg.attachments — помечаем как использованное
        try {
            const pathKey = new URL(url).pathname;
            for (const att of rawAttachments) {
                try {
                    if (new URL(att.url).pathname === pathKey || (att.proxy_url && new URL(att.proxy_url).pathname === pathKey)) {
                        consumedAttIds.add(att.id);
                        filename = filename || att.filename || "";
                        size = size || att.size || 0;
                        contentType = contentType || att.content_type || "";
                    }
                } catch {}
            }
        } catch {}
    }

    if (!filename && url) {
        try {
            filename = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
        } catch {}
    }

    return { url, proxyUrl, contentType, filename, size };
}

async function normalizeComponentsTree(rawList, msgId, rawAttachments, consumedAttIds, counter) {
    const out = [];

    for (const comp of rawList || []) {
        if (!comp || typeof comp.type !== "number") continue;

        if (comp.type === 17) {
            // Container
            const children = await normalizeComponentsTree(comp.components, msgId, rawAttachments, consumedAttIds, counter);
            if (children.length > 0) {
                out.push({
                    type: 17,
                    accentColor: typeof comp.accent_color === "number" ? comp.accent_color : null,
                    spoiler: Boolean(comp.spoiler),
                    components: children,
                });
            }
        } else if (comp.type === 9) {
            // Section
            const children = await normalizeComponentsTree(comp.components, msgId, rawAttachments, consumedAttIds, counter);
            let accessory = null;
            if (comp.accessory) {
                const accList = await normalizeComponentsTree([comp.accessory], msgId, rawAttachments, consumedAttIds, counter);
                accessory = accList[0] || null;
            }
            if (children.length > 0 || accessory) {
                out.push({
                    type: 9,
                    components: children,
                    accessory,
                });
            }
        } else if (comp.type === 10) {
            // TextDisplay
            if (typeof comp.content === "string" && comp.content.trim()) {
                out.push({
                    type: 10,
                    content: comp.content,
                });
            }
        } else if (comp.type === 11) {
            // Thumbnail
            const ref = resolveMediaRef(comp.media, rawAttachments, consumedAttIds);
            if (ref.url && isImageUrlOrMime(ref.contentType, ref.filename || ref.url)) {
                const idx = ++counter.n;
                try {
                    const imgInfo = await saveOptimizedImage(ref.url, `assets/news/media/${msgId}-c${idx}.webp`, {
                        maxWidth: 480,
                        quality: 84,
                        isGifHint: (ref.contentType || "").includes("gif") || /\.gif(\?|$)/i.test(ref.url),
                        fallbackUrl: ref.proxyUrl,
                    });
                    out.push({
                        type: 11,
                        media: imgInfo,
                        description: comp.description || "",
                        spoiler: Boolean(comp.spoiler),
                    });
                } catch (err) {
                    console.warn(`[Components V2 Thumbnail] Ошибка загрузки (${msgId}):`, err.message);
                }
            }
        } else if (comp.type === 12) {
            // MediaGallery
            const items = [];
            for (const item of comp.items || []) {
                const ref = resolveMediaRef(item?.media, rawAttachments, consumedAttIds);
                if (!ref.url) continue;
                if (isImageUrlOrMime(ref.contentType, ref.filename || ref.url)) {
                    const idx = ++counter.n;
                    try {
                        const imgInfo = await saveOptimizedImage(ref.url, `assets/news/media/${msgId}-c${idx}.webp`, {
                            maxWidth: 1400,
                            quality: 84,
                            isGifHint: (ref.contentType || "").includes("gif") || /\.gif(\?|$)/i.test(ref.url),
                            fallbackUrl: ref.proxyUrl,
                        });
                        items.push({
                            kind: "image",
                            src: imgInfo.src,
                            width: imgInfo.width,
                            height: imgInfo.height,
                            description: item.description || "",
                            spoiler: Boolean(item.spoiler),
                        });
                    } catch (err) {
                        console.warn(`[Components V2 Gallery] Ошибка загрузки (${msgId}):`, err.message);
                    }
                } else if (isVideoUrlOrMime(ref.contentType, ref.filename || ref.url)) {
                    items.push({
                        kind: "video",
                        filename: ref.filename || "video.mp4",
                        size: ref.size || 0,
                        description: item.description || "",
                        spoiler: Boolean(item.spoiler),
                    });
                }
            }
            if (items.length > 0) {
                out.push({ type: 12, items });
            }
        } else if (comp.type === 13) {
            // File
            const ref = resolveMediaRef(comp.file, rawAttachments, consumedAttIds);
            const filename = comp.name || ref.filename || "file";
            const size = comp.size || ref.size || 0;
            out.push({
                type: 13,
                filename,
                size,
                spoiler: Boolean(comp.spoiler),
            });
        } else if (comp.type === 14) {
            // Separator
            out.push({
                type: 14,
                divider: comp.divider !== false,
                spacing: comp.spacing === 2 ? 2 : 1,
            });
        } else if (comp.type === 1) {
            // ActionRow -> сохраняем только Link Buttons (style === 5)
            const buttons = (comp.components || [])
                .filter(b => b && b.type === 2 && b.style === 5 && typeof b.url === "string" && /^https?:\/\//i.test(b.url))
                .map(b => ({
                    label: b.label || "Перейти",
                    url: b.url,
                    emojiName: b.emoji?.name || "",
                    emojiId: b.emoji?.id || "",
                }));
            if (buttons.length > 0) {
                out.push({ type: 1, buttons });
            }
        } else if (comp.type === 2 && comp.style === 5 && typeof comp.url === "string" && /^https?:\/\//i.test(comp.url)) {
            // Link Button напрямую как accessory у Section
            out.push({
                type: 2,
                style: 5,
                label: comp.label || "Перейти",
                url: comp.url,
                emojiName: comp.emoji?.name || "",
                emojiId: comp.emoji?.id || "",
            });
        }
    }

    return out;
}

function collectMediaFromComponents(components = [], usedFiles) {
    for (const c of components || []) {
        if (!c) continue;
        if (c.type === 11 && c.media?.src) usedFiles.add(c.media.src);
        if (c.type === 12 && Array.isArray(c.items)) {
            for (const item of c.items) {
                if (item?.src) usedFiles.add(item.src);
            }
        }
        if (c.accessory) collectMediaFromComponents([c.accessory], usedFiles);
        if (Array.isArray(c.components)) collectMediaFromComponents(c.components, usedFiles);
    }
}

function readJsonSafe(filePath, fallback) {
    try {
        if (!existsSync(filePath)) return fallback;
        return JSON.parse(readFileSync(filePath, "utf8"));
    } catch {
        return fallback;
    }
}

function writeJsonIfChanged(filePath, data) {
    const next = JSON.stringify(data, null, 2) + "\n";
    if (existsSync(filePath)) {
        const prev = readFileSync(filePath, "utf8");
        if (prev === next) return false;
    }
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, next, "utf8");
    return true;
}

function cleanupOrphanedAssets(posts, meta) {
    const usedFiles = new Set();
    for (const post of posts) {
        if (post.author?.avatar) usedFiles.add(post.author.avatar);
        for (const att of post.attachments || []) {
            if (att.src) usedFiles.add(att.src);
        }
        for (const emb of post.embeds || []) {
            if (emb.image?.src) usedFiles.add(emb.image.src);
            if (emb.thumbnail?.src) usedFiles.add(emb.thumbnail.src);
        }
        collectMediaFromComponents(post.components, usedFiles);
    }
    for (const em of Object.values(meta.emojis || {})) {
        if (em?.src) usedFiles.add(em.src);
    }

    for (const [dirAbs, relPrefix] of [
        [mediaDir, "assets/news/media"],
        [avatarsDir, "assets/news/avatars"],
        [emojisDir, "assets/news/emojis"],
    ]) {
        if (!existsSync(dirAbs)) continue;
        for (const file of readdirSync(dirAbs)) {
            if (file.startsWith(".")) continue;
            const rel = `${relPrefix}/${file}`;
            if (!usedFiles.has(rel)) {
                rmSync(join(dirAbs, file), { force: true });
            }
        }
    }
}

async function main() {
    loadDotEnv();
    const token = process.env.DISCORD_BOT_TOKEN?.trim();
    if (!token) {
        console.error("Ошибка: не задана переменная окружения DISCORD_BOT_TOKEN.");
        console.error("Укажите её в секретах GitHub Actions или в локальном .env файле.");
        process.exit(1);
    }

    const args = process.argv.slice(2);
    const fullSync = args.includes("--full") || process.env.NEWS_FULL_SYNC === "true";
    const limitArg = args.find(a => a.startsWith("--limit="));
    const explicitLimit = limitArg ? Math.max(1, Number(limitArg.split("=")[1]) || 100) : null;

    mkdirSync(dataDir, { recursive: true });
    mkdirSync(mediaDir, { recursive: true });
    mkdirSync(avatarsDir, { recursive: true });
    mkdirSync(emojisDir, { recursive: true });

    const existingPosts = readJsonSafe(postsPath, []);
    const existingMeta = readJsonSafe(metaPath, {
        guildId: "",
        users: {},
        channels: {},
        emojis: {},
    });

    const usersMeta = { ...(existingMeta.users || {}) };
    const channelsMeta = { ...(existingMeta.channels || {}) };
    const emojisMeta = { ...(existingMeta.emojis || {}) };

    const fetchedGuilds = new Set();
    let guildIdMain = existingMeta.guildId || "";

    const byChannelExisting = new Map();
    for (const post of existingPosts) {
        if (!byChannelExisting.has(post.channelId)) byChannelExisting.set(post.channelId, []);
        byChannelExisting.get(post.channelId).push(post);
    }

    const nextPostsById = new Map();

    for (const cfg of NEWS_CHANNELS) {
        const channelInfo = await discordFetch(`/channels/${cfg.id}`, token);
        const guildId = channelInfo.guild_id || guildIdMain;
        if (!guildIdMain && guildId) guildIdMain = guildId;
        if (channelInfo.name) channelsMeta[cfg.id] = channelInfo.name;

        if (guildId && !fetchedGuilds.has(guildId)) {
            fetchedGuilds.add(guildId);
            try {
                const channels = await discordFetch(`/guilds/${guildId}/channels`, token);
                for (const ch of channels) {
                    channelsMeta[ch.id] = ch.name;
                }
            } catch (err) {
                console.warn(`[Guild ${guildId}] Не удалось загрузить каналы:`, err.message);
            }
        }

        const existingForChannel = byChannelExisting.get(cfg.id) || [];
        const hasLegacySchema = existingForChannel.some(p => p.schemaVersion !== SCHEMA_VERSION);
        const maxMessages = explicitLimit ?? (fullSync ? 1000 : existingForChannel.length === 0 || hasLegacySchema ? 300 : 100);

        console.log(`[Discord] Читаем канал #${channelInfo.name || cfg.slug} (${cfg.id}), лимит ${maxMessages}...`);
        const { messages, reachedEnd } = await fetchChannelMessages(cfg.id, token, maxMessages);
        console.log(`[Discord] Получено ${messages.length} сообщений из #${channelInfo.name || cfg.slug}.`);

        let oldestFetchedId = null;
        for (const m of messages) {
            if (oldestFetchedId === null || BigInt(m.id) < BigInt(oldestFetchedId)) {
                oldestFetchedId = m.id;
            }
        }

        // Сохраняем более старые архивные посты (только обновлённой схемы от ботов/вебхуков)
        if (!fullSync && !reachedEnd && oldestFetchedId !== null) {
            for (const oldPost of existingForChannel) {
                if (oldPost.schemaVersion === SCHEMA_VERSION && BigInt(oldPost.id) < BigInt(oldestFetchedId)) {
                    nextPostsById.set(oldPost.id, oldPost);
                }
            }
        }

        let botWebhookCount = 0;

        for (const msg of messages) {
            if (!ALLOWED_MSG_TYPES.has(msg.type)) continue;

            // Игнорируем сообщения обычных пользователей: берём ТОЛЬКО ботов и Webhook
            const isBotOrWebhook = Boolean(msg.author?.bot || msg.webhook_id);
            if (!isBotOrWebhook) continue;

            const {
                content,
                attachments: rawAttachments,
                embeds: rawEmbeds,
                components: rawComponents,
                forwarded,
            } = normalizeMessageSnapshot(msg);

            if (
                !content.trim() &&
                rawAttachments.length === 0 &&
                rawEmbeds.length === 0 &&
                rawComponents.length === 0
            ) {
                continue;
            }

            if (msg.author?.id) {
                usersMeta[msg.author.id] = msg.author.global_name || msg.author.username || usersMeta[msg.author.id] || "ASTRUM";
            }
            for (const mention of msg.mentions || []) {
                if (mention?.id) {
                    usersMeta[mention.id] = mention.global_name || mention.username || usersMeta[mention.id] || "участник";
                }
            }

            const compTextsInfo = collectRawTextsFromComponents(rawComponents);
            const allTextSources = [
                content,
                ...compTextsInfo.texts,
                ...rawEmbeds.flatMap(e => [e.title, e.description, ...(e.fields || []).flatMap(f => [f.name, f.value])]),
            ];

            // Подтягиваем упомянутых пользователей (<@id>), которых нет в mentions
            const userMentionMatches = [...allTextSources.join("\n").matchAll(/<@!?(\d+)>/g)].map(m => m[1]);
            for (const uid of userMentionMatches) {
                if (!usersMeta[uid]) {
                    try {
                        const u = await discordFetch(`/users/${uid}`, token);
                        usersMeta[uid] = u.global_name || u.username || "участник";
                    } catch {
                        usersMeta[uid] = "участник";
                    }
                }
            }

            await ensureCustomEmojis(allTextSources, emojisMeta);
            for (const btnEmoji of compTextsInfo.emojis) {
                await ensureCustomEmojiById(btnEmoji.id, btnEmoji.name, Boolean(btnEmoji.animated), emojisMeta);
            }

            const avatarRel = await ensureAvatar(msg.author);

            const consumedAttIds = new Set();
            const mediaCounter = { n: 0 };
            const components = await normalizeComponentsTree(
                rawComponents,
                msg.id,
                rawAttachments,
                consumedAttIds,
                mediaCounter,
            );

            const attachments = [];
            for (const att of rawAttachments) {
                if (consumedAttIds.has(att.id)) continue;

                if (isImageUrlOrMime(att.content_type, att.filename)) {
                    const isGif = (att.content_type || "").includes("gif") || /\.gif$/i.test(att.filename || "");
                    try {
                        const imgInfo = await saveOptimizedImage(att.url, `assets/news/media/${msg.id}-${att.id}.webp`, {
                            maxWidth: 1400,
                            quality: 84,
                            isGifHint: isGif,
                            fallbackUrl: att.proxy_url,
                        });
                        attachments.push({
                            id: att.id,
                            type: "image",
                            src: imgInfo.src,
                            width: imgInfo.width,
                            height: imgInfo.height,
                            alt: att.description || "",
                        });
                    } catch (err) {
                        console.warn(`[Медиа] Ошибка загрузки ${att.filename} (${msg.id}):`, err.message);
                    }
                } else if (isVideoUrlOrMime(att.content_type, att.filename)) {
                    attachments.push({
                        id: att.id,
                        type: "video",
                        filename: att.filename || "video.mp4",
                        size: att.size || 0,
                    });
                } else {
                    attachments.push({
                        id: att.id,
                        type: "file",
                        filename: att.filename || "file",
                        size: att.size || 0,
                    });
                }
            }

            const embeds = [];
            for (let idx = 0; idx < rawEmbeds.length; idx++) {
                const emb = rawEmbeds[idx];
                const ytId = extractYoutubeId(emb.url);

                if ((emb.type === "image" || emb.type === "gifv") && !emb.title && !emb.description) {
                    const mediaUrl = emb.image?.url || emb.thumbnail?.url || emb.url;
                    if (mediaUrl && /\.(png|jpe?g|webp|avif|gif)(\?|$)/i.test(mediaUrl)) {
                        try {
                            const imgInfo = await saveOptimizedImage(mediaUrl, `assets/news/media/${msg.id}-e${idx}.webp`, {
                                maxWidth: 1400,
                                quality: 84,
                                isGifHint: emb.type === "gifv" || /\.gif/i.test(mediaUrl),
                            });
                            attachments.push({
                                id: `e${idx}`,
                                type: "image",
                                src: imgInfo.src,
                                width: imgInfo.width,
                                height: imgInfo.height,
                                alt: "",
                            });
                        } catch {}
                    }
                    continue;
                }

                if (emb.type !== "rich" && !ytId && !emb.title && !emb.description) continue;

                let embedImage = null;
                if (emb.image?.url) {
                    try {
                        embedImage = await saveOptimizedImage(emb.image.url, `assets/news/media/${msg.id}-ei${idx}.webp`, {
                            maxWidth: 1200,
                            quality: 84,
                        });
                    } catch {}
                }

                let embedThumb = null;
                if (emb.thumbnail?.url && !ytId) {
                    try {
                        embedThumb = await saveOptimizedImage(emb.thumbnail.url, `assets/news/media/${msg.id}-et${idx}.webp`, {
                            maxWidth: 320,
                            quality: 82,
                        });
                    } catch {}
                }

                embeds.push({
                    type: ytId ? "youtube" : emb.type || "rich",
                    youtubeId: ytId || undefined,
                    title: emb.title || "",
                    description: emb.description || "",
                    url: emb.url || "",
                    color: typeof emb.color === "number" ? emb.color : null,
                    authorName: emb.author?.name || "",
                    footerText: emb.footer?.text || "",
                    fields: Array.isArray(emb.fields)
                        ? emb.fields.map(f => ({ name: f.name, value: f.value, inline: Boolean(f.inline) }))
                        : [],
                    image: embedImage,
                    thumbnail: embedThumb,
                });
            }

            if (!content.trim() && attachments.length === 0 && embeds.length === 0 && components.length === 0) {
                continue;
            }

            botWebhookCount++;

            nextPostsById.set(msg.id, {
                schemaVersion: SCHEMA_VERSION,
                id: msg.id,
                channelId: cfg.id,
                category: cfg.slug,
                categoryLabel: cfg.label,
                timestamp: msg.timestamp,
                editedTimestamp: msg.edited_timestamp || null,
                forwarded,
                discordUrl: `https://discord.com/channels/${guildId}/${cfg.id}/${msg.id}`,
                author: {
                    id: msg.author?.id || "",
                    name: msg.author?.global_name || msg.author?.username || "ASTRUM",
                    avatar: avatarRel,
                    isBot: true,
                    isWebhook: Boolean(msg.webhook_id),
                },
                content,
                components,
                attachments,
                embeds,
            });
        }

        console.log(`[Discord] Из них от ботов/вебхуков сохранено: ${botWebhookCount}.`);
    }

    const sortedPosts = Array.from(nextPostsById.values()).sort((a, b) => {
        const diff = BigInt(b.id) - BigInt(a.id);
        return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    });

    const nextMeta = {
        guildId: guildIdMain,
        users: Object.fromEntries(Object.entries(usersMeta).sort(([a], [b]) => a.localeCompare(b))),
        channels: Object.fromEntries(Object.entries(channelsMeta).sort(([a], [b]) => a.localeCompare(b))),
        emojis: Object.fromEntries(Object.entries(emojisMeta).sort(([a], [b]) => a.localeCompare(b))),
    };

    cleanupOrphanedAssets(sortedPosts, nextMeta);

    const postsChanged = writeJsonIfChanged(postsPath, sortedPosts);
    const metaChanged = writeJsonIfChanged(metaPath, nextMeta);

    console.log(
        `[Итого] Всего постов (боты/вебхуки): ${sortedPosts.length}. Изменения: posts=${postsChanged ? "да" : "нет"}, meta=${metaChanged ? "да" : "нет"}.`,
    );
}

main().catch(err => {
    console.error("[Ошибка синхронизации Discord]", err);
    process.exit(1);
});
