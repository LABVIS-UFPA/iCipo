// Os highlights são obtidos exclusivamente pelo background, que consulta o servidor via WebSocket.
// Não há persistência nem leitura de artigos/highlights em chrome.storage.local.
let currentHighlights = {};
let normalizedHighlightMap = new Map();
let rawHighlightMap = new Map();
let currentHighlightedArticles = [];
let normalizedArticlesList = [];
let articlesByDoi = new Map();
let articlesByExactTitle = new Map();
let highlightsEnabled = true;
let refreshPromise = null;
let mutationTimer = null;
let highlightsWatcherStarted = false;
let highlightObserver = null;
let isPainting = false;

const REMOVABLE_HIGHLIGHT_PARAMS = new Set([
  'casa_token',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid'
]);

const normalizedHighlightUrlCache = new Map();
const MAX_HIGHLIGHT_URL_CACHE = 4000;

/**
 * Mantém a mesma regra de identidade usada pelo servidor para que uma URL
 * continue sendo reconhecida mesmo quando o Scholar/navegador altera a ordem
 * dos parâmetros ou acrescenta identificadores de rastreamento.
 */
function normalizeHighlightUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';

  const cached = normalizedHighlightUrlCache.get(raw);
  if (cached !== undefined) return cached;

  let result;
  try {
    const url = new URL(raw, window.location.href);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();

    if (url.search) {
      for (const key of [...url.searchParams.keys()]) {
        if (REMOVABLE_HIGHLIGHT_PARAMS.has(key.toLowerCase())) {
          url.searchParams.delete(key);
        }
      }

      const sortedParams = [...url.searchParams.entries()]
        .sort(([keyA, valueA], [keyB, valueB]) => {
          const keyComparison = keyA.localeCompare(keyB);
          return keyComparison || valueA.localeCompare(valueB);
        });
      url.search = '';
      for (const [key, itemValue] of sortedParams) {
        url.searchParams.append(key, itemValue);
      }
    }

    if (url.pathname.length > 1) {
      url.pathname = url.pathname.replace(/\/+$/g, '');
    }

    result = url.toString();
  } catch {
    result = raw
      .replace(/([?&])casa_token=[^&#]*/gi, '$1')
      .replace(/[?&]+$/g, '')
      .replace(/#.*$/g, '')
      .replace(/\/+$/g, '');
  }

  if (normalizedHighlightUrlCache.size >= MAX_HIGHLIGHT_URL_CACHE) {
    normalizedHighlightUrlCache.clear();
  }
  normalizedHighlightUrlCache.set(raw, result);
  return result;
}

function linkMatchesStoredUrl(anchorHref, storedUrl) {
  const href = String(anchorHref || '').trim();
  const target = String(storedUrl || '').trim();
  if (!href || !target) return false;

  const normalizedHref = normalizeHighlightUrl(href);
  const normalizedTarget = normalizeHighlightUrl(target);
  const prefixSuffix = href.startsWith(target) ? href.slice(target.length) : null;
  const safeLegacyPrefix = prefixSuffix !== null
    && (prefixSuffix === '' || /^[?&#]/.test(prefixSuffix));

  return (
    (normalizedHref && normalizedTarget && normalizedHref === normalizedTarget)
    || href === target
    || safeLegacyPrefix
  );
}

function getBadgeContrast(hex) {
  if (!hex || typeof hex !== 'string') return '#ffffff';
  let clean = hex.replace('#', '');
  if (clean.length === 3) clean = clean.split('').map(c => c + c).join('');
  if (clean.length !== 6) return '#ffffff';
  const r = parseInt(clean.substr(0, 2), 16);
  const g = parseInt(clean.substr(2, 2), 16);
  const b = parseInt(clean.substr(4, 2), 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 160 ? '#111827' : '#ffffff';
}

function normalizeTitleText(text) {
  return String(text || '')
    .replace(/^\s*\[(?:html|pdf|livro|citação|citacao|book|citation|b)\]\s*/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^(?:html|pdf|livro|citacao|citation|book)\s+/i, '')
    .replace(/[\W_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function setCurrentHighlights(highlights) {
  currentHighlights = highlights && typeof highlights === 'object' ? highlights : {};
  normalizedHighlightMap = new Map();
  rawHighlightMap = new Map();

  for (const [linkUrl, highlightData] of Object.entries(currentHighlights)) {
    const color = typeof highlightData === 'object' && highlightData ? highlightData.color : highlightData;
    const categoryName = typeof highlightData === 'object' && highlightData ? (highlightData.categoryName || '') : '';
    if (!color) continue;

    const entry = { color, categoryName, rawUrl: linkUrl };
    rawHighlightMap.set(linkUrl, entry);
    const normalized = normalizeHighlightUrl(linkUrl);
    if (normalized) {
      normalizedHighlightMap.set(normalized, entry);
    }
  }
}

function setHighlightedArticles(articles) {
  currentHighlightedArticles = Array.isArray(articles) ? articles : [];
  normalizedArticlesList = [];
  articlesByDoi = new Map();
  articlesByExactTitle = new Map();

  for (const item of currentHighlightedArticles) {
    const rawTitle = item?.title ? String(item.title).trim() : '';
    const normTitle = rawTitle.length >= 10 ? normalizeTitleText(rawTitle) : '';
    const rawDoi = item?.doi ? String(item.doi).trim().toLowerCase() : '';
    const cleanDoi = rawDoi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^[./]+|[./]+$/g, '');

    if (normTitle || cleanDoi) {
      const normalizedItem = {
        id: item.id,
        rawTitle,
        normTitle,
        doi: cleanDoi || null,
        url: item.url || null,
        color: item.color || '#4CAF50',
        categoryLabel: item.categoryLabel || 'Salvo',
        outcome: item.outcome || 'pending'
      };
      normalizedArticlesList.push(normalizedItem);
      if (cleanDoi && !articlesByDoi.has(cleanDoi)) {
        articlesByDoi.set(cleanDoi, normalizedItem);
      }
      if (normTitle && normTitle.length >= 12 && !articlesByExactTitle.has(normTitle)) {
        articlesByExactTitle.set(normTitle, normalizedItem);
      }
    }
  }
}

function applyTitleHighlight(el, item) {
  if (!el) return;

  // No Scopus e outras bases, o título está dentro de um <a> com classes CSS do framework.
  // Destacar o <a> (ou o elemento mais direto) garante que o contorno fique no botão/link clicável.
  const parentAnchor = el.closest('a');
  const childAnchor = el.querySelector('a');
  const target = parentAnchor || childAnchor || el;

  if (target.classList.contains('ic-generic-title-highlight') || target.closest('.ic-generic-title-highlight')) {
    return;
  }

  target.classList.add('ic-generic-title-highlight');
  target.setAttribute('data-icipo-article-id', String(item.id || ''));

  // Estilização com important para sobrepor regras de reset como 'focus-ring: none' do Scopus
  target.style.setProperty('outline', `2px solid ${item.color}`, 'important');
  target.style.setProperty('outline-offset', '2px', 'important');
  target.style.setProperty('background-color', `${item.color}28`, 'important');
  target.style.setProperty('box-shadow', `0 0 0 2px ${item.color}40`, 'important');
  target.style.setProperty('border-radius', '4px', 'important');

  if (target.tagName && target.tagName.toLowerCase() === 'span') {
    target.style.setProperty('display', 'inline-block', 'important');
  }

  if (!target.querySelector('.ic-title-badge')) {
    const badge = document.createElement('span');
    badge.className = 'ic-title-badge';
    badge.textContent = ` [iCipó: ${item.categoryLabel}] `;
    badge.style.cssText = `
      display: inline-block !important;
      font-size: 0.72em !important;
      font-weight: 700 !important;
      line-height: 1.2 !important;
      color: ${item.color} !important;
      background-color: rgba(255, 255, 255, 0.95) !important;
      border: 1.5px solid ${item.color} !important;
      border-radius: 4px !important;
      padding: 1px 5px !important;
      margin-left: 6px !important;
      vertical-align: middle !important;
      pointer-events: none !important;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.15) !important;
      z-index: 10 !important;
    `;
    target.appendChild(badge);
  }
}

function clearPaintedHighlights() {
  document.querySelectorAll('.ic-category-badge[data-icipo-badge="true"]').forEach((el) => el.remove());
  document.querySelectorAll('a.ic-highlighted-link').forEach((link) => {
    link.style.backgroundColor = '';
    link.classList.remove('ic-highlighted-link');
  });

  document.querySelectorAll('.ic-generic-title-highlight').forEach((el) => {
    el.style.outline = '';
    el.style.outlineOffset = '';
    el.style.backgroundColor = '';
    el.style.boxShadow = '';
    el.style.borderRadius = '';
    el.style.display = '';
    el.removeAttribute('data-icipo-article-id');
    el.classList.remove('ic-generic-title-highlight');
    const badge = el.querySelector('.ic-title-badge');
    if (badge) badge.remove();
  });
}

function findHighlightForHref(href) {
  if (!href) return null;
  const direct = rawHighlightMap.get(href);
  if (direct) return direct;

  const normalized = normalizeHighlightUrl(href);
  if (normalized) {
    const byNorm = normalizedHighlightMap.get(normalized);
    if (byNorm) return byNorm;
  }

  // Fallback para prefixo sem query/hash (ex.: URL armazenada sem ?param)
  const baseHref = href.split(/[?&#]/)[0];
  if (baseHref && baseHref !== href) {
    const byBase = rawHighlightMap.get(baseHref) || normalizedHighlightMap.get(normalizeHighlightUrl(baseHref));
    if (byBase) return byBase;
  }
  return null;
}

function paintHighlights({ reset = false } = {}) {
  if (isPainting) return;
  isPainting = true;

  // Pausa o MutationObserver durante alterações do próprio iCipó para evitar loop infinito
  if (highlightObserver) {
    highlightObserver.disconnect();
  }

  try {
    if (reset || !highlightsEnabled) {
      clearPaintedHighlights();
    }

    if (!highlightsEnabled) {
      return;
    }

    const hasUrlHighlights = normalizedHighlightMap.size > 0;
    const hasDoiHighlights = articlesByDoi.size > 0;

    // 1. Aplica destaque por URL e por DOI em uma única varredura O(L) de âncoras
    if (hasUrlHighlights || hasDoiHighlights) {
      const anchors = document.querySelectorAll('a[href]');
      for (const link of anchors) {
        const href = link.href;
        if (!href) continue;

        if (hasUrlHighlights && !link.classList.contains('ic-highlighted-link')) {
          const match = findHighlightForHref(href);
          if (match) {
            link.classList.add('ic-highlighted-link');
            link.style.backgroundColor = match.color;
            if (match.categoryName) {
              const nextEl = link.nextElementSibling;
              if (!nextEl || !nextEl.classList?.contains('ic-category-badge')) {
                const badge = document.createElement('span');
                badge.className = 'ic-category-badge';
                badge.setAttribute('data-icipo-badge', 'true');
                badge.textContent = match.categoryName;
                badge.style.display = 'inline-block';
                badge.style.marginLeft = '6px';
                badge.style.padding = '1px 6px';
                badge.style.fontSize = '11px';
                badge.style.fontWeight = '600';
                badge.style.lineHeight = '14px';
                badge.style.borderRadius = '10px';
                badge.style.backgroundColor = match.color;
                badge.style.color = getBadgeContrast(match.color);
                badge.style.verticalAlign = 'middle';
                badge.style.boxShadow = '0 1px 2px rgba(0,0,0,0.15)';
                badge.style.pointerEvents = 'none';
                badge.style.userSelect = 'none';
                link.insertAdjacentElement('afterend', badge);
              }
            }
          }
        }

        if (hasDoiHighlights && !link.classList.contains('ic-generic-title-highlight')) {
          const doi = extractDoiFromUrl(href);
          if (doi) {
            const doiItem = articlesByDoi.get(doi.toLowerCase());
            if (doiItem) {
              applyTitleHighlight(link, doiItem);
            }
          }
        }
      }
    }

    // 2. Casamento genérico por Título (ACM, IEEE, Scopus, Springer, etc.)
    if (normalizedArticlesList.length === 0) {
      return;
    }

    const titleCandidates = document.querySelectorAll('h1, h2, h3, h4, [role="heading"], a, span, p, strong');
    for (const el of titleCandidates) {
      if (
        el.classList.contains('ic-generic-title-highlight') ||
        el.classList.contains('ic-highlighted-link') ||
        el.classList.contains('ic-category-badge') ||
        el.classList.contains('ic-title-badge') ||
        el.children.length > 4 ||
        el.closest('.ic-generic-title-highlight')
      ) {
        continue;
      }

      const rawText = el.textContent || '';
      const textLen = rawText.trim().length;
      if (textLen < 15 || textLen > 420) continue;

      const normElText = normalizeTitleText(rawText);
      const normLen = normElText.length;
      if (normLen < 15) continue;

      // Fast-path O(1): título exato
      const exactMatch = articlesByExactTitle.get(normElText);
      if (exactMatch) {
        applyTitleHighlight(el, exactMatch);
        continue;
      }

      // Fallback parcial otimizado com pré-filtro por comprimento
      if (normLen < 20) continue;
      for (const item of normalizedArticlesList) {
        const titleLen = item.normTitle.length;
        if (titleLen < 12) continue;

        let matched = false;
        if (normLen >= 25 && normLen >= titleLen && normElText.includes(item.normTitle)) {
          matched = true;
        } else if (titleLen >= 25 && titleLen > normLen && (normLen / titleLen) >= 0.70 && item.normTitle.includes(normElText)) {
          matched = true;
        }

        if (matched) {
          applyTitleHighlight(el, item);
          break;
        }
      }
    }
  } finally {
    isPainting = false;
    if (highlightObserver && (document.body || document.documentElement)) {
      highlightObserver.observe(document.body || document.documentElement, {
        childList: true,
        subtree: true
      });
    }
  }
}

async function refreshHighlightsFromWs() {
  if (refreshPromise) return refreshPromise;

  refreshPromise = new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: 'getHighlightsFromWs' }, (response) => {
      try {
        if (chrome.runtime.lastError) {
          console.warn('iCipo: não foi possível consultar highlights via WS:', chrome.runtime.lastError.message);
          resolve();
          return;
        }

        setCurrentHighlights(response?.highlightedLinks);
        setHighlightedArticles(response?.highlightedArticles || []);
        highlightsEnabled = response?.active !== false;
        paintHighlights({ reset: true });
      } finally {
        refreshPromise = null;
        resolve();
      }
    });
  });

  return refreshPromise;
}

function isOwnBadgeNode(node) {
  if (!node || node.nodeType !== 1) return false;
  return node.classList?.contains('ic-category-badge') || node.classList?.contains('ic-title-badge');
}

function watchForChanges() {
  if (highlightsWatcherStarted || typeof MutationObserver === 'undefined') return;
  highlightsWatcherStarted = true;

  highlightObserver = new MutationObserver((mutations) => {
    if (isPainting || !highlightsEnabled) return;
    if (normalizedHighlightMap.size === 0 && normalizedArticlesList.length === 0) return;

    let hasRelevantAddition = false;
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType === 1 && !isOwnBadgeNode(node)) {
          hasRelevantAddition = true;
          break;
        }
      }
      if (hasRelevantAddition) break;
    }
    if (!hasRelevantAddition) return;

    clearTimeout(mutationTimer);
    mutationTimer = setTimeout(() => paintHighlights({ reset: false }), 250);
  });

  highlightObserver.observe(document.body || document.documentElement, {
    childList: true,
    subtree: true
  });
}

function initializeHighlights() {
  refreshHighlightsFromWs();
  watchForChanges();
}

// Em document_idle, o script pode ser injetado depois de DOMContentLoaded ter
// ocorrido. Nesse caso, inicializa imediatamente.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeHighlights, { once: true });
} else {
  initializeHighlights();
}

window.addEventListener('load', refreshHighlightsFromWs);
window.addEventListener('pageshow', refreshHighlightsFromWs);

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.action === 'refreshHighlights') {
    refreshHighlightsFromWs();
  }
});

