/* Одноразовое уведомление о ребрендинге ASTRUM → ALTRUM (astrums.pro → altrum.pro).
 * После закрытия сохраняет флаг в localStorage под ключом "altrum-rebrand-notice-v1".
 * Чтобы снова увидеть плашку в браузере (DevTools → Console):
 *   localStorage.removeItem('altrum-rebrand-notice-v1'); location.reload();
 */
(() => {
  const STORAGE_KEY = 'altrum-rebrand-notice-v1';
  const NEW_IP = 'altrum.pro';

  try {
    if (localStorage.getItem(STORAGE_KEY) === '1') return;
  } catch {
    return;
  }

  const mount = () => {
    if (document.getElementById('rebrand-notice')) return;

    const style = document.createElement('style');
    style.id = 'rebrand-notice-style';
    style.textContent = `
      .rn-wrap {
        --rn-surface: #ffffff;
        --rn-ink: #2b1c31;
        --rn-muted: #78667d;
        --rn-line: rgba(43, 28, 49, 0.12);
        --rn-coral: #b91b9f;
        --rn-coral-d: #8b117a;
        --rn-gold: #9253d4;
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 9990;
        width: min(412px, calc(100vw - 24px));
        padding: 18px 18px 16px;
        border-radius: 22px;
        background: var(--rn-surface);
        color: var(--rn-ink);
        border: 1px solid color-mix(in srgb, var(--rn-coral) 32%, var(--rn-line));
        box-shadow:
          0 5px 0 color-mix(in srgb, var(--rn-coral) 14%, var(--rn-surface)),
          0 22px 50px -14px rgba(30, 12, 40, 0.34);
        font-family: Onest, system-ui, -apple-system, "Segoe UI", sans-serif;
        isolation: isolate;
        overflow: hidden;
        opacity: 0;
        transform: translateY(18px) scale(0.98);
        transition: opacity 0.28s cubic-bezier(0.16, 1, 0.3, 1), transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
      }
      html[data-sky="night"] .rn-wrap {
        --rn-surface: #141216;
        --rn-ink: #f8f1f8;
        --rn-muted: #b4a9b7;
        --rn-line: rgba(255, 255, 255, 0.12);
        --rn-coral: #f071db;
        --rn-coral-d: #9f2d8f;
        --rn-gold: #bd96f3;
        box-shadow:
          0 5px 0 rgba(240, 113, 219, 0.16),
          0 22px 54px -14px rgba(0, 0, 0, 0.72);
      }
      .rn-wrap::before {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: inherit;
        background:
          radial-gradient(circle at 12% 18%, color-mix(in srgb, var(--rn-coral) 16%, transparent), transparent 58%),
          radial-gradient(circle at 92% 90%, color-mix(in srgb, var(--rn-gold) 12%, transparent), transparent 52%);
        pointer-events: none;
        z-index: -1;
      }
      .rn-wrap.is-open {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
      .rn-wrap.is-closing {
        opacity: 0;
        transform: translateY(12px) scale(0.98);
      }
      .rn-close {
        position: absolute;
        top: 12px;
        right: 12px;
        width: 30px;
        height: 30px;
        border: 1px solid var(--rn-line);
        border-radius: 10px;
        background: color-mix(in srgb, var(--rn-ink) 5%, transparent);
        color: var(--rn-muted);
        display: grid;
        place-items: center;
        cursor: pointer;
        padding: 0;
        transition: color 0.15s, background 0.15s, border-color 0.15s;
      }
      .rn-close:hover {
        color: var(--rn-ink);
        background: color-mix(in srgb, var(--rn-coral) 12%, transparent);
        border-color: color-mix(in srgb, var(--rn-coral) 35%, var(--rn-line));
      }
      .rn-close svg {
        width: 15px;
        height: 15px;
        stroke: currentColor;
        stroke-width: 2.2;
        stroke-linecap: round;
        fill: none;
      }
      .rn-head {
        display: flex;
        align-items: center;
        gap: 13px;
        padding-right: 34px;
        margin-bottom: 10px;
      }
      .rn-icon {
        width: 44px;
        height: 44px;
        border-radius: 14px;
        flex: none;
        display: grid;
        place-items: center;
        background: linear-gradient(135deg, var(--rn-coral) 0%, var(--rn-gold) 100%);
        color: #ffffff;
        transform: rotate(-3deg);
        box-shadow: 0 4px 0 var(--rn-coral-d), 0 8px 18px -4px color-mix(in srgb, var(--rn-coral) 42%, transparent);
      }
      .rn-icon svg {
        width: 22px;
        height: 22px;
        fill: none;
        stroke: currentColor;
        stroke-width: 2.2;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .rn-kicker {
        display: block;
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--rn-coral);
        margin-bottom: 2px;
      }
      .rn-title {
        font-family: Rubik, system-ui, sans-serif;
        font-size: 17.5px;
        font-weight: 900;
        letter-spacing: -0.02em;
        line-height: 1.15;
        color: var(--rn-ink);
        margin: 0;
      }
      .rn-text {
        font-size: 13.5px;
        line-height: 1.5;
        color: var(--rn-muted);
        margin: 0 0 13px;
      }
      .rn-text strong {
        color: var(--rn-ink);
        font-weight: 700;
      }
      .rn-text code {
        font-family: inherit;
        font-weight: 700;
        font-size: 0.92em;
        background: color-mix(in srgb, var(--rn-coral) 12%, var(--rn-surface));
        color: var(--rn-coral);
        padding: 1px 6px;
        border-radius: 6px;
        white-space: nowrap;
      }
      .rn-text a {
        color: var(--rn-coral);
        font-weight: 700;
        text-decoration: underline;
        text-underline-offset: 3px;
      }
      .rn-actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .rn-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 7px 11px;
        border-radius: 11px;
        background: color-mix(in srgb, var(--rn-coral) 10%, var(--rn-surface));
        border: 1px solid color-mix(in srgb, var(--rn-coral) 28%, var(--rn-line));
        font-family: Rubik, system-ui, sans-serif;
        font-size: 12.5px;
        font-weight: 700;
        color: var(--rn-ink);
        cursor: pointer;
        transition: border-color 0.15s, background 0.15s, transform 0.15s;
      }
      .rn-pill:hover {
        border-color: var(--rn-coral);
        background: color-mix(in srgb, var(--rn-coral) 16%, var(--rn-surface));
        transform: translateY(-1px);
      }
      .rn-pill .rn-old {
        color: var(--rn-muted);
        text-decoration: line-through;
        text-decoration-color: color-mix(in srgb, var(--rn-coral) 60%, transparent);
      }
      .rn-pill .rn-arr {
        color: var(--rn-coral);
        font-weight: 900;
      }
      .rn-ok {
        border: 0;
        border-radius: 11px;
        padding: 8px 15px;
        background: linear-gradient(135deg, var(--rn-coral) 0%, var(--rn-gold) 100%);
        color: #ffffff;
        font-family: Rubik, system-ui, sans-serif;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 3px 0 var(--rn-coral-d);
        transition: transform 0.12s, filter 0.15s;
      }
      .rn-ok:hover {
        filter: brightness(1.06);
        transform: translateY(-1px);
      }
      .rn-ok:active {
        transform: translateY(1px);
      }
      @media (max-width: 640px) {
        .rn-wrap {
          left: 12px;
          right: 12px;
          bottom: 12px;
          width: auto;
          padding: 16px 15px 14px;
          border-radius: 20px;
        }
        .rn-title {
          font-size: 16.5px;
        }
        .rn-text {
          font-size: 13px;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .rn-wrap {
          transition: none;
          transform: none;
        }
      }
    `;
    document.head.appendChild(style);

    const el = document.createElement('aside');
    el.id = 'rebrand-notice';
    el.className = 'rn-wrap';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-label', 'Уведомление о смене домена: astrums.pro на altrum.pro');
    el.innerHTML = `
      <button type="button" class="rn-close" data-rn-close aria-label="Закрыть уведомление">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
      <div class="rn-head">
        <div class="rn-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>
        </div>
        <div>
          <span class="rn-kicker">✦ Важное обновление</span>
          <h2 class="rn-title">Сервер ASTRUM теперь ALTRUM</h2>
        </div>
      </div>
      <p class="rn-text">
        Мы переименовали наш сервер — теперь <strong>ASTRUM (Аструм)</strong> называется <strong>ALTRUM (Альтрум)</strong>, а новый сайт и IP — <code>altrum.pro</code>. Это всё тот же мир: постройки, города, прогресс и правила остались прежними. <a href="/wiki/rebranding/">Подробнее →</a>
      </p>
      <div class="rn-actions">
        <button type="button" class="rn-pill" data-rn-copy title="Скопировать новый IP altrum.pro">
          <span class="rn-old">astrums.pro</span>
          <span class="rn-arr" aria-hidden="true">→</span>
          <span data-rn-copy-label>${NEW_IP}</span>
        </button>
        <button type="button" class="rn-ok" data-rn-close>Понятно</button>
      </div>
    `;
    document.body.appendChild(el);

    const close = () => {
      try { localStorage.setItem(STORAGE_KEY, '1'); } catch {}
      el.classList.remove('is-open');
      el.classList.add('is-closing');
      document.removeEventListener('keydown', onKey);
      setTimeout(() => { el.remove(); }, 280);
    };

    const onKey = e => {
      if (e.key === 'Escape') close();
    };

    el.querySelectorAll('[data-rn-close]').forEach(btn => btn.addEventListener('click', close));
    document.addEventListener('keydown', onKey);

    const copyBtn = el.querySelector('[data-rn-copy]');
    const copyLabel = el.querySelector('[data-rn-copy-label]');
    if (copyBtn && copyLabel) {
      let copyTimer;
      copyBtn.addEventListener('click', async () => {
        let ok = false;
        try {
          await navigator.clipboard.writeText(NEW_IP);
          ok = true;
        } catch {
          const t = document.createElement('textarea');
          t.value = NEW_IP;
          t.style.cssText = 'position:fixed;left:-9999px';
          document.body.appendChild(t);
          t.select();
          try { ok = document.execCommand('copy'); } catch {}
          t.remove();
        }
        copyLabel.textContent = ok ? 'Скопировано!' : NEW_IP;
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => { copyLabel.textContent = NEW_IP; }, 1800);
      });
    }

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      el.classList.add('is-open');
    } else {
      setTimeout(() => requestAnimationFrame(() => el.classList.add('is-open')), 320);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
