<script>
  import {
    isPaperEditModalOpenStore,
    paperEditModalPaperStore,
    closePaperEditModal,
    savePaperEditAction,
    enrichPaperMetadataFromDoiAction,
    changePaperCategoryFromEditAction,
    getTriagePhase,
    projectStore,
    highlightedLinksStore
  } from "../dashboardStore.js";
  import {
    getPaperCategoryForPhase,
    getPaperClassificationForPhase,
    isPaperLockedInActivePhase,
    paperBelongsToPhase,
    PAPER_METRIC_LABELS,
    normalizeCategoryMetricType,
    inferMetricTypeFromCategory
  } from "../dashboardHelpers.js";

  const ENRICHMENT_SOURCE_LABELS = {
    openalex: "OpenAlex",
    semanticscholar: "Semantic Scholar",
    crossref: "CrossRef"
  };

  $: isOpen = $isPaperEditModalOpenStore;
  $: paper = $paperEditModalPaperStore;

  let loadedPaperId = null;
  let title = "";
  let authorsRaw = "";
  let year = "";
  let citationsCount = "";
  let doi = "";
  let snippet = "";
  let rawJson = "";
  let enrichBusy = false;
  let enrichMessage = "";
  let enrichTone = "";
  let saving = false;
  let categoryLabel = "";
  let initialCategoryLabel = "";

  // Preenche o formulário uma vez por artigo aberto (recarregamentos do store não apagam a edição).
  $: if (isOpen && paper && loadedPaperId !== String(paper.id)) {
    fillForm(paper);
  }
  $: if (!isOpen) loadedPaperId = null;

  // --- Categoria na fase de triagem (seletor #editPaperCategory da main) ---
  $: triagePhase = getTriagePhase($projectStore);
  $: projectCategories = Array.isArray($projectStore?.categories) ? $projectStore.categories : [];
  $: phaseCategoryOptions = (() => {
    const allowed = new Set(Array.isArray(triagePhase?.categories) ? triagePhase.categories : []);
    return projectCategories.filter(c => allowed.has(c.label));
  })();
  $: categoryLocked = Boolean(paper && triagePhase && isPaperLockedInActivePhase(paper, triagePhase.label));
  $: paperInTriagePhase = Boolean(paper && triagePhase && paperBelongsToPhase(paper, triagePhase.label));
  $: hasPhaseClassification = Boolean(paper && triagePhase && getPaperClassificationForPhase(paper, triagePhase.label));
  $: categoryDisabled = !triagePhase || categoryLocked || !paperInTriagePhase;
  $: categoryHint = !triagePhase
    ? "Não há fase aberta: a categoria não pode ser trocada agora."
    : categoryLocked
      ? "Artigo herdado de fase anterior: a categoria nesta fase é validada e não pode ser trocada."
      : !paperInTriagePhase
        ? "Artigo de outra fase: disponível apenas para consulta na fase atual."
        : selectedCategoryIsExclusion && categoryLabel !== initialCategoryLabel
          ? "Ao salvar, você escolhe o critério de exclusão."
          : categoryLabel === "" && initialCategoryLabel !== ""
            ? "Ao salvar, o artigo é retirado desta fase (com confirmação)."
            : "A troca vale só para esta fase e entra no histórico do artigo.";
  $: selectedCategory = projectCategories.find(c => c.label === categoryLabel) || null;
  $: selectedCategoryIsExclusion = Boolean(selectedCategory)
    && normalizeCategoryMetricType(selectedCategory.metricType, inferMetricTypeFromCategory(selectedCategory)) === "excluded";
  // A categoria atual pode ter sido desvinculada da fase depois da triagem: ela
  // continua aparecendo para o seletor mostrar o valor certo.
  $: currentCategoryMissing = Boolean(initialCategoryLabel)
    && !phaseCategoryOptions.some(c => c.label === initialCategoryLabel);
  $: currentCategoryObj = projectCategories.find(c => c.label === initialCategoryLabel) || null;

  function categoryOptionText(category) {
    const metricType = normalizeCategoryMetricType(category.metricType, inferMetricTypeFromCategory(category));
    return `${category.title || category.label} (${PAPER_METRIC_LABELS[metricType] || "Pendentes"})`;
  }

  $: enrichmentSourceLabel = paper?.enrichmentSource
    ? (ENRICHMENT_SOURCE_LABELS[paper.enrichmentSource] || paper.enrichmentSource)
    : "";

  function fillForm(p) {
    loadedPaperId = String(p.id);
    title = p.title || "";
    authorsRaw = Array.isArray(p.authors) && p.authors.length > 0
      ? p.authors.map(a => (typeof a === "string" ? a : (a?.name || ""))).filter(Boolean).join(", ")
      : (p.authorsRaw || "");
    year = p.year ?? "";
    citationsCount = p.citationsCount ?? "";
    doi = p.doi || "";
    snippet = p.snippet || "";
    const phase = getTriagePhase();
    const current = phase
      ? getPaperCategoryForPhase(p, phase.label, Array.isArray($projectStore?.categories) ? $projectStore.categories : [], $highlightedLinksStore)
      : null;
    initialCategoryLabel = current?.label || "";
    categoryLabel = initialCategoryLabel;
    rawJson = JSON.stringify(typeof p.toJSON === "function" ? p.toJSON() : { ...p }, null, 2);
    enrichMessage = "";
    enrichTone = "";
    enrichBusy = false;
    saving = false;
  }

  async function handleEnrich() {
    if (enrichBusy) return;
    enrichBusy = true;
    enrichMessage = "";
    const result = await enrichPaperMetadataFromDoiAction({ doi, title, year });
    if (result.ok && result.enriched) {
      const enriched = result.enriched;
      if (enriched.title) title = enriched.title;
      if (enriched.authorsRaw) authorsRaw = enriched.authorsRaw;
      if (enriched.year) year = enriched.year;
      if (enriched.citationsCount) citationsCount = enriched.citationsCount;
    }
    enrichMessage = result.message;
    enrichTone = result.ok ? "success" : "error";
    enrichBusy = false;
  }

  async function handleSave() {
    if (!paper || saving) return;
    saving = true;
    const paperRef = paper;
    const nextCategory = categoryLabel;
    const categoryChanged = !categoryDisabled && nextCategory !== initialCategoryLabel;
    const ok = await savePaperEditAction(paper.id, { title, authorsRaw, year, doi, snippet, citationsCount });
    if (!ok) {
      saving = false;
      return;
    }
    // Metadados salvos; a troca de categoria segue pelo fluxo da triagem.
    if (categoryChanged) await changePaperCategoryFromEditAction(paperRef, nextCategory);
  }

  function handleKeydown(event) {
    if (event.key === "Escape" && isOpen) closePaperEditModal();
  }