// Extract DOI from a URL string if embedded.
function extractDoiFromUrl(url) {
  if (!url) return null;
  // Match a standard DOI pattern anywhere in the URL
  const match = String(url).match(/\b(10\.\d{4,9}\/[-._;()\/:A-Z0-9]+)/i);
  return match ? match[1].replace(/[.)]+$/, '') : null;
}

// Async: try CrossRef API to find a DOI by title + year.
async function fetchDoiFromCrossRef(title, year) {
  if (!title || title.length < 10) return null;
  try {
    const q = encodeURIComponent(title);
    const url = `https://api.crossref.org/works?query.title=${q}&rows=1&select=DOI,title,published-print,published-online`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const json = await res.json();
    const item = json?.message?.items?.[0];
    if (!item?.DOI) return null;
    // Sanity check: title should be roughly similar
    const foundTitle = (item.title?.[0] || '').toLowerCase();
    const queryTitle = title.toLowerCase();
    if (foundTitle.length > 0 && !foundTitle.includes(queryTitle.slice(0, 20).trim())) return null;
    return item.DOI;
  } catch {
    return null;
  }
}

// Async: Enrich paper metadata using multi-provider API strategy with fallback.
// Returns an object with enriched metadata (title, authors, year, publication, etc.)
// Providers in order of priority: OpenAlex → Semantic Scholar → CrossRef

