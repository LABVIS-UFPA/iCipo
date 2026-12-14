import { writable, derived, get } from 'svelte/store';
import { storage, ICIPO_DATA_REVISION_KEY } from '../../../infrastructure/storage.mjs';
import { Project, Paper } from '../../../core/entities.mjs';
import {
  normalizeUrl,
  normalizeHexColor,
  getOverviewPaperKey,
  mergeOverviewPaper,
  computeOverviewMetrics,
  buildCategoryDistribution,
  getPhaseOverviewStats,
  getOverviewScopedPapers,
  DEFAULT_TUTORIAL_CATEGORIES,
  PAPER_BULK_ACTION_COPY,
  normalizeCategoryMetricType,
  inferMetricTypeFromCategory,
  paperMatchesFilters,
  paperBelongsToPhase,
  getMergedPapers,
  isPaperLockedInActivePhase,
  findPaperIndexForBulk,
  mergePaperSourcesForBulk,
  createBulkClassifiedPaper,
  removePaperClassificationFromActivePhase,
  isPhaseCompleted,
  isDefaultCategory,
  getPapersForCategory,
  getCategoryDeletionBlockReason,
  parseBooleanTags,
  cleanPaperTags,
  getPaperReviewedForPhase,
  setPaperReviewedForPhase,
  wasPaperIncludedInPhase,
  getExclusionCriterion,
  createExclusionCriterion,
  hasCriterionWithTitle,
  getPaperClassificationForPhase,
  isInheritedPhaseClassification,
  normalizeMetricType,
  getInheritanceReviewCandidates,
  buildInheritedPaperReviewStatus,
  isPhaseCreationBlocked
} from './dashboardHelpers.js';


// Tutorial & Intro storage helpers
function tutorialStorageKey(projectID) {
  return projectID ? `icipo:tutorial:${projectID}` : '';
}

export function getTutorialStage(projectID) {
  const key = tutorialStorageKey(projectID);
  if (!key) return null;
  try { return window.localStorage.getItem(key); } catch { return null; }
}

export function setTutorialStage(stage, projectID) {
  const key = tutorialStorageKey(projectID);
  if (!key) return;
  try {
    if (stage) window.localStorage.setItem(key, stage);
    else window.localStorage.removeItem(key);
  } catch {}
}

function dashboardIntroStorageKey(projectID) {
  return projectID ? `icipo:dashboard-intro:${projectID}` : '';
}

export function hasSeenDashboardIntro(projectID) {
  const key = dashboardIntroStorageKey(projectID);
  if (!key) return false;
  try { return window.localStorage.getItem(key) === 'seen'; } catch { return false; }
}

export function markDashboardIntroSeen(projectID) {
  const key = dashboardIntroStorageKey(projectID);
  if (!key) return;
  try { window.localStorage.setItem(key, 'seen'); } catch {}
}

// Stores
export const projectStore = writable({});
export const papersStore = writable([]);
export const highlightedLinksStore = writable({});
export const accessStateStore = writable('loading'); // 'loading' | 'ready' | 'project-required' | 'offline'

export const DASHBOARD_VIEWS = ['overview', 'phases', 'categories', 'papers'];

export function getSavedDashboardView() {
  if (typeof window !== 'undefined' && window.location.hash) {
    const hash = window.location.hash.replace('#', '').toLowerCase().trim();
    if (DASHBOARD_VIEWS.includes(hash)) return hash;
  }
  try {
    const saved = localStorage.getItem('icipo_dashboard_view');
    if (saved && DASHBOARD_VIEWS.includes(saved.toLowerCase().trim())) {
      return saved.toLowerCase().trim();
    }
  } catch {}
  return 'overview';
}

export function persistDashboardView(view) {
  if (!DASHBOARD_VIEWS.includes(view)) return;
  try {
    localStorage.setItem('icipo_dashboard_view', view);
  } catch {}
  try {
    if (typeof window !== 'undefined') {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', `#${view}`);
      } else {
        window.location.hash = `#${view}`;
      }
    }
  } catch {}
}

export const activeViewStore = writable(getSavedDashboardView()); // 'overview' | 'phases' | 'categories' | 'papers'
export const tutorialStageStore = writable(null); // 'overview' | 'categories' | 'phases' | 'scholar' | 'complete'
export const phaseCreationRequiredStore = writable(false);
export const dashboardIntroRequiredStore = writable(false);
export const categoryCreationRequiredStore = writable(false);
export const overviewMetricScopeStore = writable('all');
export const paperSearchQueryStore = writable('');
export const paperMetricFilterStore = writable('all');
export const paperCategoryFilterStore = writable('all');
export const paperPhaseFilterStore = writable('active');
export const phaseArticlesViewModeStore = writable(getSavedPhaseViewMode());

// Dropdown Notice Card Store & Helpers (Avisos animados descendo de cima para baixo)
export const activeNoticeStore = writable(null);
let noticeTimer = null;

export function showNotice(message, type = 'warning', duration = 4800) {
  if (!message) return;
  if (noticeTimer) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  const id = Date.now() + Math.random();
  activeNoticeStore.set({ id, message: String(message), type, duration });
  if (duration > 0) {
    noticeTimer = setTimeout(() => {
      activeNoticeStore.update((curr) => (curr && curr.id === id ? null : curr));
      noticeTimer = null;
    }, duration);
  }
}

export function closeNotice() {
  if (noticeTimer) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  activeNoticeStore.set(null);
}

// Dropdown Confirm Card Store & Helpers (Diálogo de confirmação animado descendo do topo)
export const activeConfirmStore = writable(null);

export function showConfirmDialog({
  title = "Confirmar ação",
  message,
  details = "",
  phaseBadge = null,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  tone = "danger",
  icon = "unmark"
} = {}) {
  return new Promise((resolve) => {
    activeConfirmStore.set({
      id: Date.now() + Math.random(),
      title,
      message,
      details,
      phaseBadge,
      confirmLabel,
      cancelLabel,
      tone,
      icon,
      resolve: (value) => {
        activeConfirmStore.set(null);
        resolve(Boolean(value));
      }
    });
  });
}

export function closeConfirmDialog(result = false) {
  activeConfirmStore.update((curr) => {
    if (curr && typeof curr.resolve === "function") {
      curr.resolve(result);
    }
    return null;
  });
}

export function getSavedPhaseViewMode() {
  try {
    const saved = localStorage.getItem('icipo_phase_articles_view_mode');
    if (saved === 'table' || saved === 'cards') return saved;
  } catch {}
  return 'cards';
}

export function persistPhaseViewMode(mode) {
  if (mode !== 'table' && mode !== 'cards') return;
  try {
    localStorage.setItem('icipo_phase_articles_view_mode', mode);
  } catch {}
}

export function setPhaseArticlesViewMode(mode) {
  if (mode !== 'table' && mode !== 'cards') return;
  phaseArticlesViewModeStore.set(mode);
  persistPhaseViewMode(mode);
}

export const paperCurrentPhaseToggleStore = writable(true);
export const selectedPaperIdsStore = writable(new Set());
export const paperBulkStatusStore = writable({ message: '', tone: '' });
export const currentSnowballParentIdStore = writable(null);
export const currentSnowballTitleStore = writable(null);
export const historyModalPaperStore = writable(null);
export const isHistoryModalOpenStore = writable(false);
export const bulkCategoryModalStore = writable(null); // { outcome, categories, selectedCount }
export const isBulkCategoryModalOpenStore = writable(false);
export const isTutorialOpenStore = writable(false);
export const articleTutorialOpenStore = writable(false);
export const articleTutorialRequiredStore = writable(false);
export const serverStatusStore = writable('Conectado');

export const activePhaseLabelStore = derived(projectStore, ($project) => {
  // Fallback para a última fase quando todas estão concluídas (ef1fde6).
  return $project.activePhaseLabel
    || $project.phases?.find(phase => !phase?.completed)?.label
    || $project.phases?.at?.(-1)?.label
    || null;
});

export const overviewMetricsStore = derived(
  [papersStore, highlightedLinksStore, overviewMetricScopeStore, activePhaseLabelStore, projectStore],
  ([$papers, $links, $scope, $activePhase, $project]) => {
    return computeOverviewMetrics($papers, $links, $scope, $activePhase, $project.categories || []);
  }
);

export const categoryDistributionStore = derived(
  [papersStore, projectStore, highlightedLinksStore, overviewMetricScopeStore, activePhaseLabelStore],
  ([$papers, $project, $links, $scope, $activePhase]) => {
    const consolidated = $papers.filter(p => p?.visited !== false);
    const overviewPapers = getOverviewScopedPapers(consolidated, $scope, $activePhase);
    return buildCategoryDistribution(overviewPapers, $project.categories || [], $links, $scope, $activePhase);
  }
);

export const phaseProgressStore = derived(
  [projectStore, papersStore, activePhaseLabelStore],
  ([$project, $papers, $activePhase]) => {
    const phases = Array.isArray($project.phases) ? $project.phases : [];
    const consolidated = $papers.filter(p => p?.visited !== false);
    return phases.map((phase) => {
      const stats = getPhaseOverviewStats(phase, consolidated.length, consolidated, $activePhase);
      return {
        phase,
        ...stats
      };
    });
  }
);

export const recentArticlesStore = derived(
  [papersStore, overviewMetricScopeStore, activePhaseLabelStore],
  ([$papers, $scope, $activePhase]) => {
    const consolidated = $papers.filter(p => p?.visited !== false);
    const scoped = getOverviewScopedPapers(consolidated, $scope, $activePhase);
    return [...scoped]
      .sort((a, b) => {
        const dateA = a.updatedAt || a.createdAt || "";
        const dateB = b.updatedAt || b.createdAt || "";
        return String(dateB).localeCompare(String(dateA));
      })
      .slice(0, 10);
  }
);

export const filteredPapersStore = derived(
  [
    papersStore,
    projectStore,
    paperSearchQueryStore,
    paperPhaseFilterStore,
    paperMetricFilterStore,
    paperCategoryFilterStore,
    highlightedLinksStore,
    activePhaseLabelStore
  ],
  ([
    $papers,
    $project,
    $search,
    $phase,
    $metric,
    $category,
    $highlighted,
    $activePhase
  ]) => {
    const categories = Array.isArray($project?.categories) ? $project.categories : [];
    const phases = Array.isArray($project?.phases) ? $project.phases : [];
    const effectivePhase = $phase === 'active' ? ($activePhase || 'all') : $phase;

    const filters = {
      q: $search,
      phase: effectivePhase,
      metric: $metric,
      category: $category,
      phases
    };

    // Ordem estável por data de criação (como na main): editar ano ou tags não
    // faz a linha pular de posição na tabela.
    return $papers
      .filter(paper => paperMatchesFilters(paper, filters, categories, $highlighted))
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  }
);

let liveSyncBound = false;
let lastDataRevisionId = '';
let refreshDebounceTimer = null;
let storageChangeListener = null;
let focusRefreshListener = null;
let pageShowRefreshListener = null;
let loadInFlight = null;
let pendingLoadRequest = null;
let lastLoadCompletedAt = 0;

function unwrapStoragePayload(response) {
  if (!response) return {};
  if (response.data && typeof response.data === "object") return response.data;
  return typeof response === "object" ? response : {};
}