</script>

<svelte:window on:keydown={handleKeydown} />

{#if isOpen && paper}
  <div
    class="modal"
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    aria-labelledby="paperEditModalTitle"
    on:click|self={closePaperEditModal}
    on:keydown|self={(e) => { if (e.key === "Escape") closePaperEditModal(); }}
  >
    <div class="modalCard paperBulkCategoryModalCard paperEditCard">
      <div class="paperBulkCategoryModalHeader">
        <div>
          <div class="paperBulkCategoryModalEyebrow">Metadados do artigo</div>
          <h3 id="paperEditModalTitle" class="paperBulkCategoryModalTitle">Editar artigo</h3>
        </div>
        <button
          class="paperBulkCategoryCloseBtn"
          type="button"
          title="Cancelar (Esc)"
          on:click={closePaperEditModal}
        >
          Cancelar
        </button>
      </div>

      <form class="paperEditForm u-scroll-y" on:submit|preventDefault={handleSave}>
        <label for="editPaperTitle">Título</label>
        <input id="editPaperTitle" class="input" bind:value={title} />

        <label for="editPaperAuthors">Autores (separados por vírgula)</label>
        <input id="editPaperAuthors" class="input" bind:value={authorsRaw} />

        <div class="paperEditRow">
          <div>
            <label for="editPaperYear">Ano</label>
            <input id="editPaperYear" type="number" class="input" bind:value={year} />
          </div>
          <div>
            <label for="editPaperCitations">Citações</label>
            <input id="editPaperCitations" type="number" class="input" bind:value={citationsCount} />
          </div>
        </div>

        <label for="editPaperDoi">DOI</label>
        <div class="paperEditDoiRow">
          <input id="editPaperDoi" class="input" placeholder="ex: 10.1109/TPAMI.2022.123456" bind:value={doi} />
          <button
            type="button"
            class="btn"
            disabled={enrichBusy || !doi.trim()}
            title="Buscar metadados pelo DOI (OpenAlex, Semantic Scholar, CrossRef)"
            on:click={handleEnrich}
          >
            {enrichBusy ? "Buscando…" : "Atualizar pelo DOI"}
          </button>
        </div>
        {#if enrichMessage}
          <p class="paperEditStatus paperEditStatus--{enrichTone}" role="status" aria-live="polite">{enrichMessage}</p>
        {/if}

        <label for="editPaperSnippet">Resumo</label>
        <textarea id="editPaperSnippet" class="input" rows="3" bind:value={snippet}></textarea>

        {#if enrichmentSourceLabel}
          <p class="paperEditSource"><strong>Fonte de enriquecimento:</strong> {enrichmentSourceLabel}</p>
        {/if}

        <label for="editPaperCategory">
          Categoria{triagePhase ? ` na fase “${triagePhase.title || triagePhase.label}”` : ""}
        </label>
        <select
          id="editPaperCategory"
          class="input select"
          bind:value={categoryLabel}
          disabled={categoryDisabled}
        >
          <option value="">
            {hasPhaseClassification ? "Sem categoria (retirar da fase)" : "Sem categoria"}
          </option>
          {#if currentCategoryMissing && currentCategoryObj}
            <option value={currentCategoryObj.label} disabled>{categoryOptionText(currentCategoryObj)} · fora da fase</option>
          {/if}
          {#each phaseCategoryOptions as category (category.label)}
            <option value={category.label}>{categoryOptionText(category)}</option>
          {/each}
        </select>
        <small class="paperEditHint" class:paperEditHint--warn={categoryDisabled}>{categoryHint}</small>

        <details class="paperEditRaw">
          <summary>Ver todos os dados internos (avançado)</summary>
          <textarea class="input" readonly rows="8" value={rawJson}></textarea>
        </details>

        <div class="paperEditActions">
          <button type="button" class="btn ghost" on:click={closePaperEditModal}>Cancelar</button>
          <button type="submit" class="btn paperEditSaveBtn" disabled={saving}>
            {saving ? "Salvando…" : "Salvar alterações"}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}

<style>
  .paperEditCard {
    max-width: 520px;
    display: flex;
    flex-direction: column;
    max-height: 85vh;
  }

  .paperEditForm {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 14px;
    min-height: 0;
  }

  .paperEditForm label {
    font-size: 12px;
    font-weight: 700;
    color: var(--text-secondary);
    margin-top: 6px;
  }

  .paperEditForm .input {
    width: 100%;
  }

  .paperEditForm textarea {
    resize: vertical;
    font-family: inherit;
  }

  .paperEditRow {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  .paperEditRow > div {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .paperEditDoiRow {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .paperEditDoiRow .input {
    flex: 1 1 auto;
  }

  .paperEditDoiRow .btn {
    white-space: nowrap;
  }

  .paperEditStatus {
    margin: 0;
    font-size: 12px;
  }

  .paperEditStatus--success {
    color: var(--status-included-text);
  }

  .paperEditStatus--error {
    color: var(--status-excluded-text);
  }

  .paperEditSource {
    margin: 6px 0 0;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    background: var(--surface-muted);
    color: var(--text-muted);
    font-size: 12px;
  }

  .paperEditHint {
    color: var(--text-muted);
    font-size: 11px;
    line-height: 1.4;
  }

  .paperEditHint--warn {
    color: var(--status-excluded-text);
  }

  .paperEditRaw {
    margin-top: 8px;
    font-size: 12px;
  }

  .paperEditRaw summary {
    cursor: pointer;
    font-weight: 700;
    color: var(--text-muted);
  }

  .paperEditRaw textarea {
    margin-top: 8px;
    font-family: var(--font-mono);
    font-size: 11px;
    background: var(--surface-soft);
  }

  .paperEditActions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 14px;
  }

  .paperEditSaveBtn {
    background: var(--green);
    border-color: var(--green);
    color: #fff;
  }

  .paperEditSaveBtn:hover:not(:disabled) {
    background: var(--green-dark);
    border-color: var(--green-dark);
  }
</style>