// Provider 1: OpenAlex API - Highest priority, extensive coverage
async function enrichPaperMetadataWithOpenAlex(doi, title, year) {
  try {
    let url;
    if (doi) {
      // Try to fetch directly by DOI
      url = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`;
    } else if (title) {
      // Fallback to title search
      const q = encodeURIComponent(title);
      url = `https://api.openalex.org/works?search=${q}&per_page=1`;
    } else {
      return null;
    }

    const res = await fetch(url, { 
      signal: AbortSignal.timeout(5000),
      headers: { 'Accept': 'application/json' }
    });
    
    if (res.status === 429) throw new Error('rate_limit');
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    
    const json = await res.json();
    const work = doi ? json : json?.results?.[0];
    
    if (!work) return null;

    // Extract structured data from OpenAlex
    const title_result = work.title || '';
    const authorsRaw = work.authorships?.map(a => {
      const author = a.author;
      return author?.display_name || '';
    }).filter(Boolean).join(', ') || '';
    
    const pub_date = work['publication_date'];
    const year_result = pub_date ? parseInt(pub_date.substring(0, 4)) : null;
    
    const publication = work['host_venue']?.display_name || '';
    const publisher = work['host_venue']?.publisher || '';
    const citationsCount = work['cited_by_count'] || null;

    return {
      title: title_result || null,
      authorsRaw: authorsRaw || null,
      year: year_result || null,
      publication: publication || null,
      publisher: publisher || null,
      citationsCount: citationsCount || null,
      abstract: work.abstract || null,
      doi: work.doi ? work.doi.replace('https://doi.org/', '') : null,
      source: 'openalex'
    };
  } catch (e) {
    if (e.message === 'rate_limit') {
      console.warn('OpenAlex rate limit reached, will try next provider');
      throw e; // Re-throw to signal rate limit to caller
    }
    console.error('OpenAlex enrichment failed:', e);
    return null;
  }
}