async function fetchDashboardDataParallel(project) {
  const [papersResult, activeScopeResult, projectScopeResult] = await Promise.all([
    storage.listPapers(project.id).catch((e) => {
      console.warn('Erro ao carregar lista de artigos:', e);
      return [];
    }),
    storage.get([
      "highlightedLinks",
      "svat_papers",
      "svat_project",
      "svat_current_snowball_parent",
      "svat_current_snowball_title"
    ]).catch((error) => {
      console.warn("Não foi possível carregar os artigos da fase ativa para a visão geral.", error);
      return {};
    }),
    typeof storage.getAllHighlightedLinksForActiveProject === "function"
      ? storage.getAllHighlightedLinksForActiveProject({ includePapers: false }).catch((error) => {
          console.warn("Não foi possível carregar as marcações da fase ativa.", error);
          return {};
        })
      : Promise.resolve({}),
  ]);

  let consolidatedPapers = [];
  if (Array.isArray(papersResult)) consolidatedPapers = papersResult;
  else if (papersResult?.data && Array.isArray(papersResult.data)) consolidatedPapers = papersResult.data;

  const activeScope = unwrapStoragePayload(activeScopeResult);
  const projectScope = unwrapStoragePayload(projectScopeResult);

  const highlightedLinks = projectScope.highlightedLinks
    ? { ...projectScope.highlightedLinks }
    : { ...(activeScope.highlightedLinks || {}) };

  return {
    consolidatedPapers,
    highlightedLinks,
    scopedPapers: Array.isArray(activeScope.svat_papers) ? activeScope.svat_papers : [],
    snowballParent: activeScope.svat_current_snowball_parent || null,
    snowballTitle: activeScope.svat_current_snowball_title || null,
  };
}

// Recarrega o projeto depois de mexer em fases (commit 5dfeb6f da main):
// lê o projeto atual do disco (load_project) e, se falhar, o projeto ativo.
async function loadProjectForDashboard(projectId = null) {
  if (projectId) {
    try {
      const fresh = await storage.loadProject(projectId);
      if (fresh && fresh.id) return fresh;
    } catch (err) {
      console.warn('Não foi possível recarregar o projeto atual; usando o projeto ativo.', err);
    }
  }
  return storage.getActiveProject();
}

export async function loadDashboardState(silent = false, { projectId = null } = {}) {
  if (loadInFlight) {
    pendingLoadRequest = {
      silent: pendingLoadRequest ? (pendingLoadRequest.silent && silent) : silent,
      projectId: projectId || pendingLoadRequest?.projectId || null,
    };
    return loadInFlight;
  }

  loadInFlight = (async () => {
    try {
      await runLoadDashboardState(silent, { projectId });
    } finally {
      lastLoadCompletedAt = Date.now();
      loadInFlight = null;
      if (pendingLoadRequest) {
        const nextReq = pendingLoadRequest;
        pendingLoadRequest = null;
        return loadDashboardState(nextReq.silent, { projectId: nextReq.projectId });
      }
    }
  })();

  return loadInFlight;
}

async function runLoadDashboardState(silent = false, { projectId = null } = {}) {
  if (!silent) accessStateStore.set('loading');
  try {
    const res = await loadProjectForDashboard(projectId);
    if (!res || !res.id) {
      accessStateStore.set('project-required');
      phaseCreationRequiredStore.set(false);
      dashboardIntroRequiredStore.set(false);
      categoryCreationRequiredStore.set(false);
      articleTutorialOpenStore.set(false);
      articleTutorialRequiredStore.set(false);
      return;
    }

    let project = res;
    projectStore.set(project);

    const {
      consolidatedPapers,
      highlightedLinks,
      scopedPapers,
      snowballParent,
      snowballTitle,
    } = await fetchDashboardDataParallel(project);

    highlightedLinksStore.set(highlightedLinks);
    currentSnowballParentIdStore.set(snowballParent);
    currentSnowballTitleStore.set(snowballTitle);

    const mergedPapers = getMergedPapers(consolidatedPapers, scopedPapers, highlightedLinks);
    const activePhaseObj = (project.phases || []).find(p => p.label === project.activePhaseLabel && !p.completed)
      || (project.phases || [])[0]
      || null;
    const activePhaseTags = Array.isArray(activePhaseObj?.tags) && activePhaseObj.tags.length > 0
      ? activePhaseObj.tags
      : parseBooleanTags(activePhaseObj?.tagsRaw || activePhaseObj?.tags || []);

    const cleanedPapers = mergedPapers.map(paper => {
      const cleanTags = cleanPaperTags(paper.tags, project.categories);
      const belongsToActive = paper.phaseLabel === activePhaseObj?.label
        || (paper.classifications && paper.classifications[activePhaseObj?.label])
        || ((project.phases?.length || 0) <= 1);
      const nextTags = belongsToActive && activePhaseTags.length > 0
        ? [...new Set([...cleanTags, ...activePhaseTags])]
        : cleanTags;
      return { ...paper, tags: nextTags };
    });
    papersStore.set(cleanedPapers);

    const hasPhases = Array.isArray(project.phases) && project.phases.length > 0;
    let hasCategories = Array.isArray(project.categories) && project.categories.length > 0;
    if (!hasCategories) {
      try {
        const projectInstance = project instanceof Project ? project : Project.fromJSON(project);
        if (projectInstance.categories?.length) {
          await storage.saveProject(projectInstance);
          project = projectInstance.toJSON ? projectInstance.toJSON() : projectInstance;
          projectStore.set(project);
          hasCategories = true;
        }
      } catch (err) {
        console.warn('Erro ao inicializar categorias padrão no dashboard:', err);
      }
    }

    // Assegura que todas as fases tenham as categorias padrão ativadas por padrão
    const defaultCategoryLabels = (project.categories || [])
      .filter(c => isDefaultCategory(c.label))
      .map(c => c.label);

    if (defaultCategoryLabels.length > 0 && Array.isArray(project.phases) && project.phases.length > 0) {
      let phaseCategoriesUpdated = false;
      for (const ph of project.phases) {
        if (!Array.isArray(ph.categories) || ph.categories.length === 0) {
          ph.categories = defaultCategoryLabels.length ? [...defaultCategoryLabels] : (project.categories || []).map(c => c.label);
          phaseCategoriesUpdated = true;
        }
      }
      if (phaseCategoriesUpdated) {
        try {
          const projectInstance = project instanceof Project ? project : Project.fromJSON(project);
          projectInstance.phases = project.phases;
          await storage.saveProject(projectInstance);
        } catch (err) {
          console.warn('Erro ao sincronizar categorias padrão nas fases:', err);
        }
      }
    }

    const hasCustomCat = (project.categories || []).some(c => !isDefaultCategory(c.label));
    let savedTutorialStage = getTutorialStage(project.id);
    if (hasPhases && hasCustomCat && !savedTutorialStage) {
      setTutorialStage('complete', project.id);
      savedTutorialStage = 'complete';
    }

    const isComplete = savedTutorialStage === 'complete';
    let currentStage = isComplete ? 'complete' : (savedTutorialStage || 'overview');
    if (!isComplete && !['overview', 'categories', 'phases'].includes(currentStage)) {
      currentStage = 'overview';
    }

    let phaseReq = false;
    let introReq = false;
    let catReq = false;

    if (!isComplete) {
      if (currentStage === 'overview') {
        introReq = true;
      } else if (currentStage === 'categories') {
        catReq = false;
      } else if (currentStage === 'phases') {
        phaseReq = !hasPhases;
      } else if (currentStage === 'scholar') {
        phaseReq = false;
      }
    }

    tutorialStageStore.set(currentStage);
    isTutorialOpenStore.set(!isComplete);
    phaseCreationRequiredStore.set(phaseReq);
    dashboardIntroRequiredStore.set(introReq);
    categoryCreationRequiredStore.set(catReq);
    articleTutorialOpenStore.set(false);
    articleTutorialRequiredStore.set(false);
    accessStateStore.set('ready');

    // Determina a visualização ativa respeitando a ordem do tutorial se ativo
    let targetView;
    if (!isComplete) {
      if (currentStage === 'overview') {
        targetView = 'overview';
      } else if (currentStage === 'categories') {
        targetView = 'categories';
      } else if (currentStage === 'phases') {
        targetView = 'phases';
      } else if (currentStage === 'scholar') {
        targetView = 'overview';
      }
    } else {
      const currentView = get(activeViewStore);
      const savedView = getSavedDashboardView();
      targetView = currentView && DASHBOARD_VIEWS.includes(currentView)
        ? currentView
        : (savedView || 'overview');
    }

    persistDashboardView(targetView);
    activeViewStore.set(targetView);
  } catch (err) {
    console.error('Falha ao carregar estado do dashboard:', err);
    if (err?.message === "No active project") {
      accessStateStore.set('project-required');
    } else if (err?.message === "WebSocket not connected") {
      accessStateStore.set('offline');
    } else {
      accessStateStore.set('offline');
    }
  }
}

export function scheduleDashboardRefresh(reason = "storage_change", delayMs = 220) {
  if (refreshDebounceTimer) clearTimeout(refreshDebounceTimer);
  refreshDebounceTimer = setTimeout(() => {
    refreshDebounceTimer = null;
    loadDashboardState(true);
  }, delayMs);
}

let runtimeMessageListener = null;

export function bindStorageSync() {
  if (liveSyncBound) return;
  liveSyncBound = true;

  if (typeof chrome !== "undefined" && chrome.storage?.local && chrome.storage?.onChanged) {
    storageChangeListener = (changes, areaName) => {
      if (areaName !== "local") return;

      const revision = changes[ICIPO_DATA_REVISION_KEY]?.newValue;
      if (revision) {
        const revisionId = String(revision.id || revision.at || "");
        if (revisionId && storage.wasRevisionPublishedHere?.(revisionId)) {
          lastDataRevisionId = revisionId;
        } else if (!revisionId || revisionId !== lastDataRevisionId) {
          lastDataRevisionId = revisionId;
          scheduleDashboardRefresh(revision.reason || "data_revision", 80);
        }
      } else if (
        changes.highlightedLinks ||
        changes.svat_papers ||
        changes.svat_project ||
        changes.papers ||
        changes.projects
      ) {
        scheduleDashboardRefresh("storage_data_change", 80);
      }

      if (changes.server_status?.newValue === "Conectado") {
        serverStatusStore.set('Conectado');
        scheduleDashboardRefresh("server_reconnected", 100);
      } else if (changes.server_status?.newValue) {
        serverStatusStore.set(changes.server_status.newValue);
      }

      if (changes.svat_current_snowball_parent) {
        currentSnowballParentIdStore.set(changes.svat_current_snowball_parent.newValue || null);
      }
      if (changes.svat_current_snowball_title) {
        currentSnowballTitleStore.set(changes.svat_current_snowball_title.newValue || null);
      }
    };
    chrome.storage.onChanged.addListener(storageChangeListener);
  }

  // Listener para mensagens de broadcast disparadas quando um artigo é marcado no Google Scholar
  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    runtimeMessageListener = (message) => {
      if (
        message?.action === 'refreshHighlights' ||
        message?.type === 'ARTICLE_MARKED' ||
        message?.type === 'DATA_UPDATED' ||
        message?.action === 'paper_marked'
      ) {
        scheduleDashboardRefresh("runtime_broadcast", 80);
      }
    };
    chrome.runtime.onMessage.addListener(runtimeMessageListener);
  }

  focusRefreshListener = () => {
    if (Date.now() - lastLoadCompletedAt > 1500) {
      scheduleDashboardRefresh("window_focus", 120);
    }
  };
  pageShowRefreshListener = () => {
    if (Date.now() - lastLoadCompletedAt > 1500) {
      scheduleDashboardRefresh("page_show", 120);
    }
  };
  window.addEventListener("focus", focusRefreshListener);
  window.addEventListener("pageshow", pageShowRefreshListener);
}

export function unbindStorageSync() {
  if (storageChangeListener && typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.removeListener(storageChangeListener);
    storageChangeListener = null;
  }
  if (runtimeMessageListener && typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.removeListener(runtimeMessageListener);
    runtimeMessageListener = null;
  }
  if (focusRefreshListener) {
    window.removeEventListener("focus", focusRefreshListener);
    focusRefreshListener = null;
  }
  if (pageShowRefreshListener) {
    window.removeEventListener("pageshow", pageShowRefreshListener);
    pageShowRefreshListener = null;
  }
  if (refreshDebounceTimer) {
    clearTimeout(refreshDebounceTimer);
    refreshDebounceTimer = null;
  }
  liveSyncBound = false;
}

