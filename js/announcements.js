/**
 * Blackwing Guild - Announcements Loader & Renderer
 * Fetches live announcements synced from Discord -> GitHub -> Cloudflare Worker.
 */
(function () {
  const ANNOUNCEMENTS_ENDPOINT = 'https://blackwing-dkp.blackwingwarmane.workers.dev/announcements';
  const HOME_MAX_ITEMS = 3;
  const HOME_SUMMARY_MAX_CHARS = 150;
  const PAGE_BATCH_SIZE = 5;

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function linkifyEscapedText(escaped) {
    return escaped.replace(
      /(https?:\/\/[^\s<>"']+)/g,
      function (match) {
        // Trim trailing punctuation like .,!?;:) from URL if present
        const cleanMatch = match.replace(/[.,!?;:)]+$/, '');
        const trailing = match.slice(cleanMatch.length);
        return (
          '<a href="' + cleanMatch + '" target="_blank" rel="noopener noreferrer" class="ann-inline-link">' +
          cleanMatch +
          '</a>' +
          trailing
        );
      }
    );
  }

  function formatAnnouncementText(rawText) {
    if (!rawText) return '';
    const normalized = String(rawText).replace(/\r\n/g, '\n').trim();
    if (!normalized) return '';

    const paragraphs = normalized.split(/\n{2,}/);
    return paragraphs
      .map(function (para) {
        const safe = linkifyEscapedText(escapeHtml(para.trim())).replace(/\n/g, '<br>');
        return '<p class="ann-paragraph">' + safe + '</p>';
      })
      .join('');
  }

  function summarizeText(rawText, maxLen) {
    if (!rawText) return '';
    const flat = String(rawText).replace(/\s+/g, ' ').trim();
    if (flat.length <= maxLen) return flat;
    const cut = flat.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(' ');
    return (lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).trim() + '...';
  }

  function parseTimestamp(dateStr) {
    if (!dateStr) return 0;
    const ms = Date.parse(dateStr);
    return isNaN(ms) ? 0 : ms;
  }

  function formatDate(dateStr, includeTime) {
    const ms = parseTimestamp(dateStr);
    if (!ms) return 'Unknown Date';
    const d = new Date(ms);
    const datePart = d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
    if (!includeTime) return datePart;
    const timePart = d.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    return datePart + ' • ' + timePart;
  }

  function sortNewestFirst(list) {
    return list.slice().sort(function (a, b) {
      return parseTimestamp(b.date) - parseTimestamp(a.date);
    });
  }

  async function fetchAnnouncementsData() {
    const response = await fetch(ANNOUNCEMENTS_ENDPOINT, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error('HTTP ' + response.status + ': ' + response.statusText);
    }
    const payload = await response.json();
    const items = Array.isArray(payload.announcements) ? payload.announcements : [];
    return {
      metadata: payload.metadata || {},
      announcements: sortNewestFirst(items)
    };
  }

  /* ========================================================================
     HOME PAGE PREVIEW (Latest 3: Title, Date & Short Summary - NO Images)
     ======================================================================== */
  async function initHomeAnnouncements(container) {
    const viewAllBtn = document.getElementById('viewAllAnnouncementsBtn');

    try {
      const data = await fetchAnnouncementsData();
      const latest = data.announcements.slice(0, HOME_MAX_ITEMS);

      if (latest.length === 0) {
        container.innerHTML =
          '<div class="empty-announcements" style="padding: 2.5rem 1rem; text-align: center; color: var(--text-muted);">' +
          '<i class="fa-solid fa-scroll" style="font-size: 2rem; color: rgba(229, 185, 79, 0.35); margin-bottom: 0.8rem; display: block;"></i>' +
          '<p style="margin: 0; font-size: 0.95rem;">No announcements posted yet. Check back soon or visit our Discord for updates.</p>' +
          '</div>';
        return;
      }

      container.innerHTML = latest
        .map(function (item) {
          const title = escapeHtml(item.title || 'Guild Announcement');
          const dateLabel = escapeHtml(formatDate(item.date, false));
          const summary = escapeHtml(summarizeText(item.text || '', HOME_SUMMARY_MAX_CHARS));
          const targetUrl = 'announcements.html#ann-' + encodeURIComponent(item.id || '');

          return (
            '<article class="news-item home-ann-item">' +
            '<div class="news-meta">' +
            '<span><i class="fa-regular fa-calendar"></i> ' + dateLabel + '</span>' +
            '</div>' +
            '<h3 class="news-title">' +
            '<a href="' + targetUrl + '" class="home-ann-link">' + title + '</a>' +
            '</h3>' +
            (summary ? '<p class="news-desc">' + summary + '</p>' : '') +
            '</article>'
          );
        })
        .join('');

      if (viewAllBtn) {
        viewAllBtn.style.display = 'inline-flex';
      }
    } catch (err) {
      console.warn('Could not load home announcements:', err);
      container.innerHTML =
        '<div style="padding: 2rem 1rem; text-align: center; color: var(--text-muted);">' +
        '<i class="fa-solid fa-triangle-exclamation" style="font-size: 1.6rem; color: var(--gold-primary); margin-bottom: 0.6rem; display: block;"></i>' +
        '<p style="margin: 0 0 0.85rem 0; font-size: 0.92rem;">Unable to load live announcements right now.</p>' +
        '<a href="announcements.html" class="btn-secondary" style="font-size: 0.78rem; padding: 0.45rem 1rem;">Open Announcements Page</a>' +
        '</div>';
    }
  }

  /* ========================================================================
     FULL ANNOUNCEMENTS PAGE (Dates, Sorted Newest First, Fitted Lazy Images)
     ======================================================================== */
  async function initFullAnnouncements(feedEl) {
    const loadingEl = document.getElementById('annLoading');
    const errorEl = document.getElementById('annError');
    const errorMsgEl = document.getElementById('annErrorMessage');
    const emptyEl = document.getElementById('annEmpty');
    const loadMoreWrap = document.getElementById('annLoadMoreWrap');
    const loadMoreBtn = document.getElementById('annLoadMoreBtn');
    const remainingCountEl = document.getElementById('annRemainingCount');
    const totalCountEl = document.getElementById('metaTotalAnnouncements');
    const syncedAtEl = document.getElementById('metaSyncedAt');
    const retryBtn = document.getElementById('annRetryBtn');

    // Lightbox elements
    const lightbox = document.getElementById('annLightbox');
    const lightboxImg = document.getElementById('annLightboxImg');
    const lightboxClose = document.getElementById('annLightboxClose');
    const lightboxCaption = document.getElementById('annLightboxCaption');

    let allAnnouncements = [];
    let renderedCount = 0;

    function openLightbox(src, title) {
      if (!lightbox || !lightboxImg) return;
      lightboxImg.src = src;
      lightboxImg.alt = title || 'Announcement image';
      if (lightboxCaption) lightboxCaption.textContent = title || '';
      lightbox.classList.add('open');
      lightbox.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }

    function closeLightbox() {
      if (!lightbox) return;
      lightbox.classList.remove('open');
      lightbox.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
      if (lightboxImg) lightboxImg.src = '';
    }

    if (lightboxClose) lightboxClose.addEventListener('click', closeLightbox);
    if (lightbox) {
      lightbox.addEventListener('click', function (e) {
        if (e.target === lightbox) closeLightbox();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && lightbox && lightbox.classList.contains('open')) {
        closeLightbox();
      }
    });

    function buildCardHtml(item, isNewest) {
      const safeId = escapeHtml(item.id || '');
      const title = escapeHtml(item.title || 'Guild Announcement');
      const dateLabel = escapeHtml(formatDate(item.date, false));
      const bodyHtml = formatAnnouncementText(item.text || '');
      const images = Array.isArray(item.images) ? item.images.filter(Boolean) : [];

      let mediaHtml = '';
      if (images.length > 0) {
        const gridClass = images.length > 1 ? 'ann-media-grid multi' : 'ann-media-grid single';
        const thumbs = images
          .map(function (url, idx) {
            const safeUrl = escapeHtml(url);
            return (
              '<button type="button" class="ann-image-frame" data-lightbox-src="' + safeUrl + '" data-lightbox-title="' + title + '" aria-label="Enlarge image ' + (idx + 1) + '">' +
              '<img src="' + safeUrl + '" alt="' + title + ' attachment ' + (idx + 1) + '" class="ann-image" loading="lazy" decoding="async" onerror="this.closest(\'.ann-image-frame\').style.display=\'none\'">' +
              '<span class="ann-zoom-hint"><i class="fa-solid fa-magnifying-glass-plus"></i> Click to enlarge</span>' +
              '</button>'
            );
          })
          .join('');
        mediaHtml = '<div class="' + gridClass + '">' + thumbs + '</div>';
      }

      return (
        '<article class="content-panel ann-card" id="ann-' + safeId + '">' +
        '<header class="ann-card-header">' +
        '<div class="ann-meta-row">' +
        (isNewest ? '<span class="ann-latest-badge"><i class="fa-solid fa-bolt"></i> Latest</span>' : '') +
        '<span class="rule-updated-badge ann-date-right"><i class="fa-regular fa-calendar-check"></i> <strong>' + dateLabel + '</strong></span>' +
        '</div>' +
        '<h2 class="ann-card-title">' + title + '</h2>' +
        '</header>' +
        mediaHtml +
        (bodyHtml ? '<div class="ann-card-body">' + bodyHtml + '</div>' : '') +
        '</article>'
      );
    }

    function renderNextBatch(batchSize) {
      const nextSlice = allAnnouncements.slice(renderedCount, renderedCount + batchSize);
      if (nextSlice.length === 0) return;

      const html = nextSlice
        .map(function (item, idx) {
          const isNewest = renderedCount === 0 && idx === 0;
          return buildCardHtml(item, isNewest);
        })
        .join('');

      feedEl.insertAdjacentHTML('beforeend', html);
      renderedCount += nextSlice.length;

      const remaining = allAnnouncements.length - renderedCount;
      if (loadMoreWrap && remainingCountEl) {
        if (remaining > 0) {
          loadMoreWrap.style.display = 'flex';
          remainingCountEl.textContent = remaining;
        } else {
          loadMoreWrap.style.display = 'none';
        }
      }
    }

    feedEl.addEventListener('click', function (e) {
      const btn = e.target.closest('.ann-image-frame');
      if (!btn) return;
      const src = btn.getAttribute('data-lightbox-src');
      const title = btn.getAttribute('data-lightbox-title');
      if (src) openLightbox(src, title);
    });

    if (loadMoreBtn) {
      loadMoreBtn.addEventListener('click', function () {
        renderNextBatch(PAGE_BATCH_SIZE);
      });
    }

    async function load() {
      loadingEl.style.display = 'block';
      feedEl.style.display = 'none';
      feedEl.innerHTML = '';
      errorEl.style.display = 'none';
      emptyEl.style.display = 'none';
      if (loadMoreWrap) loadMoreWrap.style.display = 'none';
      renderedCount = 0;

      try {
        const data = await fetchAnnouncementsData();
        allAnnouncements = data.announcements;

        if (totalCountEl) totalCountEl.textContent = allAnnouncements.length;
        if (syncedAtEl) {
          syncedAtEl.textContent = data.metadata.syncedAt
            ? formatDate(data.metadata.syncedAt, true)
            : 'Live';
        }

        loadingEl.style.display = 'none';

        if (allAnnouncements.length === 0) {
          emptyEl.style.display = 'block';
          return;
        }

        feedEl.style.display = 'flex';

        // If user navigated to a hash like #ann-123, ensure enough items are rendered to scroll to it
        let initialBatch = PAGE_BATCH_SIZE;
        const hash = window.location.hash;
        if (hash && hash.indexOf('#ann-') === 0) {
          const targetId = decodeURIComponent(hash.slice(5));
          const targetIdx = allAnnouncements.findIndex(function (a) {
            return String(a.id) === targetId;
          });
          if (targetIdx >= initialBatch) {
            initialBatch = targetIdx + 1;
          }
        }

        renderNextBatch(initialBatch);

        if (hash && hash.indexOf('#ann-') === 0) {
          const targetEl = document.getElementById(hash.slice(1));
          if (targetEl) {
            setTimeout(function () {
              targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
              targetEl.classList.add('ann-card-highlight');
            }, 120);
          }
        }
      } catch (err) {
        console.warn('Announcements fetch failed:', err);
        loadingEl.style.display = 'none';
        errorEl.style.display = 'block';
        if (errorMsgEl) {
          errorMsgEl.textContent = 'Could not load live announcements: ' + err.message;
        }
      }
    }

    if (retryBtn) retryBtn.addEventListener('click', load);
    load();
  }

  document.addEventListener('DOMContentLoaded', function () {
    const homeContainer = document.getElementById('homeAnnouncementsList');
    if (homeContainer) {
      initHomeAnnouncements(homeContainer);
    }

    const fullFeed = document.getElementById('announcementsFeed');
    if (fullFeed) {
      initFullAnnouncements(fullFeed);
    }
  });
})();
