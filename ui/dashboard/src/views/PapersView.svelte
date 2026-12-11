<script>
  // Aba Artigos: acervo do projeto inteiro, com a fase atual como filtro inicial.
  // Comportamento segue o dashboard da main (ui/dashboard/dashboard.js, renderPapersTable).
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
    bulkDeleteMarkedSelectedAction
  } from "../dashboardStore.js";
  import {
    fmtDate,
    hexToRgba,
    getPaperCategoryKey,
    getPaperCategoryForPhase,
    getPaperClassification,
    getPaperCategoryColor,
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

  $: selectedIds = $selectedPaperIdsStore;
  $: selectableIds = rows
    .filter(p => !bulkPhaseLabel || paperBelongsToPhase(p, bulkPhaseLabel))
    .map(p => String(p.id));
  $: selectedVisibleCount = selectableIds.filter(id => selectedIds.has(id)).length;
  $: allChecked = selectableIds.length > 0 && selectedVisibleCount === selectableIds.length;
  $: isIndeterminate = selectedVisibleCount > 0 && !allChecked;

  // Ao entrar na aba, a seleção começa vazia (a main recria a tabela a cada renderização).
  let previousView = $activeViewStore;
  $: {
    if ($activeViewStore === "papers" && previousView !== "papers") {
      selectedPaperIdsStore.set(new Set());
      // O painel de fase usa o mesmo store com o valor extra "inherited", que não
      // existe nesta aba; sem isso a tabela ficaria vazia sem explicação.
      if (!["all", "included", "excluded", "pending"].includes($paperMetricFilterStore)) {
        paperMetricFilterStore.set("all");
      }
    }
    previousView = $activeViewStore;
  }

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
    paperSearchQueryStore.set(event.target.value);
    clearSelection();
  }

  function handleResetFilters() {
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

  function getBulkOutcomeInfo(outcome, selectedCount) {
    const copy = PAPER_BULK_ACTION_COPY[outcome] || PAPER_BULK_ACTION_COPY.pending;
    const allowed = new Set(Array.isArray(bulkPhase?.categories) ? bulkPhase.categories : []);
    const matching = bulkPhase
      ? categories
          .filter(c => allowed.has(c.label))
          .filter(c => normalizeCategoryMetricType(c.metricType, inferMetricTypeFromCategory(c)) === outcome)
      : [];
    const info = {
      label: copy.button,
      disabled: isPhaseLocked || selectedCount === 0,
      unavailable: Boolean(bulkPhase) && matching.length === 0,
      title: ""
    };
    if (!bulkPhase) info.title = "Crie uma fase antes de classificar artigos.";
    else if (isPhaseLocked) info.title = "A fase ativa está concluída. Crie a próxima fase ou reabra a atual antes de alterar a triagem.";
    else if (!selectedCount) info.title = "Selecione pelo menos um artigo.";
    else if (!matching.length) info.title = `A fase ativa não possui uma categoria vinculada ao resultado ${copy.result}.`;
    else if (matching.length === 1) info.title = `${copy.button} usando a categoria “${matching[0].title || matching[0].label}”.`;
    else info.title = `${copy.button}: escolha uma das ${matching.length} categorias compatíveis da fase ativa.`;
    return info;
  }

  $: unmarkTitle = !bulkPhase
    ? "Crie uma fase antes de remover marcações."
    : (isPhaseLocked
      ? "A fase ativa está concluída e não pode ser alterada."
      : (selectedVisibleCount === 0
        ? "Selecione pelo menos um artigo."
        : `Retirar os artigos selecionados da fase “${bulkPhase.title || bulkPhase.label}”, sem classificá-los como excluídos.`));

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
      value={$paperSearchQueryStore}
      on:input={handleSearchInput}
    />

    <div class="paperBulkActions" aria-label="Ações para os artigos selecionados">
      <span class="paperSelectionCount" aria-live="polite">
        {selectedVisibleCount} selecionado{selectedVisibleCount === 1 ? "" : "s"}
      </span>

      <button
        class="btn paperBulkUnmarkBtn"
        type="button"
        disabled={isPhaseLocked || selectedVisibleCount === 0}
        title={unmarkTitle}
        on:click={handleBulkUnmark}
      >
        Remover marcados
      </button>

      <span class="paperBulkDivider" aria-hidden="true"></span>

      {#each BULK_OUTCOMES as outcome (outcome)}
        {@const info = getBulkOutcomeInfo(outcome, selectedVisibleCount)}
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

  <div class="tableWrap u-flex-fill-col u-scroll-y">
    <table class="table" id="papersTable">
      <thead>
        <tr>
          <th style="width:36px">
            <input
              type="checkbox"
              aria-label="Selecionar todos os artigos da fase ativa"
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
        {#each rows as p, index (p.id ?? p.url ?? index)}
          {@const paperId = String(p.id)}
          {@const category = getPaperCategoryForPhase(p, effectivePhase, categories, $highlightedLinksStore, { strict: true })}
          {@const metricType = getPaperMetricTypeForPhase(p, effectivePhase, categories, $highlightedLinksStore)}
          {@const categoryColor = category ? getPaperCategoryColor(p, categories, $highlightedLinksStore) : ""}
          {@const criterion = getCriterionForClassification(
            effectivePhase === "all" ? getPaperClassification(p) : getPaperClassificationForPhase(p, effectivePhase),
            category
          )}
          {@const phaseDisplay = getPaperOriginPhaseTitle(p, phases, activePhaseLabel)}
          {@const belongsToBulkPhase = !bulkPhaseLabel || paperBelongsToPhase(p, bulkPhaseLabel)}
          {@const reviewed = getPaperReviewedForPhase(p, activePhaseLabel)}
          {@const isSnowballActive = $currentSnowballParentIdStore === paperId}
          {@const readOnly = isReadOnlyPaper(p)}
          {@const categoryDisplayLabel = p.autoDuplicate
            ? "Duplicado automático"
            : (category?.title || category?.label || "Sem categoria")}

          <tr class:paperCategoryRow={Boolean(categoryColor)} style={getRowStyle(categoryColor)}>
            <td>
              <input
                type="checkbox"
                class="rowCheck"
                aria-label="Selecionar artigo"
                checked={selectedIds.has(paperId)}
                disabled={!belongsToBulkPhase}
                title={belongsToBulkPhase ? "" : "Artigo de outra fase: disponível apenas para consulta"}
                on:change={(e) => togglePaperSelection(p.id, e.target.checked)}
              />
            </td>

            <td>
              <div class="paperTitleWrap papersTitleWrap">
                <button
                  type="button"
                  class="btn ghost small papersEditBtn"
                  title={readOnly ? "Marcação sem registro de artigo: somente consulta" : "Editar metadados e DOI"}
                  aria-label="Editar artigo"
                  disabled={readOnly}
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
              <div class="papersMeta">{p.authorsRaw || ""} • {fmtDate(p.createdAt)}</div>
            </td>

            <td>
              <input
                class="cellInput"
                value={p.year ?? ""}
                placeholder="—"
                style="width:64px"
                aria-label="Ano"
                disabled={readOnly}
                on:change={(e) => updatePaperFieldAction(p.id, "year", e.target.value)}
              />
            </td>

            <td>
              <span class="paperPhaseBadge" title={phaseDisplay}>{phaseDisplay}</span>
            </td>

            <td>
              <span class="paperCategoryCell">
                <span class="categoryBadge">
                  {#if categoryColor}
                    <span class="paperCategoryMarker" style="background:{categoryColor}" aria-hidden="true"></span>
                  {/if}
                  <span>{categoryDisplayLabel}</span>
                </span>
                <span class="paperOutcomeBadge paperOutcomeBadge--{metricType}">
                  {getPaperMetricLabel(metricType)}
                </span>
                {#if criterion?.title}
                  <small class="paperCriterionCell">{criterion.title}</small>
                {/if}
              </span>
            </td>

            <td>
              <input
                class="cellInput"
                value={Array.isArray(p.tags) ? p.tags.join(";") : ""}
                placeholder="ex: vis;ml"
                aria-label="Tags"
                disabled={readOnly}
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
                  disabled={readOnly}
                  on:click={() => toggleSnowballParentAction(p.id, p.title || "(sem título)")}
                >
                  🔗
                </button>
                {#if isReviewedComplete(reviewed)}
                  <span class="paperPhaseBadge papersReviewBadge papersReviewBadge--done" title="Snowballing / revisão concluída">✔ Revisado</span>
                {:else if reviewed === "paused"}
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
</section>

<style>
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
</style>