export function setActiveView(view) {
  const isTutorialOpen = get(isTutorialOpenStore);
  const stage = get(tutorialStageStore);

  let allowedView = view;
  if (isTutorialOpen && stage !== 'complete') {
    if (stage === 'overview') allowedView = 'overview';
    else if (stage === 'categories') allowedView = 'categories';
    else if (stage === 'phases') allowedView = 'phases';
  }

  persistDashboardView(allowedView);
  activeViewStore.set(allowedView);
}

export function setOverviewMetricScope(scope) {
  overviewMetricScopeStore.set(scope);
}

// Abre a aba Artigos com os filtros vindos da Visão Geral (métrica, categoria e
// escopo de fase). Como na main, o toggle "Artigos da fase atual" fica desmarcado
// e o seletor de fase recebe o escopo da Visão Geral ('all' ou o rótulo da fase).
export function openPapersWithFilter({ metric = 'all', category = 'all', phase = 'all' } = {}) {
  const activePhase = get(activePhaseLabelStore);

  let targetPhase = phase || 'all';
  if (targetPhase === 'active') targetPhase = activePhase || 'all';

  paperMetricFilterStore.set(metric || 'all');
  paperCategoryFilterStore.set(category || 'all');
  paperPhaseFilterStore.set(targetPhase);
  paperCurrentPhaseToggleStore.set(false);
  paperSearchQueryStore.set('');
  selectedPaperIdsStore.set(new Set());

  setActiveView('papers');
}

export function resetPaperFilters() {
  paperPhaseFilterStore.set('all');
  paperMetricFilterStore.set('all');
  paperCategoryFilterStore.set('all');
  paperCurrentPhaseToggleStore.set(false);
  paperSearchQueryStore.set('');
}

export function setPaperFilterCurrentPhase(checked) {
  paperCurrentPhaseToggleStore.set(checked);
  paperPhaseFilterStore.set(checked ? 'active' : 'all');
}

// "Limpar filtro" da barra de filtro ativo: limpa só situação e categoria (como na main).
export function clearPaperMetricCategoryFilters() {
  paperMetricFilterStore.set('all');
  paperCategoryFilterStore.set('all');
}

// Seletor de fase da aba Artigos (só vale com o toggle "Artigos da fase atual" desmarcado).
export function setPaperPhaseFilter(phaseLabel) {
  if (get(paperCurrentPhaseToggleStore)) return;
  paperPhaseFilterStore.set(phaseLabel || 'all');
}

export function togglePaperSelection(paperId, checked) {
  selectedPaperIdsStore.update((ids) => {
    const next = new Set(ids);
    if (checked) next.add(String(paperId));
    else next.delete(String(paperId));
    return next;
  });
}

export function selectAllPapers(checked, selectableIds = []) {
  selectedPaperIdsStore.update((ids) => {
    if (!checked) return new Set();
    const next = new Set(ids);
    for (const id of selectableIds) {
      next.add(String(id));
    }
    return next;
  });
}

let bulkStatusTimer = null;
export function setBulkStatus(message = '', tone = '', autoClear = true) {
  if (bulkStatusTimer) {
    clearTimeout(bulkStatusTimer);
    bulkStatusTimer = null;
  }
  paperBulkStatusStore.set({ message, tone });
  if (message && autoClear && tone !== 'loading') {
    bulkStatusTimer = setTimeout(() => {
      paperBulkStatusStore.set({ message: '', tone: '' });
      bulkStatusTimer = null;
    }, tone === 'error' ? 8000 : 6000);
  }
}

function selectionIncludesOtherPhase(papers, phaseLabel) {
  return Boolean(phaseLabel && papers.some(paper => !paperBelongsToPhase(paper, phaseLabel)));
}

export function exportSelectedPapersAction(orderedPapers = null) {
  const selectedIds = get(selectedPaperIdsStore);
  const sourcePapers = Array.isArray(orderedPapers) ? orderedPapers : get(filteredPapersStore);
  const papers = sourcePapers.filter(p => selectedIds.has(String(p.id)));
  if (!papers.length) {
    setBulkStatus("Selecione pelo menos um artigo para exportar.", "error");
    return;
  }

  let url;
  let link;
  try {
    const bibtex = Paper.toBibTeX(papers);
    url = URL.createObjectURL(new Blob([bibtex], { type: "application/x-bibtex;charset=utf-8" }));
    link = document.createElement("a");
    link.href = url;
    link.download = "icipo_artigos.bib";
    document.body.appendChild(link);
    link.click();
    setBulkStatus(`${papers.length} artigo${papers.length === 1 ? "" : "s"} preparado${papers.length === 1 ? "" : "s"} para exportação.`, "success");
  } catch (error) {
    console.warn("paper BibTeX export failed", error);
    setBulkStatus("Não foi possível exportar os artigos em BibTeX.", "error");
  } finally {
    link?.remove();
    if (url) URL.revokeObjectURL(url);
  }
}

export async function updatePaperFieldAction(paperId, field, val) {
  const papers = get(papersStore);
  const target = papers.find(p => String(p.id) === String(paperId));
  if (!target) return;

  const prev = target[field];
  let finalVal = val;
  if (field === "year") {
    const n = Number(val);
    finalVal = Number.isFinite(n) ? n : null;
  } else if (field === "tags") {
    const rawTags = typeof val === 'string'
      ? parseBooleanTags(val)
      : (Array.isArray(val) ? val : []);
    const project = get(projectStore);
    finalVal = cleanPaperTags(rawTags, project?.categories);
  }

  target[field] = finalVal;
  target.updatedAt = new Date().toISOString();

  const history = Array.isArray(target.history) ? [...target.history] : [];
  history.push({
    ts: target.updatedAt,
    action: "update_field",
    details: { field, from: prev, to: finalVal }
  });
  target.history = history;

  await storage.savePaper(target);

  try {
    const scoped = await storage.get(["svat_papers"]);
    const scopedPapers = Array.isArray(scoped?.svat_papers) ? scoped.svat_papers : [];
    const scopedIndex = scopedPapers.findIndex(p => String(p.id) === String(paperId) || normalizeUrl(p?.url || '') === normalizeUrl(target?.url || ''));
    if (scopedIndex >= 0) {
      scopedPapers[scopedIndex] = { ...scopedPapers[scopedIndex], [field]: finalVal, updatedAt: target.updatedAt, history };
      await storage.set({ svat_papers: scopedPapers });
    }
  } catch (e) {
    console.warn("Não foi possível sincronizar svat_papers:", e);
  }

  await loadDashboardState(true);
}

// Modal "Editar artigo" (metadados e DOI), portado do dashboard da main.
export const paperEditModalPaperStore = writable(null);
export const isPaperEditModalOpenStore = writable(false);

export function openPaperEditModal(paper) {
  if (!paper || (!paper.id && paper.id !== 0)) return;
  if (String(paper.id).startsWith('marked:')) {
    showNotice("Esta marcação não tem registro de artigo salvo e fica disponível apenas para consulta.", "warning");
    return;
  }
  paperEditModalPaperStore.set(paper);
  isPaperEditModalOpenStore.set(true);
}

export function closePaperEditModal() {
  isPaperEditModalOpenStore.set(false);
  paperEditModalPaperStore.set(null);
}

// Salva título, autores, ano, DOI, resumo e citações. Mantém o svat_papers da fase
// ativa em sincronia, como updatePaperFieldAction.
export async function savePaperEditAction(paperId, fields = {}) {
  const papers = get(papersStore);
  const target = papers.find(p => String(p.id) === String(paperId));
  if (!target) {
    showNotice("Artigo não encontrado para edição.", "error");
    return false;
  }

  const authorsText = String(fields.authorsRaw ?? '').trim();
  const yearNumber = Number(fields.year);
  const citesNumber = Number(fields.citationsCount);
  const patch = {
    title: String(fields.title ?? '').trim(),
    authors: authorsText.split(',').map(a => a.trim()).filter(Boolean),
    authorsRaw: authorsText,
    year: String(fields.year ?? '').trim() && Number.isFinite(yearNumber) ? yearNumber : null,
    doi: String(fields.doi ?? '').trim(),
    snippet: String(fields.snippet ?? ''),
    citationsCount: String(fields.citationsCount ?? '').trim() && Number.isFinite(citesNumber) ? citesNumber : null,
  };

  const updatedAt = new Date().toISOString();
  const history = Array.isArray(target.history) ? [...target.history] : [];
  history.push({ ts: updatedAt, action: "edit_paper", details: { source: "manual_edit" } });
  const nextPaper = { ...target, ...patch, updatedAt, history };

  try {
    const result = await storage.savePaper(nextPaper);
    if (result?.status === "error") {
      throw new Error(result.message || "Não foi possível salvar o artigo.");
    }

    try {
      const scoped = await storage.get(["svat_papers"]);
      const scopedPapers = Array.isArray(scoped?.svat_papers) ? scoped.svat_papers : [];
      const scopedIndex = scopedPapers.findIndex(p => String(p.id) === String(paperId) || normalizeUrl(p?.url || '') === normalizeUrl(target?.url || ''));
      if (scopedIndex >= 0) {
        scopedPapers[scopedIndex] = { ...scopedPapers[scopedIndex], ...patch, updatedAt, history };
        await storage.set({ svat_papers: scopedPapers });
      }
    } catch (e) {
      console.warn("Não foi possível sincronizar svat_papers:", e);
    }

    closePaperEditModal();
    await loadDashboardState(true);
    showNotice("Artigo atualizado.", "success", 3200);
    return true;
  } catch (err) {
    console.warn("Falha ao salvar edição de artigo", err);
    showNotice(err?.message || "Erro ao salvar a edição.", "error");
    return false;
  }
}

// Fase que recebe a triagem: a fase ativa não concluída ou a primeira não
// concluída (a mesma regra de requestPaperBulkOutcomeAction e da aba Artigos).
export function getTriagePhase(project = get(projectStore)) {
  const phases = Array.isArray(project?.phases) ? project.phases : [];
  return phases.find(p => p.label === project?.activePhaseLabel && !p.completed)
    || phases.find(p => !p.completed)
    || null;
}

// Troca de categoria pelo modal "Editar artigo" (ea770c5 da main), adaptada à
// classificação por fase: vale para a fase de triagem e passa pelos mesmos
// caminhos da triagem (critério obrigatório para exclusão, bloqueio de herdados,
// "Sem categoria" = retirar o artigo da fase, com confirmação).
export async function changePaperCategoryFromEditAction(paper, categoryLabel = "") {
  if (!paper || (!paper.id && paper.id !== 0)) return;
  const project = get(projectStore);
  const targetPhase = getTriagePhase(project);
  if (!targetPhase || isPhaseCompleted(targetPhase)) {
    showNotice("Não há fase aberta para trocar a categoria do artigo.", "warning");
    return;
  }
  const freshPaper = get(papersStore).find(p => String(p.id) === String(paper.id)) || paper;
  if (isPaperLockedInActivePhase(freshPaper, targetPhase.label)) {
    showNotice("Artigos herdados de fases anteriores são validados e não podem ter sua categoria trocada.", "warning");
    return;
  }

  if (!categoryLabel) {
    await unmarkSinglePaperAction(freshPaper, targetPhase.label);
    return;
  }

  const categories = Array.isArray(project?.categories) ? project.categories : [];
  const category = categories.find(item => item.label === categoryLabel);
  const allowedLabels = new Set(Array.isArray(targetPhase.categories) ? targetPhase.categories : []);
  if (!category || !allowedLabels.has(category.label)) {
    showNotice(`A categoria escolhida não está vinculada à fase “${targetPhase.title || targetPhase.label}”.`, "warning");
    return;
  }

  const outcome = normalizeCategoryMetricType(category.metricType, inferMetricTypeFromCategory(category));
  selectedPaperIdsStore.set(new Set([String(freshPaper.id)]));
  if (outcome === "excluded") {
    bulkCategoryModalStore.set({
      outcome,
      categories: [category],
      selectedCount: 1,
      targetPhaseLabel: targetPhase.label,
      source: "paper_edit_modal"
    });
    isBulkCategoryModalOpenStore.set(true);
    return;
  }
  await applyPaperBulkCategoryAction(category, outcome, targetPhase.label, null, { source: "paper_edit_modal" });
}

