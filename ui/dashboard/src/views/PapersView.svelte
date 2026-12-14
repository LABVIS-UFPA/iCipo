<script>
  // Aba Artigos: acervo do projeto inteiro, com a fase atual como filtro inicial.
  // Comportamento segue o dashboard da main (ui/dashboard/dashboard.js, renderPapersTable).
  import { onMount, onDestroy } from "svelte";
  import {
    projectStore,
    papersStore,
    filteredPapersStore,
    highlightedLinksStore,
    activePhaseLabelStore,
    activeViewStore,
    expandedCompletedPhaseStore,
    isBulkCategoryModalOpenStore,
    paperSearchQueryStore,
    paperPhaseFilterStore,
    paperMetricFilterStore,
    paperCategoryFilterStore,
    paperCurrentPhaseToggleStore,
    selectedPaperIdsStore,
    paperBulkStatusStore,
    currentSnowballParentIdStore,
    currentSnowballTitleStore,
    resetPaperFilters,
    clearPaperMetricCategoryFilters,
    setPaperFilterCurrentPhase,
    setPaperPhaseFilter,
    togglePaperSelection,
    selectAllPapers,
    updatePaperFieldAction,
    toggleSnowballParentAction,
    stopSnowballAction,
    openHistoryModal,
    openPaperEditModal,
    requestPaperBulkOutcomeAction,
    bulkDeleteMarkedSelectedAction,
    exportSelectedPapersAction
  } from "../dashboardStore.js";
  import {
    fmtDate,
    hexToRgba,
    normalizeHexColor,
    getPaperCategoryKey,
    getPaperCategoryForPhase,
    getPaperClassification,
    getPaperMetricTypeForPhase,
    getPaperMetricLabel,
    getPaperOriginPhaseTitle,
    getPaperReviewedForPhase,
    isReviewedComplete,
    getPaperClassificationForPhase,
    getCriterionForClassification,
    paperBelongsToPhase,
    isPhaseCompleted,
    PAPER_BULK_ACTION_COPY,
    normalizeCategoryMetricType,
    inferMetricTypeFromCategory
  } from "../dashboardHelpers.js";

  const BULK_OUTCOMES = ["included", "excluded", "pending"];
  const PAGE_SIZE_OPTIONS = [25, 50, 100, 250];

  let pageSize = 50;
  let currentPage = 1;
  let tableWrapEl = null;
  let searchInput = $paperSearchQueryStore || "";
  let searchDebounceTimer = null;
  let lastFilterSignature = "";

  onMount(() => {
    selectedPaperIdsStore.set(new Set());
    if (!["all", "included", "excluded", "pending"].includes($paperMetricFilterStore)) {
      paperMetricFilterStore.set("all");
    }
  });

  onDestroy(() => {
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
  });

  $: if ($paperSearchQueryStore !== searchInput && !searchDebounceTimer) {
    searchInput = $paperSearchQueryStore || "";
  }

  $: project = $projectStore || {};
  $: phases = Array.isArray(project.phases) ? project.phases : [];
  $: categories = Array.isArray(project.categories) ? project.categories : [];
  $: activePhaseLabel = $activePhaseLabelStore || "";

  // Fase que recebe a triagem em lote: a fase ativa (ou a primeira não concluída),
  // como getActivePhaseForPaperBulkActions na main. O filtro de fase só muda o que
  // aparece na tabela; artigos de outras fases ficam só para consulta.
  $: bulkPhase = phases.find(p => p?.label === project.activePhaseLabel && !p?.completed)
    || phases.find(p => !p?.completed)
    || null;
  $: bulkPhaseLabel = bulkPhase?.label || "";
  $: isPhaseLocked = !bulkPhase || isPhaseCompleted(bulkPhase);

  // Fase usada para mostrar categoria e situação de cada linha ('all' = visão consolidada).
  $: effectivePhase = $paperPhaseFilterStore === "active"
    ? (activePhaseLabel || "all")
    : ($paperPhaseFilterStore || "all");

  // Valor exibido no seletor de fase (com o toggle ligado ele fica travado na fase atual).
  $: phaseSelectValue = $paperPhaseFilterStore === "active"
    ? (phases.some(p => p.label === activePhaseLabel) ? activePhaseLabel : "all")
    : ($paperPhaseFilterStore || "all");

  $: categoryOptionKeys = new Set(["all", "uncategorized", ...categories.map(getPaperCategoryKey)]);
  $: categorySelectValue = categoryOptionKeys.has($paperCategoryFilterStore) ? $paperCategoryFilterStore : "all";

  $: rows = $filteredPapersStore;
  $: totalPapers = $papersStore.length;

  $: {
    const sig = `${effectivePhase}|${$paperMetricFilterStore}|${$paperCategoryFilterStore}|${$paperSearchQueryStore}|${pageSize}`;
    if (sig !== lastFilterSignature) {
      lastFilterSignature = sig;
      currentPage = 1;
    }
  }

  $: totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  $: if (currentPage > totalPages) currentPage = totalPages;
  $: pageStart = (currentPage - 1) * pageSize;
  $: pageEnd = Math.min(rows.length, pageStart + pageSize);
  $: paginatedRows = rows.slice(pageStart, pageEnd);

  // Pré-calcula metadados apenas da página visível, desacoplado de selectedIds
  // para que marcar/desmarcar checkboxes não recalcule a tabela inteira.
  $: visibleRowModels = paginatedRows.map((p, idx) => {
    const paperId = String(p.id);
    const category = getPaperCategoryForPhase(p, effectivePhase, categories, $highlightedLinksStore, { strict: true });
    const metricType = getPaperMetricTypeForPhase(p, effectivePhase, categories, $highlightedLinksStore);
    const categoryColor = category ? normalizeHexColor(category.color) : "";
    const criterion = getCriterionForClassification(
      effectivePhase === "all" ? getPaperClassification(p) : getPaperClassificationForPhase(p, effectivePhase),
      category
    );
    const phaseDisplay = getPaperOriginPhaseTitle(p, phases, activePhaseLabel);
    const reviewed = getPaperReviewedForPhase(p, activePhaseLabel);
    const readOnly = isReadOnlyPaper(p);
    const categoryDisplayLabel = p.autoDuplicate
      ? "Duplicado automático"
      : (category?.title || category?.label || "Sem categoria");

    return {
      key: p.id ?? p.url ?? (pageStart + idx),
      paper: p,
      paperId,
      categoryColor,
      rowStyle: getRowStyle(categoryColor),
      metricType,
      metricLabel: getPaperMetricLabel(metricType),
      criterion,
      phaseDisplay,
      reviewed,
      readOnly,
      categoryDisplayLabel,
      createdDateText: fmtDate(p.createdAt),
      tagsText: Array.isArray(p.tags) ? p.tags.join(";") : "",
    };
  });

  $: paperBulkBusy = $paperBulkStatusStore.tone === "loading";
  $: selectedIds = $selectedPaperIdsStore;
  $: selectableIds = rows.map(p => String(p.id));
  $: selectedRows = rows.filter(p => selectedIds.has(String(p.id)));
  $: selectedVisibleCount = selectedRows.length;
  $: includesOtherPhase = Boolean(bulkPhaseLabel && selectedRows.some(p => !paperBelongsToPhase(p, bulkPhaseLabel)));
  $: allChecked = selectableIds.length > 0 && selectedVisibleCount === selectableIds.length;
  $: isIndeterminate = selectedVisibleCount > 0 && !allChecked;

  // Remove da seleção artigos que saíram da tabela (filtro ou recarga). Só roda com a aba
  // visível e sem o painel de fase ou o modal de categoria abertos, porque esses fluxos
  // também usam selectedPaperIdsStore.
  $: if (
    $activeViewStore === "papers"
    && !$expandedCompletedPhaseStore
    && !$isBulkCategoryModalOpenStore
    && selectedIds.size > 0
  ) {
    pruneSelection(selectableIds);
  }

  function goToPage(nextPage) {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    if (clamped === currentPage) return;
    currentPage = clamped;
    if (tableWrapEl) tableWrapEl.scrollTop = 0;
  }

  function handlePageSizeChange(event) {
    const nextSize = Number(event.target.value);
    if (Number.isFinite(nextSize) && nextSize > 0) {
      pageSize = nextSize;
      currentPage = 1;
      if (tableWrapEl) tableWrapEl.scrollTop = 0;
    }
  }

  function pruneSelection(ids) {
    const allowed = new Set(ids);
    const stale = [...selectedIds].filter(id => !allowed.has(id));
    if (stale.length) {
      selectedPaperIdsStore.set(new Set([...selectedIds].filter(id => allowed.has(id))));
    }
  }

  function clearSelection() {
    selectedPaperIdsStore.set(new Set());
  }

  function handleCurrentPhaseToggle(event) {
    // Desmarcado: volta para "Todas as fases" (acervo do projeto inteiro).
    setPaperFilterCurrentPhase(event.target.checked);
    clearSelection();
  }

  function handlePhaseChange(event) {
    setPaperPhaseFilter(event.target.value);
    clearSelection();
  }

  function handleMetricChange(event) {
    paperMetricFilterStore.set(event.target.value || "all");
    clearSelection();
  }

  function handleCategoryChange(event) {
    paperCategoryFilterStore.set(event.target.value || "all");
    clearSelection();
  }

  function handleSearchInput(event) {
    searchInput = event.target.value;
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      paperSearchQueryStore.set(searchInput);
      clearSelection();
    }, 150);
  }

  function handleResetFilters() {
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    searchInput = "";
    resetPaperFilters();
    clearSelection();
  }

  function handleClearFilterBar() {
    clearPaperMetricCategoryFilters();
    clearSelection();
  }

  function handleCheckAllChange(event) {
    selectAllPapers(event.target.checked, selectableIds);
  }

  function getPhaseTitle(label) {
    const phase = phases.find(p => p?.label === label || p?.id === label || p?.title === label);
    return phase?.title || phase?.label || label || "—";
  }

  function getCategoryFilterLabel(key) {
    if (!key || key === "all") return "";
    if (key === "uncategorized") return "Sem categoria";
    const category = categories.find(c => getPaperCategoryKey(c) === key);
    return category?.title || category?.label || key;
  }

  // Texto da barra "Filtro ativo" (updatePaperFilterBar na main).
  $: filterDescriptions = (() => {
    const parts = [];
    if ($paperPhaseFilterStore === "active") {
      if (activePhaseLabel) parts.push(`fase: ${getPhaseTitle(activePhaseLabel)} (atual)`);
    } else if ($paperPhaseFilterStore && $paperPhaseFilterStore !== "all") {
      parts.push(`fase: ${getPhaseTitle($paperPhaseFilterStore)}`);
    }
    if ($paperMetricFilterStore !== "all") {
      parts.push(`situação: ${getPaperMetricLabel($paperMetricFilterStore).toLowerCase()}`);
    }
    const categoryLabel = getCategoryFilterLabel($paperCategoryFilterStore);
    if (categoryLabel) parts.push(`categoria: ${categoryLabel}`);
    return parts;
  })();

  function getBulkOutcomeInfo(outcome, selectedCount, hasOtherPhase, busy, phase, phaseLocked, projectCategories) {
    const copy = PAPER_BULK_ACTION_COPY[outcome] || PAPER_BULK_ACTION_COPY.pending;
    const allowed = new Set(Array.isArray(phase?.categories) ? phase.categories : []);
    const matching = phase
      ? projectCategories
          .filter(c => allowed.has(c.label))
          .filter(c => normalizeCategoryMetricType(c.metricType, inferMetricTypeFromCategory(c)) === outcome)
      : [];
    const info = {
      label: copy.button,
      disabled: busy || phaseLocked || selectedCount === 0 || hasOtherPhase,
      unavailable: Boolean(phase) && matching.length === 0,
      title: ""
    };
    if (!phase) info.title = "Crie uma fase antes de classificar artigos.";
    else if (phaseLocked) info.title = "A fase ativa está concluída. Crie a próxima fase ou reabra a atual antes de alterar a triagem.";
    else if (!selectedCount) info.title = "Selecione pelo menos um artigo.";
    else if (hasOtherPhase) info.title = "Selecione apenas artigos da fase ativa para classificá-los.";
    else if (!matching.length) info.title = `A fase ativa não possui uma categoria vinculada ao resultado ${copy.result}.`;
    else if (matching.length === 1) info.title = `${copy.button} usando a categoria “${matching[0].title || matching[0].label}”.`;
    else info.title = `${copy.button}: escolha uma das ${matching.length} categorias compatíveis da fase ativa.`;
    return info;
  }

  $: bulkOutcomeInfos = Object.fromEntries(
    BULK_OUTCOMES.map(outcome => [
      outcome,
      getBulkOutcomeInfo(outcome, selectedVisibleCount, includesOtherPhase, paperBulkBusy, bulkPhase, isPhaseLocked, categories)
    ])
  );

  $: unmarkTitle = !bulkPhase
    ? "Crie uma fase antes de remover marcações."
    : (isPhaseLocked
      ? "A fase ativa está concluída e não pode ser alterada."
      : (selectedVisibleCount === 0
        ? "Selecione pelo menos um artigo."
        : (includesOtherPhase
          ? "Selecione apenas artigos da fase ativa para removê-los."
          : `Retirar os artigos selecionados da fase “${bulkPhase.title || bulkPhase.label}”, sem classificá-los como excluídos.`)));

  function handleExportBibTeX() {
    exportSelectedPapersAction(rows);
  }

  function handleBulkOutcome(outcome) {
    if (!bulkPhaseLabel) return;
    requestPaperBulkOutcomeAction(outcome, bulkPhaseLabel);
  }

  function handleBulkUnmark() {
    if (!bulkPhaseLabel) return;
    bulkDeleteMarkedSelectedAction(bulkPhaseLabel);
  }

  function isReadOnlyPaper(paper) {
    return String(paper?.id ?? "").startsWith("marked:");
  }

  function getRowStyle(color) {
    if (!color) return "";
    return `--paper-category-color:${color};--paper-category-tint:${hexToRgba(color, 0.25)};--paper-category-tint-hover:${hexToRgba(color, 0.5)}`;
  }
