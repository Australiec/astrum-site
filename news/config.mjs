/**
 * Конфигурация новостных каналов Discord для сайта ASTRUM.
 */

export const NEWS_CHANNELS = [
    {
        id: "996819445991362671",
        slug: "news",
        label: "Новости",
        description: "Основные объявления, обновления и важные новости сервера ASTRUM.",
    },
    {
        id: "1446607816654848252",
        slug: "press",
        label: "Пресса",
        description: "Статьи, газеты, репортажи и хроники жизни игроков и городов.",
    },
    {
        id: "1093270269629566986",
        slug: "events",
        label: "Ивенты",
        description: "Анонсы, итоги и расписание серверных событий, турниров и конкурсов.",
    },
];

export const CHANNEL_BY_ID = new Map(NEWS_CHANNELS.map(c => [c.id, c]));
export const CHANNEL_BY_SLUG = new Map(NEWS_CHANNELS.map(c => [c.slug, c]));

export const INITIAL_SSR_COUNT = 12;
export const BATCH_SIZE = 12;