// Busca metadados pelo DOI (OpenAlex, Semantic Scholar, CrossRef) via background.js.
// Devolve { ok, enriched?, message }; quem chama decide o que preencher no formulário.
export async function enrichPaperMetadataFromDoiAction({ doi, title, year } = {}) {
  const cleanDoi = String(doi || '').trim();
  if (!cleanDoi) {
    return { ok: false, message: "Informe um DOI válido primeiro." };
  }
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
    return { ok: false, message: "A busca por DOI só funciona dentro da extensão." };
  }
  try {
    const yearNumber = parseInt(year, 10);
    const response = await chrome.runtime.sendMessage({
      type: "ENRICH_PAPER_METADATA_WITH_DOI",
      doi: cleanDoi,
      title: String(title || '').trim() || undefined,
      year: Number.isFinite(yearNumber) ? yearNumber : undefined,
    });
    if (response?.ok && response.enriched) {
      const source = response.enriched.source ? ` (${response.enriched.source})` : '';
      return { ok: true, enriched: response.enriched, message: `Metadados atualizados${source}. Revise e salve.` };
    }
    if (response?.error === "Limite de requisições atingido. Tente novamente em alguns minutos.") {
      return { ok: false, message: "Limite de requisições das APIs atingido. Tente de novo em alguns minutos." };
    }
    return { ok: false, message: "Não foi possível buscar dados para este DOI. Confira se o DOI está correto." };
  } catch (err) {
    console.error("Erro ao enriquecer metadados:", err);
    return { ok: false, message: "Erro ao atualizar metadados: " + (err?.message || String(err)) };
  }
}

// Snowballing: modais "Iniciar Snowballing?" e "Concluir Snowballing?" (commits
// b912329 e 66b7bb2 da main). Um único fluxo, usado na aba Artigos e no painel de fase.
// snowballModalStore: { mode: 'start' | 'stop', paperId, paperTitle, phaseLabel, resolve }
export const snowballModalStore = writable(null);

function openSnowballModal(mode, data = {}) {
  return new Promise((resolve) => {
    snowballModalStore.set({
      ...data,
      mode,
      resolve: (value) => {
        snowballModalStore.set(null);
        resolve(value);
      }
    });
  });
}

// Fecha o modal aberto com a resposta dada ('proceed' | 'paused' | 'completed' | null).
export function resolveSnowballModal(value = null) {
  const current = get(snowballModalStore);
  if (current && typeof current.resolve === "function") {
    current.resolve(value);
  } else {
    snowballModalStore.set(null);
  }
}

function getSnowballPhaseLabel(paper = null) {
  return get(activePhaseLabelStore)
    || paper?.phaseLabel
    || paper?.iterationId
    || null;
}

async function startSnowballParent(paperId, paperTitle) {
  currentSnowballParentIdStore.set(String(paperId));
  currentSnowballTitleStore.set(paperTitle);
  await storage.set({ svat_current_snowball_parent: String(paperId), svat_current_snowball_title: paperTitle });
}

// Botão 🔗 (aba Artigos e painel de fase). Ligar: pede confirmação quando o artigo
// foi incluído na própria fase ativa. Desligar: abre "Concluir Snowballing?".
export async function toggleSnowballParentAction(paperId, paperTitle) {
  const currentId = get(currentSnowballParentIdStore);
  if (currentId && currentId === String(paperId)) {
    await stopSnowballAction();
    return;
  }

  const paper = get(papersStore).find(p => String(p.id) === String(paperId)) || null;
  const phaseLabel = getSnowballPhaseLabel(paper);
  if (paper && wasPaperIncludedInPhase(paper, phaseLabel)) {
    const answer = await openSnowballModal('start', { paperId: String(paperId), paperTitle, phaseLabel });
    if (answer !== 'proceed') return;
  }

  await startSnowballParent(paperId, paperTitle);
}

// Encerra o Snowballing ativo perguntando se foi só pausa ou conclusão. Grava
// `reviewed` ("paused" | "completed") na classificação da fase ativa, no arquivo
// do artigo (save_paper) e no svat_papers, e registra no histórico. Fechar o modal
// sem escolher mantém o Snowballing ativo.
export async function stopSnowballAction() {
  const parentId = get(currentSnowballParentIdStore);
  if (!parentId) return;
  const parentTitle = get(currentSnowballTitleStore);

  const projectPaper = get(papersStore).find(p => String(p.id) === String(parentId)) || null;
  const phaseLabel = getSnowballPhaseLabel(projectPaper);
  const answer = await openSnowballModal('stop', {
    paperId: String(parentId),
    paperTitle: parentTitle || projectPaper?.title || "",
    phaseLabel
  });
  if (answer !== 'paused' && answer !== 'completed') return;

  try {
    await savePaperReviewedForPhase(parentId, projectPaper, phaseLabel, answer);
  } catch (err) {
    console.warn("Falha ao gravar a revisão do Snowballing", err);
    showNotice(err?.message || "Não foi possível gravar o status do Snowballing.", "error");
  }

  await clearSnowballParent();
  await loadDashboardState(true);
  showNotice(
    answer === 'completed'
      ? "Snowballing finalizado: artigo marcado como revisado nesta fase."
      : "Snowballing pausado.",
    "success",
    3200
  );
}

async function savePaperReviewedForPhase(paperId, projectPaper, phaseLabel, next) {
  let scopedPapers = [];
  let scopedIndex = -1;
  try {
    const scoped = await storage.get(["svat_papers"]);
    scopedPapers = Array.isArray(scoped?.svat_papers) ? scoped.svat_papers : [];
    scopedIndex = scopedPapers.findIndex(p => String(p.id) === String(paperId));
    if (scopedIndex < 0 && projectPaper?.url) {
      const url = normalizeUrl(projectPaper.url);
      scopedIndex = scopedPapers.findIndex(p => normalizeUrl(p?.url || '') === url);
    }
  } catch {}

  const scopedPaper = scopedIndex >= 0 ? scopedPapers[scopedIndex] : null;
  const basePaper = projectPaper || scopedPaper;
  if (!basePaper) return;

  const prev = getPaperReviewedForPhase(basePaper, phaseLabel);
  const updatedAt = new Date().toISOString();
  const history = Array.isArray(basePaper.history) ? [...basePaper.history] : [];
  history.push({
    ts: updatedAt,
    action: "update_field",
    details: { field: "reviewed", from: prev, to: next, phaseLabel }
  });

  if (projectPaper && !String(projectPaper.id).startsWith('marked:')) {
    const nextPaper = { ...setPaperReviewedForPhase(projectPaper, phaseLabel, next), updatedAt, history };
    const result = await storage.savePaper(nextPaper);
    if (result?.status === "error") {
      throw new Error(result.message || "Não foi possível salvar o artigo.");
    }
  }

  if (scopedPaper) {
    scopedPapers[scopedIndex] = { ...setPaperReviewedForPhase(scopedPaper, phaseLabel, next), updatedAt, history };
    try {
      await storage.set({ svat_papers: scopedPapers });
    } catch (e) {
      console.warn("Não foi possível sincronizar svat_papers:", e);
    }
  }
}

export function openHistoryModal(paper) {
  historyModalPaperStore.set(paper);
  isHistoryModalOpenStore.set(true);
}

export function closeHistoryModal() {
  isHistoryModalOpenStore.set(false);
  historyModalPaperStore.set(null);
}

export function openArticleTutorial({ mandatory = false } = {}) {
  articleTutorialRequiredStore.set(Boolean(mandatory));
  articleTutorialOpenStore.set(true);
}

export async function closeArticleTutorial({ markComplete = false } = {}) {
  articleTutorialOpenStore.set(false);
  articleTutorialRequiredStore.set(false);
  const project = get(projectStore);
  if (markComplete && project?.id) {
    setTutorialStage('complete', project.id);
    await loadDashboardState();
  }
}

export function completeCategoryTutorialStep() {
  const project = get(projectStore);
  if (project?.id) {
    setTutorialStage('articles-open', project.id);
  }
  categoryCreationRequiredStore.set(false);
  isCategoryPanelOpenStore.set(false);
  editingCategoryStore.set(null);
  setActiveView('phases');
  openArticleTutorial({ mandatory: true });
}

export function closePaperBulkCategoryModal() {
  isBulkCategoryModalOpenStore.set(false);
  bulkCategoryModalStore.set(null);
}

export function requestPaperBulkOutcomeAction(outcome, targetPhaseLabel = null) {
  const normalizedOutcome = normalizeCategoryMetricType(outcome, "pending");
  const selectedIds = get(selectedPaperIdsStore);
  if (!selectedIds.size) {
    showNotice("Selecione pelo menos 1 artigo.", "warning");
    return;
  }

  const project = get(projectStore);
  const phases = Array.isArray(project.phases) ? project.phases : [];
  const targetPhase = targetPhaseLabel
    ? (phases.find(p => p.label === targetPhaseLabel) || null)
    : (phases.find(p => p.label === project.activePhaseLabel && !p.completed) || phases.find(p => !p.completed) || null);

  if (!targetPhase) {
    showNotice("Crie uma fase antes de classificar artigos.", "warning");
    return;
  }
  if (isPhaseCompleted(targetPhase)) {
    showNotice("A fase está concluída. Reabra a fase em 'Editar' antes de alterar a triagem.", "warning");
    return;
  }

  const selectedPapers = get(papersStore).filter(p => selectedIds.has(String(p.id)));
  if (selectionIncludesOtherPhase(selectedPapers, targetPhase.label)) {
    showNotice("Selecione apenas artigos da fase ativa para classificá-los.", "warning");
    return;
  }

  const allowedLabels = new Set(Array.isArray(targetPhase.categories) ? targetPhase.categories : []);
  const matchingCategories = (Array.isArray(project.categories) ? project.categories : [])
    .filter(cat => allowedLabels.has(cat.label))
    .filter(cat => normalizeCategoryMetricType(cat.metricType, inferMetricTypeFromCategory(cat)) === normalizedOutcome);

  const copy = PAPER_BULK_ACTION_COPY[normalizedOutcome] || PAPER_BULK_ACTION_COPY.pending;
  if (!matchingCategories.length) {
    showNotice(`A fase “${targetPhase.title || targetPhase.label}” não possui uma categoria vinculada a “${copy.result}”. Edite a fase e adicione pelo menos uma categoria com esse impacto antes de classificar.`, "warning");
    return;
  }

  // Exclusões sempre passam pelo modal: o critério de exclusão é obrigatório
  // (commit 2a52593 da main), mesmo quando há uma única categoria.
  if (matchingCategories.length === 1 && normalizedOutcome !== "excluded") {
    applyPaperBulkCategoryAction(matchingCategories[0], normalizedOutcome, targetPhase.label);
    return;
  }

  bulkCategoryModalStore.set({
    outcome: normalizedOutcome,
    categories: matchingCategories,
    selectedCount: selectedIds.size,
    targetPhaseLabel: targetPhase.label
  });
  isBulkCategoryModalOpenStore.set(true);
}