</script>

<section class="view u-flex-fill-col papersView" id="view_papers">
  <div class="paperFiltersPanel" aria-label="Filtros dos artigos">
    <label class="paperCurrentPhaseToggle">
      <input
        type="checkbox"
        checked={$paperCurrentPhaseToggleStore}
        on:change={handleCurrentPhaseToggle}
      />
      <span>Artigos da fase atual</span>
    </label>

    <select
      class="input paperFilterSelect"
      aria-label="Filtrar por fase"
      disabled={$paperCurrentPhaseToggleStore}
      value={phaseSelectValue}
      on:change={handlePhaseChange}
    >
      <option value="all">Todas as fases</option>
      {#each phases as phase (phase.label)}
        <option value={phase.label}>{phase.title || phase.label}</option>
      {/each}
    </select>

    <select
      class="input paperFilterSelect"
      aria-label="Filtrar por situação"
      value={$paperMetricFilterStore}
      on:change={handleMetricChange}
    >
      <option value="all">Todas as situações</option>
      <option value="included">Incluídos</option>
      <option value="excluded">Excluídos</option>
      <option value="pending">Pendentes</option>
    </select>

    <select
      class="input paperFilterSelect"
      aria-label="Filtrar por categoria"
      value={categorySelectValue}
      on:change={handleCategoryChange}
    >
      <option value="all">Todas as categorias</option>
      <option value="uncategorized">Sem categoria</option>
      {#each categories as category (category.label)}
        <option value={getPaperCategoryKey(category)}>{category.title || category.label}</option>
      {/each}
    </select>

    <button type="button" class="btn" on:click={handleResetFilters}>Limpar filtros</button>

    {#if $currentSnowballParentIdStore}
      <div class="papersSnowballBanner" role="status" aria-live="polite">
        <span class="papersSnowballDot" aria-hidden="true"></span>
        <span class="papersSnowballText" title={$currentSnowballTitleStore || $currentSnowballParentIdStore}>
          Snowballing ativo: {$currentSnowballTitleStore || $currentSnowballParentIdStore}
        </span>
        <button
          type="button"
          class="btn small ghost"
          title="Parar o Snowballing (pausar ou finalizar o artigo)"
          on:click={stopSnowballAction}
        >
          Parar
        </button>
      </div>
    {/if}
  </div>

  <div class="toolbar papersToolbar">
    <input
      id="search"
      class="input"
      placeholder="Buscar por título, autor, ano, tag ou fase…"
      aria-label="Buscar artigos"
      value={searchInput}
      on:input={handleSearchInput}
    />

    <div class="paperBulkActions" aria-label="Ações para os artigos selecionados">
      <span class="paperSelectionCount" aria-live="polite">
        {selectedVisibleCount} selecionado{selectedVisibleCount === 1 ? "" : "s"}
      </span>

      <button
        id="btnExportSelectedPapers"
        class="btn paperBulkExportBtn"
        type="button"
        disabled={paperBulkBusy || selectedVisibleCount === 0}
        title="Exportar os artigos selecionados em BibTeX"
        on:click={handleExportBibTeX}
      >
        Exportar BibTeX
      </button>

      <button
        class="btn paperBulkUnmarkBtn"
        type="button"
        disabled={paperBulkBusy || isPhaseLocked || selectedVisibleCount === 0 || includesOtherPhase}
        title={unmarkTitle}
        on:click={handleBulkUnmark}
      >
        Remover marcados
      </button>

      <span class="paperBulkDivider" aria-hidden="true"></span>

      {#each BULK_OUTCOMES as outcome (outcome)}
        {@const info = bulkOutcomeInfos[outcome]}
        <button
          class="btn paperBulkOutcomeBtn paperBulkOutcomeBtn--{outcome}"
          class:paperBulkOutcomeBtn--unavailable={info.unavailable}
          type="button"
          disabled={info.disabled}
          title={info.title}
          on:click={() => handleBulkOutcome(outcome)}
        >
          {info.label}
        </button>
      {/each}
    </div>

    {#if $paperBulkStatusStore.message}
      <span
        class="paperBulkStatus paperBulkStatus--{$paperBulkStatusStore.tone}"
        role="status"
        aria-live="polite"
      >
        {$paperBulkStatusStore.message}
      </span>
    {/if}
  </div>

  {#if filterDescriptions.length}
    <div class="paperFilterBar" role="status" aria-live="polite">
      <span>
        Filtro ativo — {filterDescriptions.join(" · ")}
        <span class="papersFilterCount">({rows.length} de {totalPapers} artigos)</span>
      </span>
      <button type="button" class="btn" on:click={handleClearFilterBar}>Limpar filtro</button>
    </div>
  {/if}

  <div class="tableWrap u-flex-fill-col u-scroll-y" bind:this={tableWrapEl}>
    <table class="table" id="papersTable">
      <thead>
        <tr>
          <th style="width:36px">
            <input
              type="checkbox"
              aria-label="Selecionar todos os artigos"
              checked={allChecked}
              indeterminate={isIndeterminate}
              disabled={selectableIds.length === 0}
              on:change={handleCheckAllChange}
            />
          </th>
          <th>Título</th>
          <th style="width:72px">Ano</th>
          <th style="width:auto">Fase</th>
          <th style="width:auto">Categoria</th>
          <th style="width:auto">Tags</th>
          <th style="width:80px">Links / Origem</th>
          <th style="width:140px">Status</th>
        </tr>
      </thead>
      <tbody>
        {#each visibleRowModels as row (row.key)}
          {@const p = row.paper}
          {@const isSnowballActive = $currentSnowballParentIdStore === row.paperId}

          <tr class:paperCategoryRow={Boolean(row.categoryColor)} style={row.rowStyle}>
            <td>
              <input
                type="checkbox"
                class="rowCheck"
                aria-label="Selecionar artigo"
                checked={selectedIds.has(row.paperId)}
                on:change={(e) => togglePaperSelection(p.id, e.target.checked)}
              />
            </td>

            <td>
              <div class="paperTitleWrap papersTitleWrap">
                <button
                  type="button"
                  class="btn ghost small papersEditBtn"
                  title={row.readOnly ? "Marcação sem registro de artigo: somente consulta" : "Editar metadados e DOI"}
                  aria-label="Editar artigo"
                  disabled={row.readOnly}
                  on:click={() => openPaperEditModal(p)}
                >
                  ✏️
                </button>
                <button
                  type="button"
                  class="linkBtn papersTitleBtn"
                  title="Ver histórico"
                  on:click={() => openHistoryModal(p)}
                >
                  {p.title || "(sem título)"}
                </button>
              </div>
              <div class="papersMeta">{p.authorsRaw || ""} • {row.createdDateText}</div>
            </td>

            <td>
              <input
                class="cellInput"
                value={p.year ?? ""}
                placeholder="—"
                style="width:64px"
                aria-label="Ano"
                disabled={row.readOnly}
                on:change={(e) => updatePaperFieldAction(p.id, "year", e.target.value)}
              />
            </td>

            <td>
              <span class="paperPhaseBadge" title={row.phaseDisplay}>{row.phaseDisplay}</span>
            </td>

            <td>
              <span class="paperCategoryCell">
                <span class="categoryBadge">
                  {#if row.categoryColor}
                    <span class="paperCategoryMarker" style="background:{row.categoryColor}" aria-hidden="true"></span>
                  {/if}
                  <span>{row.categoryDisplayLabel}</span>
                </span>
                <span class="paperOutcomeBadge paperOutcomeBadge--{row.metricType}">
                  {row.metricLabel}
                </span>
                {#if row.criterion?.title}
                  <small class="paperCriterionCell">{row.criterion.title}</small>
                {/if}
              </span>
            </td>

            <td>
              <input
                class="cellInput"
                value={row.tagsText}
                placeholder="ex: vis;ml"
                aria-label="Tags"
                disabled={row.readOnly}
                on:change={(e) => updatePaperFieldAction(p.id, "tags", e.target.value)}
              />
            </td>

            <td>
              {#if p.url}
                <a class="link" href={p.url} target="_blank" rel="noreferrer">Abrir</a>
              {/if}
            </td>

            <td>
              <div class="papersStatusCell">
                <button
                  type="button"
                  class="btn ghost small snowballBtn"
                  class:papersSnowballBtn--active={isSnowballActive}
                  title={isSnowballActive ? "Snowballing ativo (clique para pausar ou finalizar)" : "Iniciar Snowballing a partir deste artigo"}
                  aria-label="Snowballing"
                  aria-pressed={isSnowballActive}
                  disabled={row.readOnly}
                  on:click={() => toggleSnowballParentAction(p.id, p.title || "(sem título)")}
                >
                  🔗
                </button>
                {#if isReviewedComplete(row.reviewed)}
                  <span class="paperPhaseBadge papersReviewBadge papersReviewBadge--done" title="Snowballing / revisão concluída">✔ Revisado</span>
                {:else if row.reviewed === "paused"}
                  <span class="paperPhaseBadge papersReviewBadge papersReviewBadge--paused" title="Snowballing pausado">⏸ Pausado</span>
                {/if}
              </div>
            </td>
          </tr>
        {:else}
          <tr>
            <td colspan="8" class="papersEmpty">
              {#if totalPapers === 0}
                Nenhum artigo marcado neste projeto ainda. Marque artigos no Google Scholar com a extensão.
              {:else}
                Nenhum artigo encontrado para os filtros selecionados.
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>

  {#if rows.length > 25}
    <div class="papersPaginationBar" aria-label="Paginação da tabela de artigos">
      <span class="papersPaginationInfo">
        Exibindo <strong>{pageStart + 1}–{pageEnd}</strong> de <strong>{rows.length}</strong> artigos
      </span>

      <div class="papersPaginationControls">
        <label class="papersPageSizeLabel">
          <span>Por página:</span>
          <select
            class="input papersPageSizeSelect"
            aria-label="Artigos por página"
            value={pageSize}
            on:change={handlePageSizeChange}
          >
            {#each PAGE_SIZE_OPTIONS as opt (opt)}
              <option value={opt}>{opt}</option>
            {/each}
          </select>
        </label>

        <button
          type="button"
          class="btn small"
          disabled={currentPage <= 1}
          on:click={() => goToPage(currentPage - 1)}
        >
          ← Anterior
        </button>

        <span class="papersPageIndicator">
          Página <strong>{currentPage}</strong> de <strong>{totalPages}</strong>
        </span>

        <button
          type="button"
          class="btn small"
          disabled={currentPage >= totalPages}
          on:click={() => goToPage(currentPage + 1)}
        >
          Próxima →
        </button>
      </div>
    </div>
  {/if}
</section>

<style>
  .paperBulkExportBtn {
    min-height: 36px;
    padding: 0 12px;
    font-size: 11px;
  }

  .papersSnowballBanner {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    color: var(--green-dark);
    font-size: 13px;
    font-weight: 700;
  }

  .papersSnowballDot {
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--status-included);
    box-shadow: 0 0 4px var(--status-included);
  }

  .papersSnowballText {
    max-width: 320px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .papersFilterCount {
    color: var(--text-muted);
    font-weight: 500;
  }

  .papersTitleWrap {
    display: flex;
    gap: 6px;
    align-items: flex-start;
  }

  .papersEditBtn {
    flex: 0 0 auto;
    padding: 0 4px;
    margin-top: -2px;
  }

  .papersTitleBtn {
    text-align: left;
  }

  .papersMeta {
    margin: 4px 0 0 30px;
    color: var(--text-muted);
    font-size: 11px;
  }

  .papersStatusCell {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }

  .papersSnowballBtn--active {
    background: var(--green);
    border-color: var(--green);
    color: #fff;
  }

  .papersReviewBadge {
    color: #fff;
  }

  .papersReviewBadge--done {
    background: var(--status-included);
  }

  .papersReviewBadge--paused {
    background: var(--status-pending);
  }

  .papersEmpty {
    padding: 28px;
    text-align: center;
    color: var(--text-muted);
  }

  .papersPaginationBar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 10px 14px;
    margin-top: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    font-size: 12px;
    color: var(--text-muted);
    flex: 0 0 auto;
  }

  .papersPaginationControls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .papersPageSizeLabel {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-right: 6px;
  }

  .papersPageSizeSelect {
    width: auto;
    min-width: 68px;
    padding: 4px 8px;
    font-size: 12px;
  }

  .papersPageIndicator {
    padding: 0 4px;
    color: var(--text);
  }
</style>
