<script>
  import {
    isBulkCategoryModalOpenStore,
    bulkCategoryModalStore,
    closePaperBulkCategoryModal,
    applyPaperBulkCategoryAction,
    confirmPaperExclusionAction,
    projectStore
  } from "../dashboardStore.js";
  import {
    PAPER_BULK_ACTION_COPY,
    normalizeHexColor,
    getExclusionCriteriaOptions
  } from "../dashboardHelpers.js";

  const NEW_CRITERION = "__new__";

  $: isOpen = $isBulkCategoryModalOpenStore;
  $: data = $bulkCategoryModalStore;
  $: outcome = data?.outcome || "pending";
  $: categories = Array.isArray(data?.categories) ? data.categories : [];
  $: selectedCount = data?.selectedCount || 0;
  $: copy = PAPER_BULK_ACTION_COPY[outcome] || PAPER_BULK_ACTION_COPY.pending;
  $: isExclusion = outcome === "excluded";

  // --- Critério de exclusão (commit 2a52593 da main) ---
  let exclusionCategoryLabel = "";
  let exclusionCriterionId = "";
  let newCriterionTitle = "";
  let exclusionError = "";
  let exclusionField = "";
  let isConfirming = false;
  let lastModalData = null;

  // Reinicia o formulário a cada abertura do modal.
  $: if (isOpen && data && data !== lastModalData) {
    lastModalData = data;
    exclusionCategoryLabel = categories[0]?.label || "";
    exclusionCriterionId = "";
    newCriterionTitle = "";
    exclusionError = "";
    exclusionField = "";
    isConfirming = false;
  }
  $: if (!isOpen) lastModalData = null;

  // Usa a versão do projeto (que pode ter ganhado critérios novos) quando existir.
  $: exclusionCategory = (Array.isArray($projectStore?.categories) ? $projectStore.categories : [])
    .find(item => item.label === exclusionCategoryLabel)
    || categories.find(item => item.label === exclusionCategoryLabel)
    || null;
  $: criterionOptions = getExclusionCriteriaOptions(exclusionCategory);
  // Sem critério escolhido: seleciona o primeiro ou abre a criação de um novo.
  $: if (isExclusion && exclusionCategory && (!exclusionCriterionId
      || (exclusionCriterionId !== NEW_CRITERION && !criterionOptions.some(item => item.id === exclusionCriterionId)))) {
    exclusionCriterionId = criterionOptions[0]?.id || NEW_CRITERION;
  }
  $: creatingCriterion = exclusionCriterionId === NEW_CRITERION;

  function handleCategoryChange() {
    exclusionCriterionId = "";
    exclusionError = "";
    exclusionField = "";
  }

  async function handleConfirmExclusion() {
    if (isConfirming) return;
    exclusionError = "";
    exclusionField = "";
    isConfirming = true;
    try {
      const result = await confirmPaperExclusionAction({
        categoryLabel: exclusionCategoryLabel,
        criterionId: exclusionCriterionId,
        newCriterionTitle: creatingCriterion ? newCriterionTitle : "",
        targetPhaseLabel: data?.targetPhaseLabel || null
      });
      if (result && !result.ok) {
        exclusionError = result.message || "Não foi possível excluir os artigos.";
        exclusionField = result.field || "";
      }
    } finally {
      isConfirming = false;
    }
  }

  function handleNewCriterionKeydown(event) {
    if (event.key === "Enter") {
      event.preventDefault();
      handleConfirmExclusion();
    }
  }

  function handleKeydown(event) {
    if (event.key === "Escape" && isOpen) {
      closePaperBulkCategoryModal();
    }
  }
</script>

<svelte:window on:keydown={handleKeydown} />