// Resolve o critério de exclusão escolhido num formulário: um critério existente
// da categoria ou um novo (gravado na categoria do projeto). Usado pelo modal de
// exclusão da triagem e pela transferência entre categorias.
// Devolve { ok: true, criterion } ou { ok: false, field, message }.
async function resolveExclusionCriterion(category, { criterionId = null, newCriterionTitle = "" } = {}) {
  const rawProject = get(projectStore);
  let criterion = null;
  if (criterionId === "__new__" || (!criterionId && newCriterionTitle)) {
    const title = String(newCriterionTitle || "").trim();
    if (!title) {
      return { ok: false, field: "newCriterion", message: "Informe o nome do novo critério." };
    }
    const projectCategory = (Array.isArray(rawProject?.categories) ? rawProject.categories : [])
      .find(item => item.label === category.label) || category;
    const currentCriteria = Array.isArray(projectCategory.criteria) ? projectCategory.criteria : [];
    if (hasCriterionWithTitle(currentCriteria, title)) {
      return { ok: false, field: "newCriterion", message: "Esse critério já existe nesta categoria." };
    }
    criterion = createExclusionCriterion(projectCategory, title);
    const nextCriteria = [...currentCriteria, criterion];
    try {
      const projectInstance = rawProject instanceof Project ? rawProject : Project.fromJSON(rawProject);
      projectInstance.updateCategory(projectCategory.label, { ...projectCategory, criteria: nextCriteria });
      const result = await storage.saveProject(projectInstance);
      if (result?.status === "error") throw new Error(result.message || "Não foi possível salvar o critério.");
      projectStore.set(projectInstance);
    } catch (error) {
      console.warn("save exclusion criterion failed", error);
      return { ok: false, field: "newCriterion", message: error?.message || "Não foi possível salvar o novo critério." };
    }
  } else {
    criterion = getExclusionCriterion(category, criterionId);
  }

  if (!criterion) {
    return { ok: false, field: "criterion", message: "Selecione um critério de exclusão." };
  }
  return { ok: true, criterion };
}

// Confirma a exclusão escolhida no modal: usa um critério existente da
// categoria ou cria um novo (gravado na categoria do projeto) antes de excluir.
export async function confirmPaperExclusionAction({
  categoryLabel,
  criterionId = null,
  newCriterionTitle = "",
  targetPhaseLabel = null,
} = {}) {
  const rawProject = get(projectStore);
  const modalData = get(bulkCategoryModalStore);
  const allowedCategories = Array.isArray(modalData?.categories) ? modalData.categories : [];
  const category = allowedCategories.find(item => item.label === categoryLabel)
    || (Array.isArray(rawProject?.categories) ? rawProject.categories : []).find(item => item.label === categoryLabel);
  if (!category) {
    return { ok: false, field: "category", message: "Selecione a categoria de exclusão." };
  }

  const resolved = await resolveExclusionCriterion(category, { criterionId, newCriterionTitle });
  if (!resolved.ok) return resolved;

  await applyPaperBulkCategoryAction(category, "excluded", targetPhaseLabel, resolved.criterion, {
    source: modalData?.source || undefined
  });
  return { ok: true };
}

export async function applyPaperBulkCategoryAction(category, requestedOutcome, targetPhaseLabel = null, criterion = null, { source } = {}) {
  const project = get(projectStore);
  const phases = Array.isArray(project.phases) ? project.phases : [];
  const targetPhase = targetPhaseLabel
    ? (phases.find(p => p.label === targetPhaseLabel) || null)
    : (phases.find(p => p.label === project.activePhaseLabel && !p.completed) || phases.find(p => !p.completed) || null);

  if (!targetPhase || isPhaseCompleted(targetPhase)) {
    showNotice("A fase não está disponível para classificação.", "warning");
    return;
  }

  if (normalizeCategoryMetricType(requestedOutcome, "pending") === "excluded" && !criterion) {
    showNotice("Selecione o critério de exclusão antes de excluir os artigos.", "warning");
    return;
  }

  const selectedIds = get(selectedPaperIdsStore);
  const papers = get(papersStore);
  let selectedPapers = papers.filter(p => selectedIds.has(String(p.id)));

  if (!selectedPapers.length) {
    showNotice("Selecione pelo menos 1 artigo.", "warning");
    return;
  }

  if (selectionIncludesOtherPhase(selectedPapers, targetLabel)) {
    showNotice("Selecione apenas artigos da fase ativa para removê-los.", "warning");
    return;
  }

  if (!selectedPapers.length) {
    showNotice("Selecione pelo menos 1 artigo.", "warning");
    return;
  }

  if (selectionIncludesOtherPhase(selectedPapers, targetPhase.label)) {
    showNotice("Selecione apenas artigos da fase ativa para classificá-los.", "warning");
    closePaperBulkCategoryModal();
    return;
  }

  const lockedPapers = selectedPapers.filter(p => isPaperLockedInActivePhase(p, targetPhase.label));
  if (lockedPapers.length > 0) {
    if (lockedPapers.length === selectedPapers.length) {
      showNotice("Artigos herdados de fases anteriores são validados e não podem ter sua categoria trocada.", "warning");
      closePaperBulkCategoryModal();
      return;
    }
    selectedPapers = selectedPapers.filter(p => !isPaperLockedInActivePhase(p, targetPhase.label));
  }

  setBulkStatus("Atualizando a classificação e as métricas da fase…", "loading", false);

  try {
    const data = await storage.get(["highlightedLinks", "svat_papers", "svat_project"]);
    const highlightedLinks = data?.highlightedLinks && typeof data.highlightedLinks === "object"
      ? { ...data.highlightedLinks }
      : {};
    const scopedPapers = Array.isArray(data?.svat_papers) ? [...data.svat_papers] : [];
    const classifiedAt = new Date().toISOString();
    const changedPapers = [];
    const processedIds = new Set();

    const highlightedByCanonical = new Map();
    for (const storedUrl of Object.keys(highlightedLinks)) {
      const canonical = normalizeUrl(storedUrl);
      if (!canonical) continue;
      if (!highlightedByCanonical.has(canonical)) highlightedByCanonical.set(canonical, []);
      highlightedByCanonical.get(canonical).push(storedUrl);
    }

    for (const renderedPaper of selectedPapers) {
      const scopedIndex = findPaperIndexForBulk(scopedPapers, renderedPaper);
      const scopedPaper = scopedIndex >= 0 ? scopedPapers[scopedIndex] : null;
      const previousPaper = mergePaperSourcesForBulk(scopedPaper, renderedPaper);

      const phaseTags = Array.isArray(targetPhase?.tags) ? targetPhase.tags : [];
      const nextPaper = createBulkClassifiedPaper(
        previousPaper,
        category,
        targetPhase.label,
        classifiedAt,
        project.categories,
        phaseTags,
        criterion,
        source
      );
      const paperKey = String(nextPaper.id);
      if (processedIds.has(paperKey)) continue;
      processedIds.add(paperKey);
      changedPapers.push(nextPaper);

      if (scopedIndex >= 0) scopedPapers[scopedIndex] = nextPaper;
      else scopedPapers.push(nextPaper);

      const canonicalUrl = normalizeUrl(nextPaper.url || "");
      if (canonicalUrl && targetPhase.label === project.activePhaseLabel) {
        const existingKeys = highlightedByCanonical.get(canonicalUrl);
        if (existingKeys) {
          for (const storedUrl of existingKeys) delete highlightedLinks[storedUrl];
        }
        highlightedLinks[nextPaper.url] = {
          color: normalizeHexColor(category.color, category.color || ""),
          categoryName: category.title || category.name || category.label || ""
        };
        highlightedByCanonical.set(canonicalUrl, [nextPaper.url]);
      }
    }

    if (!changedPapers.length) {
      throw new Error("Nenhum dos artigos selecionados pôde ser reclassificado.");
    }

    const saveResult = await storage.savePapers(changedPapers);
    if (saveResult?.status === "error") {
      throw new Error(saveResult.message || "Não foi possível salvar os artigos selecionados.");
    }

    if (targetPhase.label === project.activePhaseLabel) {
      const scopedProject = data?.svat_project && typeof data.svat_project === "object"
        ? { ...data.svat_project }
        : {
            id: project.id,
            title: project.name || project.title || "Projeto",
            createdAt: project.createdAt || classifiedAt,
          };
      scopedProject.activePhaseLabel = targetPhase.label;
      scopedProject.currentIterationId = targetPhase.label;

      await storage.set({
        highlightedLinks,
        svat_papers: scopedPapers,
        svat_project: scopedProject,
      });

      await updateScholarContextMenu();
    }

    await loadDashboardState(true);

    selectedPaperIdsStore.set(new Set());
    const normalizedOutcome = normalizeCategoryMetricType(requestedOutcome, "pending");
    const copy = PAPER_BULK_ACTION_COPY[normalizedOutcome] || PAPER_BULK_ACTION_COPY.pending;
    const quantity = changedPapers.length;
    const resultText = quantity === 1 ? copy.singular : copy.plural;
    const criterionText = normalizedOutcome === "excluded" && criterion?.title
      ? ` (critério: “${criterion.title}”)`
      : "";
    setBulkStatus(
      `${quantity} artigo${quantity === 1 ? "" : "s"} ${resultText} com a categoria “${category.title || category.label}”${criterionText}.`,
      "success"
    );
  } catch (error) {
    console.warn("paper bulk classification failed", error);
    const message = error?.message || "Não foi possível classificar os artigos selecionados.";
    setBulkStatus(message, "error");
    showNotice(message, "error");
  } finally {
    closePaperBulkCategoryModal();
  }
}

export async function bulkDeleteMarkedSelectedAction(targetPhaseLabel = null) {
  const selectedIds = get(selectedPaperIdsStore);
  if (!selectedIds.size) {
    showNotice("Selecione pelo menos 1 artigo.", "warning");
    return;
  }

  const project = get(projectStore);
  const targetLabel = targetPhaseLabel || project?.activePhaseLabel;
  if (!targetLabel) {
    showNotice("Nenhuma fase disponível.", "warning");
    return;
  }
  const phases = Array.isArray(project.phases) ? project.phases : [];
  const targetPhase = phases.find(p => p.label === targetLabel) || { label: targetLabel, title: targetLabel };

  const papers = get(papersStore);
  let selectedPapers = papers.filter(p => selectedIds.has(String(p.id)));

  if (!selectedPapers.length) {
    showNotice("Selecione pelo menos 1 artigo.", "warning");
    return;
  }

  if (selectionIncludesOtherPhase(selectedPapers, targetLabel)) {
    showNotice("Selecione apenas artigos da fase ativa para removê-los.", "warning");
    return;
  }

  const lockedPapers = selectedPapers.filter(p => isPaperLockedInActivePhase(p, targetLabel));
  if (lockedPapers.length > 0) {
    if (lockedPapers.length === selectedPapers.length) {
      showNotice("Artigos herdados de fases anteriores são validados e não podem ser removidos.", "warning");
      return;
    }
    selectedPapers = selectedPapers.filter(p => !isPaperLockedInActivePhase(p, targetLabel));
  }

  const count = selectedPapers.length;
  const phaseTitle = targetPhase.title || targetPhase.label;
  const confirmMsg = count === 1
    ? `Retirar 1 artigo da fase “${phaseTitle}”?`
    : `Retirar ${count} artigos selecionados da fase “${phaseTitle}”?`;

  const confirmed = await showConfirmDialog({
    title: "Retirar Artigo da Fase",
    message: confirmMsg,
    details: "Essa ação remove a marcação desta fase no iCipó. Os dados de triagem deste artigo nesta etapa serão desvinculados.",
    phaseBadge: phaseTitle,
    confirmLabel: count === 1 ? "Retirar Artigo" : `Retirar ${count} Artigos`,
    cancelLabel: "Cancelar",
    tone: "danger",
    icon: "unmark"
  });
  if (!confirmed) return;

  const selectedUrls = new Set(
    selectedPapers.map(p => p.url).filter(Boolean).map(normalizeUrl)
  );

  setBulkStatus(`Retirando marcações da fase “${targetPhase.title || targetPhase.label}”…`, "loading", false);

  try {
    if (targetLabel === project.activePhaseLabel) {
      const data = await storage.get(["highlightedLinks", "svat_papers"]);
      const highlightedLinks = data?.highlightedLinks && typeof data.highlightedLinks === "object"
        ? { ...data.highlightedLinks }
        : {};
      for (const storedUrl of Object.keys(highlightedLinks)) {
        if (selectedUrls.has(normalizeUrl(storedUrl))) delete highlightedLinks[storedUrl];
      }

      const scopedPapers = Array.isArray(data?.svat_papers) ? data.svat_papers : [];
      const remainingScopedPapers = scopedPapers.filter(p => !selectedUrls.has(normalizeUrl(p?.url)));

      await storage.set({ highlightedLinks, svat_papers: remainingScopedPapers });
    }

    const updatedPapers = [];
    for (const paper of selectedPapers) {
      const nextPaper = removePaperClassificationFromActivePhase(
        paper,
        targetLabel,
        project.categories,
        project.phases
      );
      if (nextPaper) {
        updatedPapers.push(nextPaper);
      }
    }
    if (updatedPapers.length) {
      await storage.savePapers(updatedPapers);
    }

    await loadDashboardState(true);
    selectedPaperIdsStore.set(new Set());
    setBulkStatus(
      `${selectedPapers.length} artigo${selectedPapers.length === 1 ? " foi retirado" : "s foram retirados"} da fase “${targetPhase.title || targetPhase.label}”.`,
      "success"
    );
  } catch (error) {
    console.warn("bulkDeleteMarkedSelectedAction failed", error);
    const message = error?.message || "Não foi possível remover os artigos da fase.";
    setBulkStatus(message, "error");
    showNotice(message, "error");
  }
}

