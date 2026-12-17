/**
 * Blackwing Guild - Photo Album Loader & Interactive Lightbox
 * Reads from data/gallery.json by default.
 * To sync directly from Cloudflare Worker later, replace GALLERY_SOURCE with your Worker URL.
 */
(function () {
  const GALLERY_SOURCE = 'data/gallery.json';
  const PAGE_BATCH_SIZE = 12;
  const SHORT_DESC_MAX_CHARS = 95;

  // Offline / file:// preview fallback snapshot
  const FALLBACK_PHOTOS = [
    {
      id: 'sample-1',
      title: 'Sample: Frozen Citadel Victory',
      date: '2026-12-17',
      image: 'assets/images/hero-banner.jpg',
      shortDesc: 'A sample raid memory card — replace with your favorite Blackwing screenshot.',
      fullDesc:
        'This is a sample entry to preview the Guild Photo Album layout.\n\nWhen visitors click a thumbnail, the full screenshot opens here alongside the complete story, raid banter, or memorable moment behind the picture. You can navigate between photos using the left/right arrows or keyboard arrow keys.'
    },
    {
      id: 'sample-2',
      title: 'Sample: Core Roster Gathering',
      date: '2026-11-22',
      image: 'assets/images/hero-banner-2.jpg',
      shortDesc: 'Pre-pull buffs, ready checks, and calm comms before entering the citadel.',
      fullDesc:
        'Every memorable raid night starts with everyone lined up, flasks ticking, and Discord full of laughs before the countdown begins.\n\nYou can manage these entries directly in data/gallery.json or connect this page to your Discord -> Cloudflare Worker pipeline whenever you\'re ready.'
    },
    {
      id: 'sample-3',
      title: 'Sample: Northrend Campaign Begins',
      date: '2026-10-15',
      image: 'assets/images/page-bg.jpg',
      shortDesc: 'Early guild nights marching together through Icecrown.',
      fullDesc:
        'Looking back at where our Icecrown progression journey started under the Blackwing banner.\n\nSwitch the sort order at the top between Newest First and Oldest First to relive guild milestones chronologically.'
    }
  ];

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function parseTimestamp(dateStr) {
    if (!dateStr) return 0;
    const ms = Date.parse(dateStr);
    return isNaN(ms) ? 0 : ms;
  }

  function formatDate(dateStr) {
    const ms = parseTimestamp(dateStr);
    if (!ms) return 'Unknown Date';
    return new Date(ms).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  }

  function summarizeText(raw, maxLen) {
    if (!raw) return '';
    const flat = String(raw).replace(/\s+/g, ' ').trim();
    if (flat.length <= maxLen) return flat;
    const cut = flat.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(' ');
    return (lastSpace > maxLen * 0.6 ? cut.slice(0, lastSpace) : cut).trim() + '...';
  }

  function formatStoryHtml(rawText) {
    if (!rawText) return '';
    const normalized = String(rawText).replace(/\r\n/g, '\n').trim();
    if (!normalized) return '';
    return normalized
      .split(/\n{2,}/)
      .map(function (para) {
        return '<p class="album-modal-paragraph">' + escapeHtml(para.trim()).replace(/\n/g, '<br>') + '</p>';
      })
      .join('');
  }

  const YOUTUBE_URL_REGEX = /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^\s<>"']*?&)?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})(?:[^\s<>"']*)/gi;

  function extractYouTubeIds(str) {
    if (!str) return [];
    const text = String(str).trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(text)) {
      return [text];
    }
    const ids = [];
    let match;
    YOUTUBE_URL_REGEX.lastIndex = 0;
    while ((match = YOUTUBE_URL_REGEX.exec(text)) !== null) {
      if (match[1] && ids.indexOf(match[1]) === -1) {
        ids.push(match[1]);
      }
    }
    return ids;
  }

  function stripYouTubeUrls(str) {
    if (!str) return '';
    YOUTUBE_URL_REGEX.lastIndex = 0;
    return String(str).replace(YOUTUBE_URL_REGEX, '').replace(/\n{3,}/g, '\n\n').trim();
  }

  // Supports local gallery.json, Discord/Cloudflare images, and YouTube links
  function normalizePhotos(rawItems) {
    const normalized = [];
    rawItems.forEach(function (item, idx) {
      const rawDesc = item.fullDesc || item.description || item.text || '';
      const imageList = Array.isArray(item.images) && item.images.length > 0
        ? item.images.filter(Boolean)
        : (item.image ? [item.image] : []);

      // Collect YouTube IDs from explicit fields (youtubeId, youtubeUrl, video, videos) or inside message text
      const videoCandidates = [];
      if (item.youtubeId) videoCandidates.push(item.youtubeId);
      if (item.youtubeUrl) videoCandidates.push(item.youtubeUrl);
      if (item.video) videoCandidates.push(item.video);
      if (Array.isArray(item.videos)) {
        item.videos.forEach(function (v) { if (v) videoCandidates.push(v); });
      }
      if (rawDesc) videoCandidates.push(rawDesc);

      const videoIds = [];
      videoCandidates.forEach(function (candidate) {
        extractYouTubeIds(candidate).forEach(function (ytId) {
          if (videoIds.indexOf(ytId) === -1) videoIds.push(ytId);
        });
      });

      const cleanDesc = videoIds.length > 0 ? stripYouTubeUrls(rawDesc) : rawDesc;
      const shortDesc = item.shortDesc || summarizeText(cleanDesc, SHORT_DESC_MAX_CHARS);
      const baseId = item.id || 'media-' + idx;

      imageList.forEach(function (imgUrl, imgIdx) {
        normalized.push({
          id: baseId + (imageList.length + videoIds.length > 1 ? '-img-' + (imgIdx + 1) : ''),
          type: 'image',
          title: item.title || 'Guild Memory',
          date: item.date || '',
          image: imgUrl,
          youtubeId: '',
          shortDesc: shortDesc,
          fullDesc: cleanDesc || shortDesc
        });
      });

      videoIds.forEach(function (ytId, vidIdx) {
        normalized.push({
          id: baseId + (imageList.length + videoIds.length > 1 ? '-vid-' + (vidIdx + 1) : ''),
          type: 'youtube',
          title: item.title || 'Guild Video',
          date: item.date || '',
          image: item.thumbnail || ('https://i.ytimg.com/vi/' + ytId + '/hqdefault.jpg'),
          youtubeId: ytId,
          shortDesc: shortDesc,
          fullDesc: cleanDesc || shortDesc
        });
      });
    });
    return normalized;
  }

  document.addEventListener('DOMContentLoaded', function () {
    const gridEl = document.getElementById('albumGrid');
    if (!gridEl) return;

    const loadingEl = document.getElementById('albumLoading');
    const errorEl = document.getElementById('albumError');
    const errorMsgEl = document.getElementById('albumErrorMessage');
    const emptyEl = document.getElementById('albumEmpty');
    const totalCountEl = document.getElementById('metaTotalPhotos');
    const sortNewestBtn = document.getElementById('sortNewestBtn');
    const sortOldestBtn = document.getElementById('sortOldestBtn');
    const loadMoreWrap = document.getElementById('albumLoadMoreWrap');
    const loadMoreBtn = document.getElementById('albumLoadMoreBtn');
    const remainingCountEl = document.getElementById('albumRemainingCount');
    const retryBtn = document.getElementById('albumRetryBtn');

    // Lightbox modal elements
    const modal = document.getElementById('albumLightbox');
    const modalImg = document.getElementById('albumModalImg');
    const modalVideoWrap = document.getElementById('albumModalVideoWrap');
    const modalVideo = document.getElementById('albumModalVideo');
    const modalTitle = document.getElementById('albumModalTitle');
    const modalDate = document.getElementById('albumModalDate');
    const modalStory = document.getElementById('albumModalStory');
    const modalCounter = document.getElementById('albumModalCounter');
    const modalCloseBtn = document.getElementById('albumModalClose');
    const modalPrevBtn = document.getElementById('albumModalPrev');
    const modalNextBtn = document.getElementById('albumModalNext');

    let allPhotos = [];
    let sortedPhotos = [];
    let sortOrder = 'newest'; // 'newest' | 'oldest'
    let renderedCount = 0;
    let activeIndex = -1;
    let touchStartX = 0;

    function applySort() {
      sortedPhotos = allPhotos.slice().sort(function (a, b) {
        const diff = parseTimestamp(b.date) - parseTimestamp(a.date);
        return sortOrder === 'newest' ? diff : -diff;
      });
    }

    function updateSortButtons() {
      if (sortNewestBtn) {
        sortNewestBtn.classList.toggle('active', sortOrder === 'newest');
        sortNewestBtn.setAttribute('aria-pressed', sortOrder === 'newest' ? 'true' : 'false');
      }
      if (sortOldestBtn) {
        sortOldestBtn.classList.toggle('active', sortOrder === 'oldest');
        sortOldestBtn.setAttribute('aria-pressed', sortOrder === 'oldest' ? 'true' : 'false');
      }
    }

    function buildPhotoCard(photo, index) {
      const safeTitle = escapeHtml(photo.title);
      const safeDate = escapeHtml(formatDate(photo.date));
      const safeImg = escapeHtml(photo.image);
      const isVideo = photo.type === 'youtube';

      return (
        '<article class="album-card" data-photo-index="' + index + '" tabindex="0" role="button" aria-label="Open ' + safeTitle + '">' +
        '<div class="album-thumb-wrap">' +
        '<img src="' + safeImg + '" alt="' + safeTitle + '" class="album-thumb" loading="lazy" decoding="async">' +
        (isVideo
          ? '<span class="album-type-badge"><i class="fa-brands fa-youtube"></i> Video</span>' +
            '<span class="album-play-badge"><i class="fa-solid fa-play"></i></span>'
          : '') +
        '<span class="album-thumb-overlay"><i class="fa-solid ' + (isVideo ? 'fa-play' : 'fa-expand') + '"></i> ' + (isVideo ? 'Play Video' : 'View Memory') + '</span>' +
        '</div>' +
        '<div class="album-card-body">' +
        '<div class="album-card-meta">' +
        '<span class="album-card-date"><i class="fa-regular fa-calendar"></i> ' + safeDate + '</span>' +
        '</div>' +
        '<h3 class="album-card-title">' + safeTitle + '</h3>' +
        '</div>' +
        '</article>'
      );
    }

    function renderBatch(batchSize) {
      const slice = sortedPhotos.slice(renderedCount, renderedCount + batchSize);
      if (slice.length === 0) return;

      const startIndex = renderedCount;
      const html = slice
        .map(function (photo, offset) {
          return buildPhotoCard(photo, startIndex + offset);
        })
        .join('');

      gridEl.insertAdjacentHTML('beforeend', html);
      renderedCount += slice.length;

      const remaining = sortedPhotos.length - renderedCount;
      if (loadMoreWrap && remainingCountEl) {
        if (remaining > 0) {
          loadMoreWrap.style.display = 'flex';
          remainingCountEl.textContent = remaining;
        } else {
          loadMoreWrap.style.display = 'none';
        }
      }
    }

    function resetAndRenderGrid() {
      applySort();
      updateSortButtons();
      gridEl.innerHTML = '';
      renderedCount = 0;

      if (sortedPhotos.length === 0) {
        gridEl.style.display = 'none';
        if (loadMoreWrap) loadMoreWrap.style.display = 'none';
        emptyEl.style.display = 'block';
        return;
      }

      emptyEl.style.display = 'none';
      gridEl.style.display = 'grid';
      renderBatch(PAGE_BATCH_SIZE);
    }

    function updateModalContent() {
      if (activeIndex < 0 || activeIndex >= sortedPhotos.length) return;
      const photo = sortedPhotos[activeIndex];

      if (photo.type === 'youtube' && photo.youtubeId && modalVideoWrap && modalVideo) {
        modalImg.style.display = 'none';
        modalImg.src = '';
        modalVideoWrap.style.display = 'block';
        modalVideo.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(photo.youtubeId) + '?autoplay=1&rel=0';
      } else {
        if (modalVideoWrap && modalVideo) {
          modalVideo.src = '';
          modalVideoWrap.style.display = 'none';
        }
        modalImg.style.display = 'block';
        modalImg.src = photo.image;
        modalImg.alt = photo.title;
      }

      modalTitle.textContent = photo.title;
      modalDate.innerHTML = '<i class="fa-regular fa-calendar-check"></i> <strong>' + escapeHtml(formatDate(photo.date)) + '</strong>';
      modalStory.innerHTML = formatStoryHtml(photo.fullDesc);
      modalCounter.textContent = (activeIndex + 1) + ' / ' + sortedPhotos.length;

      const multi = sortedPhotos.length > 1;
      if (modalPrevBtn) modalPrevBtn.style.display = multi ? 'flex' : 'none';
      if (modalNextBtn) modalNextBtn.style.display = multi ? 'flex' : 'none';
    }

    function openLightbox(index) {
      if (!modal || index < 0 || index >= sortedPhotos.length) return;
      activeIndex = index;
      updateModalContent();
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }

    function closeLightbox() {
      if (!modal) return;
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
      modalImg.src = '';
      if (modalVideo) modalVideo.src = '';
      if (modalVideoWrap) modalVideoWrap.style.display = 'none';
      activeIndex = -1;
    }

    function stepPhoto(delta) {
      if (sortedPhotos.length <= 1 || activeIndex === -1) return;
      activeIndex = (activeIndex + delta + sortedPhotos.length) % sortedPhotos.length;
      updateModalContent();
    }

    gridEl.addEventListener('click', function (e) {
      const card = e.target.closest('.album-card');
      if (!card) return;
      const idx = parseInt(card.getAttribute('data-photo-index'), 10);
      if (!isNaN(idx)) openLightbox(idx);
    });

    gridEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.album-card');
      if (!card) return;
      e.preventDefault();
      const idx = parseInt(card.getAttribute('data-photo-index'), 10);
      if (!isNaN(idx)) openLightbox(idx);
    });

    if (sortNewestBtn) {
      sortNewestBtn.addEventListener('click', function () {
        if (sortOrder === 'newest') return;
        sortOrder = 'newest';
        resetAndRenderGrid();
      });
    }

    if (sortOldestBtn) {
      sortOldestBtn.addEventListener('click', function () {
        if (sortOrder === 'oldest') return;
        sortOrder = 'oldest';
        resetAndRenderGrid();
      });
    }

    if (loadMoreBtn) {
      loadMoreBtn.addEventListener('click', function () {
        renderBatch(PAGE_BATCH_SIZE);
      });
    }

    if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeLightbox);
    if (modalPrevBtn) modalPrevBtn.addEventListener('click', function () { stepPhoto(-1); });
    if (modalNextBtn) modalNextBtn.addEventListener('click', function () { stepPhoto(1); });

    if (modal) {
      modal.addEventListener('click', function (e) {
        if (e.target === modal) closeLightbox();
      });

      modal.addEventListener('touchstart', function (e) {
        if (e.changedTouches && e.changedTouches[0]) {
          touchStartX = e.changedTouches[0].screenX;
        }
      }, { passive: true });

      modal.addEventListener('touchend', function (e) {
        if (!e.changedTouches || !e.changedTouches[0]) return;
        const diffX = e.changedTouches[0].screenX - touchStartX;
        if (Math.abs(diffX) > 45) {
          stepPhoto(diffX < 0 ? 1 : -1);
        }
      }, { passive: true });
    }

    document.addEventListener('keydown', function (e) {
      if (!modal || !modal.classList.contains('open')) return;
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') stepPhoto(-1);
      else if (e.key === 'ArrowRight') stepPhoto(1);
    });

    async function loadAlbum() {
      loadingEl.style.display = 'block';
      gridEl.style.display = 'none';
      errorEl.style.display = 'none';
      emptyEl.style.display = 'none';
      if (loadMoreWrap) loadMoreWrap.style.display = 'none';

      try {
        const res = await fetch(GALLERY_SOURCE, { cache: 'no-store' });
        if (!res.ok) {
          throw new Error('HTTP ' + res.status);
        }
        const payload = await res.json();
        const items = Array.isArray(payload)
          ? payload
          : (payload.photos || payload.album || payload.gallery || payload.announcements || payload.items || []);
        allPhotos = normalizePhotos(items);
      } catch (err) {
        console.warn('Album fetch failed, using embedded preview fallback:', err);
        if (window.location.protocol === 'file:' && FALLBACK_PHOTOS.length > 0) {
          allPhotos = normalizePhotos(FALLBACK_PHOTOS);
        } else {
          loadingEl.style.display = 'none';
          errorEl.style.display = 'block';
          if (errorMsgEl) errorMsgEl.textContent = 'Could not load photo album (' + err.message + ').';
          return;
        }
      }

      loadingEl.style.display = 'none';
      if (totalCountEl) totalCountEl.textContent = allPhotos.length;
      resetAndRenderGrid();
    }

    if (retryBtn) retryBtn.addEventListener('click', loadAlbum);
    loadAlbum();
  });
})();