{#if isOpen}
  <div
    class="modal"
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    aria-labelledby="paperBulkCategoryModalTitle"
    aria-describedby="paperBulkCategoryModalDescription"
    on:click|self={closePaperBulkCategoryModal}
    on:keydown|self={(e) => { if (e.key === 'Escape') closePaperBulkCategoryModal(); }}
  >
    <div class="modalCard paperBulkCategoryModalCard">
      <div class="paperBulkCategoryModalHeader">
        <div>
          <div
            id="paperBulkCategoryModalEyebrow"
            class="paperBulkCategoryModalEyebrow paperBulkCategoryModalEyebrow--{outcome}"
          >
            {selectedCount === 1 ? 'Classificação de Artigo' : 'Classificação em Lote'} · {copy.result}
          </div>
          <h3
            id="paperBulkCategoryModalTitle"
            class="paperBulkCategoryModalTitle"
          >
            {isExclusion ? 'Escolha a categoria e o critério de exclusão' : 'Escolha a categoria que será aplicada'}
          </h3>
        </div>
        <button
          class="paperBulkCategoryCloseBtn"
          type="button"
          on:click={closePaperBulkCategoryModal}
          title="Fechar janela (Esc)"
        >
          ✕ Fechar
        </button>
      </div>

      <div
        id="paperBulkCategoryModalDescription"
        class="paperBulkCategoryModalDescription"
      >
        {#if selectedCount === 1}
          <strong>1 artigo</strong> será classificado como <strong>{copy.result.toLowerCase()}</strong>.
        {:else}
          <strong>{selectedCount} artigos</strong> serão classificados como <strong>{copy.result.toLowerCase()}</strong>.
        {/if}
        {#if isExclusion}
          O critério escolhido fica gravado na decisão de cada artigo nesta fase, junto com a categoria.
        {:else}
          A categoria escolhida será gravada na fase ativa e alimentará a contagem e relatórios do estudo.
        {/if}
      </div>

      {#if isExclusion}
        <form
          id="paperExclusionCriteriaFields"
          class="paperExclusionCriteriaFields"
          on:submit|preventDefault={handleConfirmExclusion}
        >
          <label for="paperExclusionCategorySelect">Categoria</label>
          <select
            id="paperExclusionCategorySelect"
            class="input select"
            bind:value={exclusionCategoryLabel}
            on:change={handleCategoryChange}
          >
            {#each categories as category (category.label)}
              <option value={category.label}>{category.title || category.label}</option>
            {/each}
          </select>

          <label for="paperExclusionCriterionSelect">Critério</label>
          <select
            id="paperExclusionCriterionSelect"
            class="input select"
            class:fieldInvalid={exclusionField === 'criterion'}
            bind:value={exclusionCriterionId}
            on:change={() => { exclusionError = ''; exclusionField = ''; }}
          >
            {#each criterionOptions as option (option.id)}
              <option value={option.id}>{option.title}</option>
            {/each}
            <option value={NEW_CRITERION}>+ Criar novo critério</option>
          </select>

          {#if creatingCriterion}
            <div id="paperExclusionNewCriterionFields" class="paperExclusionNewCriterionFields">
              <label for="paperExclusionNewCriterion">Nome do novo critério</label>
              <input
                id="paperExclusionNewCriterion"
                class="input"
                class:fieldInvalid={exclusionField === 'newCriterion'}
                placeholder="Ex.: Não apresenta testes de utilizador"
                bind:value={newCriterionTitle}
                on:keydown={handleNewCriterionKeydown}
              />
              <small class="paperExclusionHint">O critério novo é salvo na categoria “{exclusionCategory?.title || exclusionCategoryLabel}” e fica disponível nas próximas exclusões.</small>
            </div>
          {/if}

          {#if exclusionError}
            <div class="fieldError visible" role="alert">{exclusionError}</div>
          {/if}

          <button
            id={creatingCriterion ? 'btnSavePaperExclusionCriterion' : 'btnConfirmPaperExclusion'}
            type="submit"
            class="btn paperExclusionConfirm"
            disabled={isConfirming}
          >
            {#if isConfirming}
              Excluindo…
            {:else if creatingCriterion}
              Salvar e excluir {selectedCount === 1 ? 'artigo' : 'artigos'}
            {:else}
              Confirmar exclusão
            {/if}
          </button>
        </form>
      {:else}
      <div
        class="paperBulkCategoryOptions"
      >
        {#each categories as category (category.label)}
          {@const catColor = normalizeHexColor(category.color, '#2563eb')}
          <button
            type="button"
            class="paperBulkCategoryOption"
            style="--option-color: {catColor};"
            on:click={() => applyPaperBulkCategoryAction(category, outcome, data?.targetPhaseLabel)}
          >
            <i
              class="paperBulkCategoryOptionColor"
              style="background-color: {catColor};"
            ></i>
            <span class="paperBulkCategoryOptionText">
              <strong>{category.title || category.label}</strong>
              {#if category.description}
                <small>{category.description}</small>
              {/if}
            </span>
            <span
              class="paperBulkCategoryOptionOutcome paperBulkCategoryOptionOutcome--{outcome}"
            >
              {#if outcome === 'included'}✓ {copy.result}
              {:else if outcome === 'excluded'}× {copy.result}
              {:else}⏳ {copy.result}{/if}
            </span>
          </button>
        {/each}
      </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* A CSS da main foi pensada para o modal escuro; aqui o modal é claro. */
  .paperExclusionCriteriaFields label {
    color: var(--text-secondary);
  }
  .paperExclusionCriteriaFields :global(.paperExclusionNewCriterionFields) {
    border-color: var(--blue-border);
    background: var(--blue-light);
  }
  .paperExclusionHint {
    color: var(--text-muted);
    font-size: 11px;
    line-height: 1.4;
  }
  .paperExclusionConfirm {
    border-color: var(--red-border);
    background: var(--red-light);
    color: var(--red-dark);
    font-weight: 750;
  }
  .paperExclusionConfirm:hover:not(:disabled) {
    background: var(--red);
    border-color: var(--red);
    color: #fff;
  }
  .fieldInvalid {
    border-color: var(--red) !important;
  }
</style>