export function classifySinglePaperAction(paper, outcome, targetPhaseLabel = null) {
  if (!paper || (!paper.id && paper.id !== 0)) return;
  const project = get(projectStore);
  const targetLabel = targetPhaseLabel || project?.activePhaseLabel;
  if (isPaperLockedInActivePhase(paper, targetLabel)) {
    showNotice("Artigos herdados de fases anteriores são validados e não podem ter sua categoria trocada.", "warning");
    return;
  }
  selectedPaperIdsStore.set(new Set([String(paper.id)]));
  requestPaperBulkOutcomeAction(outcome, targetPhaseLabel);
}

export async function unmarkSinglePaperAction(paper, targetPhaseLabel = null) {
  if (!paper || (!paper.id && paper.id !== 0)) return;
  const project = get(projectStore);
  const targetLabel = targetPhaseLabel || project?.activePhaseLabel;
  if (isPaperLockedInActivePhase(paper, targetLabel)) {
    showNotice("Artigos herdados de fases anteriores são validados e não podem ser removidos.", "warning");
    return;
  }
  selectedPaperIdsStore.set(new Set([String(paper.id)]));
  await bulkDeleteMarkedSelectedAction(targetPhaseLabel);
}

export function advanceTutorialToCategories() {
  const project = get(projectStore);
  if (project?.id) {
    setTutorialStage('categories', project.id);
    markDashboardIntroSeen(project.id);
  }
  dashboardIntroRequiredStore.set(false);
  categoryCreationRequiredStore.set(false);
  tutorialStageStore.set('categories');
  isTutorialOpenStore.set(true);
  setActiveView('categories');
}

export function advanceTutorialToPhases() {
  const project = get(projectStore);
  const phases = project?.phases || [];
  if (project?.id) {
    setTutorialStage('phases', project.id);
  }
  categoryCreationRequiredStore.set(false);
  tutorialStageStore.set('phases');
  phaseCreationRequiredStore.set(phases.length === 0);
  isTutorialOpenStore.set(true);
  setActiveView('phases');
}

export function advanceTutorialToScholar() {
  const project = get(projectStore);
  if (project?.id) {
    setTutorialStage('scholar', project.id);
  }
  categoryCreationRequiredStore.set(false);
  phaseCreationRequiredStore.set(false);
  tutorialStageStore.set('scholar');
  isTutorialOpenStore.set(true);
}

export function completeTutorialAction() {
  const project = get(projectStore);
  if (project?.id) {
    setTutorialStage('complete', project.id);
  }
  dashboardIntroRequiredStore.set(false);
  categoryCreationRequiredStore.set(false);
  phaseCreationRequiredStore.set(false);
  tutorialStageStore.set('complete');
  isTutorialOpenStore.set(false);
}

export function openGuidedTutorial(step = null) {
  const stage = get(tutorialStageStore);
  const isComplete = stage === 'complete';
  const targetStep = step || (isComplete ? 'overview' : (stage || 'overview'));
  if (!isComplete) {
    tutorialStageStore.set(targetStep);
  }
  isTutorialOpenStore.set(true);
  if (targetStep && DASHBOARD_VIEWS.includes(targetStep)) {
    setActiveView(targetStep);
  }
}

export function closeGuidedTutorial() {
  isTutorialOpenStore.set(false);
}

export function dismissIntroModal() {
  advanceTutorialToCategories();
}

export async function clearSnowballParent() {
  currentSnowballParentIdStore.set(null);
  currentSnowballTitleStore.set(null);
  try {
    await storage.set({ svat_current_snowball_parent: null, svat_current_snowball_title: null });
  } catch (e) {
    console.warn('Erro ao limpar contexto de snowballing:', e);
  }
}

export const expandedCompletedPhaseStore = writable(null);
export const editingPhaseStore = writable(null);
export const isPhasePanelOpenStore = writable(false);

// Bloqueio de novas fases (commit faa85cc da main). Ligado por padrão, como na
// main; a escolha fica salva no navegador para não voltar a cada recarga.
const PHASE_CREATION_LOCK_KEY = 'icipo:phaseCreationLocked';
function getSavedPhaseCreationLock() {
  try {
    const saved = localStorage.getItem(PHASE_CREATION_LOCK_KEY);
    return saved === null ? true : saved !== 'false';
  } catch {
    return true;
  }
}
export const phaseCreationLockedStore = writable(getSavedPhaseCreationLock());
export function setPhaseCreationLocked(locked) {
  const value = Boolean(locked);
  phaseCreationLockedStore.set(value);
  try { localStorage.setItem(PHASE_CREATION_LOCK_KEY, String(value)); } catch {}
}
export const phaseCreationBlockedStore = derived(
  [projectStore, phaseCreationLockedStore],
  ([$project, $locked]) => isPhaseCreationBlocked($project?.phases, $project?.activePhaseLabel, $locked)
);

export function openPhasePanel(phase = null) {
  if (!phase && get(phaseCreationBlockedStore)) {
    showNotice('Conclua a fase ativa para adicionar uma nova fase. Para planejar fases futuras antes disso, desligue “Bloquear novas fases”.', 'warning');
    return false;
  }
  editingPhaseStore.set(phase);
  isPhasePanelOpenStore.set(true);
  return true;
}

// Modal de revisão dos artigos herdados (commits ef1fde6, d278f93 e 7225973 da
// main). Ao criar uma fase, o usuário escolhe quais artigos herdados chegam à
// nova fase com o selo "Revisado". O modal devolve uma Promise: os ids marcados
// ou null (cancelar). Um único resolve por abertura evita gravações duplicadas.
// inheritanceReviewModalStore: { candidates, sourcePhaseLabel, newPhaseTitle, resolve }
export const inheritanceReviewModalStore = writable(null);

function openInheritanceReviewModal(data = {}) {
  return new Promise((resolve) => {
    let settled = false;
    inheritanceReviewModalStore.set({
      ...data,
      resolve: (value) => {
        if (settled) return;
        settled = true;
        inheritanceReviewModalStore.set(null);
        resolve(value);
      }
    });
  });
}

export function resolveInheritanceReviewModal(value = null) {
  const current = get(inheritanceReviewModalStore);
  if (current && typeof current.resolve === 'function') current.resolve(value);
  else inheritanceReviewModalStore.set(null);
}

// Junta os artigos do servidor com os da tela antes de calcular a herança,
// como a main faz em btnSavePhase (listPapers + svat_papers).
async function getFreshPapersForInheritance(project) {
  const byId = new Map();
  for (const paper of get(papersStore)) {
    if (paper?.id || paper?.id === 0) byId.set(String(paper.id), paper);
  }
  try {
    const response = await storage.listPapers(project.id);
    const persisted = Array.isArray(response) ? response : (Array.isArray(response?.data) ? response.data : []);
    for (const paper of persisted) {
      if (!paper?.id && paper?.id !== 0) continue;
      const key = String(paper.id);
      byId.set(key, byId.has(key) ? mergeOverviewPaper(byId.get(key), paper) : paper);
    }
  } catch (error) {
    console.warn('Não foi possível atualizar os artigos antes da herança.', error);
  }
  return [...byId.values()];
}

export function closePhasePanel() {
  isPhasePanelOpenStore.set(false);
  editingPhaseStore.set(null);
  return true;
}

export async function savePhaseAction(phasePayload, phaseEditingLabel = null) {
  const project = get(projectStore);
  if (!project?.id) throw new Error('Abra um projeto antes de salvar fases.');

  // Salva exatamente as categorias selecionadas pelo usuário para a fase
  const incomingCategories = Array.isArray(phasePayload.categories) ? phasePayload.categories : [];
  const finalCategories = [...new Set(incomingCategories)];
  const rawTags = (typeof phasePayload.tagsRaw === 'string'
    ? phasePayload.tagsRaw
    : (typeof phasePayload.tags === 'string' ? phasePayload.tags : '')).trim();
  const finalTags = parseBooleanTags(rawTags || phasePayload.tags || []);

  const payload = {
    ...phasePayload,
    categories: finalCategories,
    tagsRaw: rawTags,
    tags: finalTags,
  };

  if (!phaseEditingLabel) {
    // O servidor herda os artigos incluídos da última fase do plano
    // (storage.savePhase → inheritIncludedPapersForNewPhase). O modal usa a
    // mesma fase de origem para que as decisões valham para esses artigos.
    const phases = Array.isArray(project.phases) ? project.phases : [];
    const sourcePhase = phases.at(-1) || null;
    if (sourcePhase) {
      const freshPapers = await getFreshPapersForInheritance(project);
      const candidates = getInheritanceReviewCandidates(freshPapers, sourcePhase.label);
      if (candidates.length > 0) {
        const selectedIds = await openInheritanceReviewModal({
          candidates,
          sourcePhaseLabel: sourcePhase.label,
          sourcePhaseTitle: sourcePhase.title || sourcePhase.label,
          newPhaseTitle: payload.title || '',
        });
        if (selectedIds === null) return { cancelled: true };
        payload.inheritedPaperReviewStatus = buildInheritedPaperReviewStatus(candidates, selectedIds);
      }
    }
  }

  let saveResult;
  if (phaseEditingLabel) {
    saveResult = await storage.updatePhase(project.id, phaseEditingLabel, payload);
  } else {
    saveResult = await storage.savePhase(project.id, payload);
    phaseCreationRequiredStore.set(false);
  }
  delete payload.inheritedPaperReviewStatus;

  const targetLabel = phaseEditingLabel || saveResult?.data?.label || payload.label;
  // Sincroniza as tags da fase nos artigos dela. Usa o projeto e os artigos
  // recém-lidos do servidor: a cópia da tela é anterior ao salvamento e,
  // ao criar uma fase, sobrescreveria as classificações herdadas que o
  // servidor acabou de gravar.
  let freshProject = project;
  try {
    freshProject = (await storage.loadProject(project.id)) || project;
  } catch (e) {
    console.warn('Não foi possível reler o projeto após salvar a fase:', e);
  }
  let freshPapers = [];
  try {
    const response = await storage.listPapers(project.id);
    freshPapers = Array.isArray(response) ? response : (Array.isArray(response?.data) ? response.data : []);
  } catch (e) {
    console.warn('Não foi possível reler os artigos após salvar a fase:', e);
  }
  const projectCategories = Array.isArray(freshProject.categories) ? freshProject.categories : [];
  const freshPhases = Array.isArray(freshProject.phases) ? freshProject.phases : [];
  const targetPhase = freshPhases.find(p => p.label === targetLabel) || payload;
  const phasePaperIds = new Set([
    ...(Array.isArray(targetPhase?.papers?.new) ? targetPhase.papers.new : []),
    ...(Array.isArray(targetPhase?.papers?.selected) ? targetPhase.papers.selected : []),
    ...(Array.isArray(targetPhase?.papers?.removed) ? targetPhase.papers.removed : []),
    ...(Array.isArray(targetPhase?.papers?.inherited) ? targetPhase.papers.inherited : []),
    ...(Array.isArray(targetPhase?.papers?.inheritedAccumulated) ? targetPhase.papers.inheritedAccumulated : []),
  ].map(String));

  const papersToSyncTags = [];
  for (const paper of freshPapers) {
    const paperId = String(paper?.id ?? '');
    if (!paperId) continue;
    const belongs = paper.phaseLabel === targetLabel
      || (paper.classifications && paper.classifications[targetLabel])
      || phasePaperIds.has(paperId)
      || freshPhases.length <= 1;
    if (!belongs) continue;

    const currentTags = Array.isArray(paper.tags) ? paper.tags : [];
    const cleanExisting = cleanPaperTags(currentTags, projectCategories);
    const merged = [...new Set([...cleanExisting, ...finalTags])];
    const needsPhaseLabel = !paper.phaseLabel && targetLabel;
    const tagsChanged = merged.length !== currentTags.length || merged.some((tag, i) => tag !== currentTags[i]);
    if (!tagsChanged && !needsPhaseLabel) continue;

    papersToSyncTags.push({
      ...paper,
      tags: merged,
      ...(needsPhaseLabel ? { phaseLabel: targetLabel } : {}),
      updatedAt: new Date().toISOString(),
    });
  }
  if (papersToSyncTags.length > 0) {
    try {
      await storage.savePapers(papersToSyncTags);
    } catch (e) {
      console.warn('Erro ao sincronizar tags da fase nos artigos:', e);
    }
  }

  isPhasePanelOpenStore.set(false);
  editingPhaseStore.set(null);
  await loadDashboardState(true, { projectId: project.id });
  return { cancelled: false, result: saveResult };
}