// Provider 2: Semantic Scholar API - First fallback
async function enrichPaperMetadataWithSemanticScholar(doi, title, year) {
  try {
    let url;
    if (doi) {
      url = `https://api.semanticscholar.org/graph/v1/paper/doi:${encodeURIComponent(doi)}?fields=title,authors,year,venue,publicationVenue,citationCount,abstract,referenceCount`;
    } else if (title) {
      const q = encodeURIComponent(title);
      url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${q}&limit=1&fields=title,authors,year,venue,publicationVenue,citationCount,abstract,referenceCount`;
    } else {
      return null;
    }

    const res = await fetch(url, { 
      signal: AbortSignal.timeout(5000),
      headers: { 'Accept': 'application/json' }
    });
    
    if (res.status === 429) throw new Error('rate_limit');
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    
    const json = await res.json();
    const work = doi ? json : json?.data?.[0];
    
    if (!work) return null;

    // Extract structured data from Semantic Scholar
    const title_result = work.title || '';
    const authorsRaw = work.authors?.map(a => a.name || '').filter(Boolean).join(', ') || '';
    const year_result = work.year || null;
    
    const publication = work.venue || work.publicationVenue?.name || '';
    const publisher = work.publicationVenue?.publisher || '';
    const citationsCount = work.citationCount || null;

    return {
      title: title_result || null,
      authorsRaw: authorsRaw || null,
      year: year_result || null,
      publication: publication || null,
      publisher: publisher || null,
      citationsCount: citationsCount || null,
      abstract: work.abstract || null,
      doi: doi || null,
      source: 'semanticscholar'
    };
  } catch (e) {
    if (e.message === 'rate_limit') {
      console.warn('Semantic Scholar rate limit reached, will try next provider');
      throw e; // Re-throw to signal rate limit
    }
    console.error('Semantic Scholar enrichment failed:', e);
    return null;
  }
}

// Provider 3: CrossRef API - Second fallback (Polite Pool)
async function enrichPaperMetadataWithCrossref(doi) {
  if (!doi || typeof doi !== 'string') return null;
  try {
    const url = `https://api.crossref.org/works/${encodeURIComponent(doi)}`;
    const res = await fetch(url, { 
      signal: AbortSignal.timeout(5000),
      headers: { 
        'User-Agent': 'Marcalink-Extension/1.0 (Systematic Literature Review Tool)' 
      }
    });
    
    if (res.status === 429) throw new Error('rate_limit');
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    
    const json = await res.json();
    const work = json?.message;
    if (!work) return null;

    // Extract structured data from CrossRef
    const title = work.title?.[0] || '';
    const authorsRaw = work.author?.map(a => {
      const name = [a.given, a.family].filter(Boolean).join(' ');
      return name || '';
    }).filter(Boolean).join(', ') || '';
    
    const published = work['published-print'] || work['published-online'];
    const year = published ? new Date(published['date-parts'][0].join('-')).getFullYear() : null;
    
    const publication = work['container-title']?.[0] || work['short-container-title']?.[0] || '';
    const publisher = work.publisher || '';
    const citationsCount = work['is-referenced-by-count'] || null;

    return {
      title: title || null,
      authorsRaw: authorsRaw || null,
      year: year || null,
      publication: publication || null,
      publisher: publisher || null,
      citationsCount: citationsCount || null,
      abstract: work.abstract || null,
      doi: work.DOI || null,
      source: 'crossref'
    };
  } catch (e) {
    if (e.message === 'rate_limit') {
      console.warn('CrossRef rate limit reached');
      throw e; // Re-throw to signal rate limit
    }
    console.error('CrossRef enrichment failed:', e);
    return null;
  }
}

// Multi-provider orchestrator with fallback strategy
async function enrichPaperMetadataWithDoi(doi, fallbackTitle = null, fallbackYear = null) {
  if (!doi && !fallbackTitle) return null;
  
  const providers = [
    { name: 'OpenAlex', fn: () => enrichPaperMetadataWithOpenAlex(doi, fallbackTitle, fallbackYear) },
    { name: 'Semantic Scholar', fn: () => enrichPaperMetadataWithSemanticScholar(doi, fallbackTitle, fallbackYear) },
    { name: 'CrossRef', fn: () => enrichPaperMetadataWithCrossref(doi) },
  ];

  let lastRateLimitError = null;

  for (const provider of providers) {
    try {
      console.debug(`Attempting enrichment via ${provider.name}...`);
      const result = await provider.fn();
      
      // If we got meaningful data, return it
      if (result && (result.title || result.authorsRaw || result.year)) {
        console.debug(`✓ Successfully enriched via ${provider.name}`);
        return result;
      }
      
      console.debug(`${provider.name} returned incomplete data, trying next provider...`);
    } catch (e) {
      if (e.message === 'rate_limit') {
        console.warn(`${provider.name} rate limit reached, skipping to next provider`);
        lastRateLimitError = e;
        continue; // Try next provider
      }
      console.debug(`${provider.name} failed: ${e.message}`);
      // Continue to next provider on other errors
    }
  }

  // If all providers failed due to rate limiting, throw to signal client
  if (lastRateLimitError) {
    throw lastRateLimitError;
  }

  return null; // All providers exhausted
}

// Extract best-effort metadata for a given linkUrl on the current page.
// This focuses on Google Scholar's common DOM structure, but degrades gracefully.
function extractMetadataForLink(linkUrl) {
  const anchors = Array.from(document.querySelectorAll('a'))
    .filter(a => linkMatchesStoredUrl(a.href, linkUrl));
  const a = anchors[0];
  if (!a) {
    return { title: linkUrl, authorsRaw: "", year: null };
  }

  // Try Scholar result container. Sem div ancestral (ex.: link dentro de <li>,
  // <p> ou direto no <body>), usa o bloco mais próximo ou o próprio pai, para
  // extrair o que der em vez de falhar.
  const parent = a.parentElement && a.parentElement !== document.body && a.parentElement !== document.documentElement
    ? a.parentElement
    : null;
  const container = a.closest('.gs_r') || a.closest('.gs_ri') || a.closest('div')
    || a.closest('li, article, section, tr, td, p, [class*="result"]')
    || parent
    || a;
  let title = "";
  let authorsRaw = "";
  let year = null;
  let publication = "";
  let publisher = "";
  let snippet = "";
  let citationsCount = null;
  let pdfLink = "";

  const gsR = container.closest('.gs_r') || container;
  const pdfEl = gsR.querySelector('.gs_or_ggsm a');
  if (pdfEl) pdfLink = pdfEl.href;

  // Scholar title is often within .gs_rt
  const tEl = container?.querySelector?.('.gs_rt') || a;
  title = (tEl?.innerText || a.textContent || linkUrl).trim();
  // Clean common tags
  title = title.replace(/^\[(?:PDF|HTML|LIVRO|CITAÇÃO|BOOK|CITATION)\]\s*/i, '').trim();

  const aEl = container?.querySelector?.('.gs_a');
  if (aEl) {
    const metaText = (aEl.innerText || "").trim();
    // Typical format: "Authors - Publication, Year - Publisher"
    const parts = metaText.split(/\s+-\s+/);
    if (parts.length > 0) authorsRaw = parts[0].trim();
    if (parts.length > 1) {
      const pubYearStr = parts[1].trim();
      const yearMatch = pubYearStr.match(/\b(19\d{2}|20\d{2})\b/);
      if (yearMatch) {
        year = Number(yearMatch[1]);
        publication = pubYearStr.replace(yearMatch[1], '').replace(/,\s*$/, '').trim();
      } else {
        publication = pubYearStr;
      }
    }
    if (parts.length > 2) publisher = parts[2].trim();
  }

  // crude year parse fallback: first 4-digit year
  if (!year) {
    const m = (authorsRaw || container?.innerText || "").match(/\b(19\d{2}|20\d{2})\b/);
    if (m) year = Number(m[1]);
  }

  const snippetEl = container?.querySelector?.('.gs_rs');
  if (snippetEl) snippet = (snippetEl.innerText || "").trim();

  const citesEl = Array.from(container?.querySelectorAll?.('.gs_fl a') || []).find(el => el.href.includes('cites='));
  if (citesEl) {
    const citeMatch = citesEl.innerText.match(/\d+/);
    if (citeMatch) citationsCount = Number(citeMatch[0]);
  }

  // Try to extract DOI from the article URL itself
  const doi = extractDoiFromUrl(linkUrl) || extractDoiFromUrl(pdfLink);

  return { title, authorsRaw, year, publication, publisher, snippet, citationsCount, pdfLink, doi };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'SVAT_EXTRACT_METADATA' && msg.linkUrl) {
    // extractMetadataForLink is synchronous; DOI from CrossRef is async.
    // We extract what we can synchronously, then enrich with multi-provider API.
    (async () => {
      try {
        const meta = extractMetadataForLink(msg.linkUrl);
        // If DOI was not in the URL, try CrossRef
        if (!meta.doi && meta.title && meta.title !== msg.linkUrl) {
          meta.doi = await fetchDoiFromCrossRef(meta.title, meta.year);
        }
        // If we have a DOI, enrich metadata with precise multi-provider data
        if (meta.doi) {
          try {
            const enriched = await enrichPaperMetadataWithDoi(meta.doi, meta.title, meta.year);
            if (enriched) {
              // Merge enriched data: use API values if available, fallback to original scraping data
              meta.title = enriched.title || meta.title;
              meta.authorsRaw = enriched.authorsRaw || meta.authorsRaw;
              meta.year = enriched.year || meta.year;
              meta.publication = enriched.publication || meta.publication;
              meta.publisher = enriched.publisher || meta.publisher;
              meta.citationsCount = enriched.citationsCount || meta.citationsCount;
              meta.abstract = enriched.abstract || meta.abstract;
              meta.enrichmentSource = enriched.source || 'unknown';
            }
          } catch (enrichError) {
            // If rate limited, just keep the original scraping data
            if (enrichError.message === 'rate_limit') {
              console.warn('All enrichment providers rate limited, keeping original scraped data');
            } else {
              throw enrichError;
            }
          }
        }
        sendResponse({ ok: true, meta });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
    })();
    return true; // keep channel open for async sendResponse
  }
  if (msg?.type === 'ENRICH_METADATA_MULTIPROVIDER' && msg.doi) {
    // Multi-provider enrichment request from background script
    (async () => {
      try {
        const enriched = await enrichPaperMetadataWithDoi(msg.doi, msg.title, msg.year);
        if (enriched) {
          sendResponse({ ok: true, enriched });
        } else {
          sendResponse({ ok: false, error: "Nenhum provedor conseguiu enriquecer os dados" });
        }
      } catch (e) {
        if (e.message === 'rate_limit') {
          sendResponse({ ok: false, error: "rate_limit" });
        } else {
          sendResponse({ ok: false, error: String(e) });
        }
      }
    })();
    return true; // keep channel open for async sendResponse
  }
});