export async function togglePhaseCategoryAction(phaseLabel, categoryLabel) {
  const project = get(projectStore);
  if (!project?.id) throw new Error('Abra um projeto antes de configurar categorias.');
  const phases = Array.isArray(project.phases) ? project.phases : [];
  const targetPhase = phases.find(p => p.label === phaseLabel);
  if (!targetPhase) return;

  const currentCats = Array.isArray(targetPhase.categories) ? targetPhase.categories : [];
  let nextCats;
  if (currentCats.includes(categoryLabel)) {
    if (currentCats.length <= 1) {
      showNotice('A fase deve conter pelo menos uma categoria ativa.', 'warning');
      return;
    }
    nextCats = currentCats.filter(c => c !== categoryLabel);
  } else {
    nextCats = [...currentCats, categoryLabel];
  }

  // Atualização otimista imediata no projectStore para feedback instantâneo sem recarregar a tela
  const updatedPhases = phases.map(ph => {
    if (ph.label === phaseLabel) {
      return { ...ph, categories: nextCats };
    }
    return ph;
  });
  projectStore.set({ ...project, phases: updatedPhases });

  const payload = {
    title: targetPhase.title,
    description: targetPhase.description || targetPhase.desc || '',
    categories: nextCats,
    criteria: targetPhase.criteria || [],
  };

  await storage.updatePhase(project.id, phaseLabel, payload);
  await loadDashboardState(true);
}

export async function deletePhaseAction(phaseLabel) {
  const project = get(projectStore);
  if (!project?.id) throw new Error('Abra um projeto antes de excluir fases.');

  await storage.deletePhase(project.id, phaseLabel);
  // Limpa o que apontava para a fase removida antes de recarregar (5dfeb6f/6c3affd).
  if (get(expandedCompletedPhaseStore) === phaseLabel) expandedCompletedPhaseStore.set(null);
  // O filtro volta para a fase atual com o toggle "Artigos da fase atual" religado.
  if (get(paperPhaseFilterStore) === phaseLabel) setPaperFilterCurrentPhase(true);
  if (get(overviewMetricScopeStore) === phaseLabel) overviewMetricScopeStore.set('all');
  selectedPaperIdsStore.set(new Set());
  await loadDashboardState(true, { projectId: project.id });
}

export async function setActivePhaseAction(phaseLabel) {
  const project = get(projectStore);
  if (!project?.id) throw new Error('Abra um projeto antes de ativar uma fase.');

  await storage.setActivePhase(project.id, phaseLabel);
  await loadDashboardState();
}

export async function reorderPhasesAction(orderedLabels) {
  const project = get(projectStore);
  if (!project?.id) throw new Error('Abra um projeto antes de reorganizar fases.');

  await storage.reorderPhases(project.id, orderedLabels);
  await loadDashboardState();
}

export const editingCategoryStore = writable(null);
export const isCategoryPanelOpenStore = writable(false);

export function openCategoryPanel(category = null) {
  editingCategoryStore.set(category);
  isCategoryPanelOpenStore.set(true);
}

export function closeCategoryPanel() {
  isCategoryPanelOpenStore.set(false);
  editingCategoryStore.set(null);
  return true;
}

export async function updateScholarContextMenu() {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return;
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: "updateContextMenu" }, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

export async function saveCategoryAction(categoryData, editingCategoryLabel = null) {
  const rawProject = get(projectStore);
  if (!rawProject?.id) throw new Error("Nenhum projeto ativo.");

  const projectInstance = rawProject instanceof Project ? rawProject : Project.fromJSON(rawProject);
  if (editingCategoryLabel) {
    projectInstance.updateCategory(editingCategoryLabel, categoryData);
  } else {
    projectInstance.addCategory(categoryData);
    categoryCreationRequiredStore.set(false);
  }

  await storage.saveProject(projectInstance);
  await updateScholarContextMenu();
  isCategoryPanelOpenStore.set(false);
  editingCategoryStore.set(null);
  await loadDashboardState();
}

export const categoryMigrationModalStore = writable({
  isOpen: false,
  categoryToDelete: null,
  linkedPapers: [],
  targetCategoryLabel: null
});

export function closeCategoryMigrationModal() {
  categoryMigrationModalStore.set({
    isOpen: false,
    categoryToDelete: null,
    linkedPapers: [],
    targetCategoryLabel: null
  });
}

export async function requestCategoryDeletionAction(category) {
  const rawProject = get(projectStore);
  if (!rawProject?.id) throw new Error("Nenhum projeto ativo.");
  if (!category || !category.label) return;

  const categoryLabel = category.label;
  if (isDefaultCategory(categoryLabel)) {
    showNotice("As categorias padrão (Incluir, Excluir, Pendente) não podem ser excluídas.", "warning");
    return;
  }

  const allPapers = get(papersStore);
  const deletionBlockReason = getCategoryDeletionBlockReason(rawProject, categoryLabel, allPapers);
  if (deletionBlockReason) {
    showNotice(deletionBlockReason, "warning");
    return;
  }

  const linkedPapers = getPapersForCategory(allPapers, categoryLabel);

  if (linkedPapers.length > 0) {
    categoryMigrationModalStore.set({
      isOpen: true,
      categoryToDelete: category,
      linkedPapers,
      targetCategoryLabel: null
    });
    closeCategoryPanel();
    return;
  }

  const confirmed = await showConfirmDialog({
    title: "Confirmar Exclusão de Categoria",
    message: `Excluir a categoria “${category.title || category.label}”?`,
    details: "Esta categoria não possui artigos vinculados no momento e será excluída do projeto.",
    confirmLabel: "Excluir Categoria",
    cancelLabel: "Cancelar",
    tone: "danger",
    icon: "trash"
  });
  if (!confirmed) return;

  await deleteCategoryAction(categoryLabel);
  closeCategoryPanel();
}

export async function migrateAndFinalizeCategoryDeletionAction(sourceLabel, targetLabel) {
  const rawProject = get(projectStore);
  if (!rawProject?.id) throw new Error("Nenhum projeto ativo.");

  const allPapers = get(papersStore);
  const deletionBlockReason = getCategoryDeletionBlockReason(rawProject, sourceLabel, allPapers);
  if (deletionBlockReason) {
    throw new Error(deletionBlockReason);
  }

  const targetCategory = (rawProject.categories || []).find(c => c.label === targetLabel);
  if (!targetCategory) throw new Error("Selecione uma categoria de destino válida para a migração.");

  const affectedPapers = getPapersForCategory(allPapers, sourceLabel);
  const targetMetricType = normalizeCategoryMetricType(targetCategory.metricType, inferMetricTypeFromCategory(targetCategory));
  const targetColor = normalizeHexColor(targetCategory.color, targetCategory.color || "");

  let rawContext = {};
  try {
    rawContext = await storage.get(["highlightedLinks", "svat_papers"]);
  } catch {}
  const highlightedLinks = rawContext?.highlightedLinks && typeof rawContext.highlightedLinks === "object"
    ? { ...rawContext.highlightedLinks }
    : {};
  let scopedPapers = Array.isArray(rawContext?.svat_papers) ? [...rawContext.svat_papers] : [];

  const migratedPapers = [];
  for (const paper of affectedPapers) {
    const nextPaper = { ...paper };
    const prevClassifications = nextPaper.classifications && typeof nextPaper.classifications === "object" && !Array.isArray(nextPaper.classifications)
      ? { ...nextPaper.classifications }
      : {};

    let classificationChanged = false;
    for (const [phaseKey, classif] of Object.entries(prevClassifications)) {
      if (classif && String(classif.categoryLabel || "").trim().toLowerCase() === String(sourceLabel).trim().toLowerCase()) {
        prevClassifications[phaseKey] = {
          ...classif,
          categoryLabel: targetCategory.label,
          outcome: targetMetricType,
          classifiedAt: new Date().toISOString()
        };
        classificationChanged = true;
      }
    }
    if (classificationChanged) {
      nextPaper.classifications = prevClassifications;
    }

    if (String(nextPaper.categoryLabel || "").trim().toLowerCase() === String(sourceLabel).trim().toLowerCase()) {
      nextPaper.categoryLabel = targetCategory.label;
      nextPaper.status = targetMetricType;
      nextPaper.highlightedColor = targetColor;
    }

    if (Array.isArray(nextPaper.tags)) {
      nextPaper.tags = nextPaper.tags.map(t => (
        String(t).trim().toLowerCase() === String(sourceLabel).trim().toLowerCase() ? targetCategory.label : t
      ));
      nextPaper.tags = [...new Set(nextPaper.tags)];
    }

    const history = Array.isArray(nextPaper.history) ? [...nextPaper.history] : [];
    history.push({
      ts: new Date().toISOString(),
      action: "migrate_category",
      details: {
        fromCategory: sourceLabel,
        toCategory: targetCategory.label,
        metricType: targetMetricType,
        source: "category_deletion_migration"
      }
    });
    nextPaper.history = history;
    nextPaper.updatedAt = new Date().toISOString();

    migratedPapers.push(nextPaper);

    const scopedIdx = scopedPapers.findIndex(p => p.id === nextPaper.id || p.url === nextPaper.url);
    if (scopedIdx >= 0) scopedPapers[scopedIdx] = nextPaper;

    if (nextPaper.url) {
      highlightedLinks[nextPaper.url] = {
        color: targetColor,
        categoryName: targetCategory.title || targetCategory.name || targetCategory.label || ""
      };
    }
  }
  if (migratedPapers.length) {
    await storage.savePapers(migratedPapers);
  }

  try {
    await storage.set({ highlightedLinks, svat_papers: scopedPapers });
  } catch (err) {
    console.warn("Erro ao salvar highlightedLinks no storage:", err);
  }

  const projectInstance = rawProject instanceof Project ? rawProject : Project.fromJSON(rawProject);
  projectInstance.removeCategory(sourceLabel);

  await storage.saveProject(projectInstance);
  await updateScholarContextMenu();
  closeCategoryMigrationModal();
  await loadDashboardState(true);
}

export const isCategoryTransferModalOpenStore = writable(false);
export const categoryTransferInitialSourceStore = writable(null);

export function openCategoryTransferModal(sourceCategoryLabel = null) {
  categoryTransferInitialSourceStore.set(sourceCategoryLabel);
  isCategoryTransferModalOpenStore.set(true);
}

export function closeCategoryTransferModal() {
  isCategoryTransferModalOpenStore.set(false);
  categoryTransferInitialSourceStore.set(null);
}

export async function transferPapersBetweenCategoriesAction(
  sourceCategoryLabel,
  targetCategoryLabel,
  { phaseLabel = null, paperIds = null, criterionId = null, newCriterionTitle = "" } = {}
) {
  const rawProject = get(projectStore);
  if (!rawProject?.id) throw new Error("Nenhum projeto ativo.");

  if (!sourceCategoryLabel || !targetCategoryLabel) {
    throw new Error("Selecione a categoria de origem e a categoria de destino.");
  }
  if (sourceCategoryLabel === targetCategoryLabel) {
    throw new Error("A categoria de destino deve ser diferente da categoria de origem.");
  }

  const sourceCategory = (rawProject.categories || []).find(c => c.label === sourceCategoryLabel);
  const targetCategory = (rawProject.categories || []).find(c => c.label === targetCategoryLabel);
  if (!targetCategory) throw new Error("Categoria de destino inválida.");

  const allPapers = get(papersStore);
  let affectedPapers = getPapersForCategory(allPapers, sourceCategoryLabel);

  if (phaseLabel) {
    affectedPapers = affectedPapers.filter(p => {
      const classif = p.classifications?.[phaseLabel];
      if (classif && String(classif.categoryLabel || "").trim().toLowerCase() === String(sourceCategoryLabel).trim().toLowerCase()) {
        return true;
      }
      return String(p.categoryLabel || "").trim().toLowerCase() === String(sourceCategoryLabel).trim().toLowerCase() &&
        (p.phaseLabel === phaseLabel || p.iterationId === phaseLabel);
    });
  }

  if (Array.isArray(paperIds) && paperIds.length > 0) {
    const idSet = new Set(paperIds.map(String));
    affectedPapers = affectedPapers.filter(p => idSet.has(String(p.id)));
  }

  const lockedCount = affectedPapers.filter(p => {
    if (phaseLabel && isPaperLockedInActivePhase(p, phaseLabel)) return true;
    if (p.inherited === true || String(p.entryType || "").toLowerCase() === "inherited" || Boolean(p.inheritedFromPhaseLabel)) return true;
    const classifs = p.classifications;
    if (classifs && typeof classifs === "object") {
      return Object.values(classifs).some(c =>
        (c?.inherited === true || String(c?.entryType || "").toLowerCase() === "inherited" || Boolean(c?.inheritedFromPhaseLabel))
        && String(c?.categoryLabel || "").trim().toLowerCase() === String(sourceCategoryLabel).trim().toLowerCase()
      );
    }
    return false;
  }).length;

  affectedPapers = affectedPapers.filter(p => {
    if (phaseLabel && isPaperLockedInActivePhase(p, phaseLabel)) return false;
    if (p.inherited === true || String(p.entryType || "").toLowerCase() === "inherited" || Boolean(p.inheritedFromPhaseLabel)) return false;
    const classifs = p.classifications;
    if (classifs && typeof classifs === "object") {
      const hasInheritedWithSource = Object.values(classifs).some(c =>
        (c?.inherited === true || String(c?.entryType || "").toLowerCase() === "inherited" || Boolean(c?.inheritedFromPhaseLabel))
        && String(c?.categoryLabel || "").trim().toLowerCase() === String(sourceCategoryLabel).trim().toLowerCase()
      );
      if (hasInheritedWithSource) return false;
    }
    return true;
  });

  if (affectedPapers.length === 0) {
    if (lockedCount > 0) {
      throw new Error("Os artigos desta categoria foram herdados de fases anteriores (validados) e não podem ter sua categoria trocada.");
    }
    throw new Error("Nenhum artigo encontrado para transferir.");
  }

  const targetMetricType = normalizeCategoryMetricType(targetCategory.metricType, inferMetricTypeFromCategory(targetCategory));
  const targetColor = normalizeHexColor(targetCategory.color, targetCategory.color || "#2563eb");
  const classifiedAt = new Date().toISOString();

  // Destino de exclusão: o critério é obrigatório, como no modal de exclusão da
  // triagem (existente ou novo). O erro volta com `field` para o formulário.
  let criterion = null;
  if (targetMetricType === "excluded") {
    const resolved = await resolveExclusionCriterion(targetCategory, { criterionId, newCriterionTitle });
    if (!resolved.ok) {
      const error = new Error(resolved.message);
      error.field = resolved.field;
      throw error;
    }
    criterion = resolved.criterion;
  }
  // Mesmo formato que createBulkClassifiedPaper grava na classificação da fase.
  const applyCriterion = (classification) => {
    const { criterionId: _oldId, criterionSnapshot: _oldSnapshot, ...base } = classification || {};
    if (!criterion) return base;
    return {
      ...base,
      criterionId: criterion.id || criterion.label,
      criterionSnapshot: { title: criterion.title || criterion.label, version: criterion.version || 1 },
    };
  };

  let rawContext = {};
  try {
    rawContext = await storage.get(["highlightedLinks", "svat_papers"]);
  } catch {}
  const highlightedLinks = rawContext?.highlightedLinks && typeof rawContext.highlightedLinks === "object"
    ? { ...rawContext.highlightedLinks }
    : {};
  let scopedPapers = Array.isArray(rawContext?.svat_papers) ? [...rawContext.svat_papers] : [];

  const highlightedByCanonical = new Map();
  for (const storedUrl of Object.keys(highlightedLinks)) {
    const canonical = normalizeUrl(storedUrl);
    if (!canonical) continue;
    if (!highlightedByCanonical.has(canonical)) highlightedByCanonical.set(canonical, []);
    highlightedByCanonical.get(canonical).push(storedUrl);
  }

  const transferredPapers = [];
  for (const paper of affectedPapers) {
    const nextPaper = { ...paper };
    const prevClassifications = nextPaper.classifications && typeof nextPaper.classifications === "object" && !Array.isArray(nextPaper.classifications)
      ? { ...nextPaper.classifications }
      : {};

    const prevStatus = nextPaper.status || "pending";
    let classificationChanged = false;

    if (phaseLabel) {
      if (prevClassifications[phaseLabel]) {
        prevClassifications[phaseLabel] = {
          ...applyCriterion(prevClassifications[phaseLabel]),
          categoryLabel: targetCategory.label,
          outcome: targetMetricType,
          classifiedAt
        };
        classificationChanged = true;
      }
      if (String(nextPaper.phaseLabel || nextPaper.iterationId || "").trim() === String(phaseLabel).trim()) {
        nextPaper.categoryLabel = targetCategory.label;
        nextPaper.status = targetMetricType;
        nextPaper.highlightedColor = targetColor;
      }
    } else {
      for (const [pKey, classif] of Object.entries(prevClassifications)) {
        if (classif && String(classif.categoryLabel || "").trim().toLowerCase() === String(sourceCategoryLabel).trim().toLowerCase()) {
          prevClassifications[pKey] = {
            ...applyCriterion(classif),
            categoryLabel: targetCategory.label,
            outcome: targetMetricType,
            classifiedAt
          };
          classificationChanged = true;
        }
      }
      if (String(nextPaper.categoryLabel || "").trim().toLowerCase() === String(sourceCategoryLabel).trim().toLowerCase()) {
        nextPaper.categoryLabel = targetCategory.label;
        nextPaper.status = targetMetricType;
        nextPaper.highlightedColor = targetColor;
      }
    }

    if (classificationChanged) {
      nextPaper.classifications = prevClassifications;
    }

    if (Array.isArray(nextPaper.tags)) {
      nextPaper.tags = nextPaper.tags.map(t => (
        String(t).trim().toLowerCase() === String(sourceCategoryLabel).trim().toLowerCase() ? targetCategory.label : t
      ));
      nextPaper.tags = [...new Set(nextPaper.tags)];
    }

    const history = Array.isArray(nextPaper.history) ? [...nextPaper.history] : [];
    history.push({
      ts: classifiedAt,
      action: "bulk_reclassify",
      details: {
        category: targetCategory.label,
        metricType: targetMetricType,
        phaseLabel: phaseLabel || nextPaper.phaseLabel || null,
        ...(criterion ? {
          criterionId: criterion.id || criterion.label,
          criterionTitle: criterion.title || criterion.label,
        } : {}),
        previousCategory: sourceCategoryLabel,
        previousStatus: prevStatus,
        source: "category_transfer_tool"
      }
    });
    nextPaper.history = history;
    nextPaper.updatedAt = classifiedAt;

    transferredPapers.push(nextPaper);

    const scopedIdx = scopedPapers.findIndex(p => p.id === nextPaper.id || p.url === nextPaper.url);
    if (scopedIdx >= 0) scopedPapers[scopedIdx] = nextPaper;
    else scopedPapers.push(nextPaper);

    const canonicalUrl = normalizeUrl(nextPaper.url || "");
    if (canonicalUrl) {
      const existingKeys = highlightedByCanonical.get(canonicalUrl);
      if (existingKeys) {
        for (const storedUrl of existingKeys) delete highlightedLinks[storedUrl];
      }
      highlightedLinks[nextPaper.url] = {
        color: targetColor,
        categoryName: targetCategory.title || targetCategory.name || targetCategory.label || ""
      };
      highlightedByCanonical.set(canonicalUrl, [nextPaper.url]);
    }
  }
  if (transferredPapers.length) {
    await storage.savePapers(transferredPapers);
  }

  try {
    await storage.set({ highlightedLinks, svat_papers: scopedPapers });
  } catch (err) {
    console.warn("Erro ao salvar highlightedLinks no storage:", err);
  }

  await updateScholarContextMenu();
  closeCategoryTransferModal();
  await loadDashboardState(true);
  return affectedPapers.length;
}

export async function deleteCategoryAction(categoryLabel) {
  const rawProject = get(projectStore);
  if (!rawProject?.id) throw new Error("Nenhum projeto ativo.");

  const allPapers = get(papersStore);
  const deletionBlockReason = getCategoryDeletionBlockReason(rawProject, categoryLabel, allPapers);
  if (deletionBlockReason) {
    throw new Error(deletionBlockReason);
  }

  const projectInstance = rawProject instanceof Project ? rawProject : Project.fromJSON(rawProject);
  projectInstance.removeCategory(categoryLabel);

  await storage.saveProject(projectInstance);
  await updateScholarContextMenu();
  await loadDashboardState();
}

export async function createDefaultCategoriesAction() {
  const rawProject = get(projectStore);
  if (!rawProject?.id) throw new Error("Nenhum projeto ativo.");

  const projectInstance = rawProject instanceof Project ? rawProject : Project.fromJSON(rawProject);
  const existingMetricTypes = new Set(
    (projectInstance.categories || []).map(category => normalizeCategoryMetricType(
      category?.metricType,
      inferMetricTypeFromCategory(category || {})
    ))
  );

  for (const categoryData of DEFAULT_TUTORIAL_CATEGORIES) {
    if (existingMetricTypes.has(categoryData.metricType)) continue;
    projectInstance.addCategory({ ...categoryData, criteria: [...categoryData.criteria] });
    existingMetricTypes.add(categoryData.metricType);
  }

  const activePhase = projectInstance.getActivePhase?.()
    || projectInstance.phases?.find(phase => phase.label === projectInstance.activePhaseLabel)
    || null;
  if (activePhase) {
    const essentialLabels = (projectInstance.categories || [])
      .filter(category => DEFAULT_TUTORIAL_CATEGORIES.some(item => (
        normalizeCategoryMetricType(category?.metricType, inferMetricTypeFromCategory(category || {})) === item.metricType
      )))
      .map(category => category.label)
      .filter(Boolean);
    activePhase.categories = [...new Set([...(activePhase.categories || []), ...essentialLabels])];
  }

  await storage.saveProject(projectInstance);
  await updateScholarContextMenu();
  await loadDashboardState();
}


