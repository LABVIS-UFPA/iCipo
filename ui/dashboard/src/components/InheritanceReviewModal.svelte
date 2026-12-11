<script>
  // Modal "Herança de artigos" (commits ef1fde6, d278f93 e 7225973 da main).
  // Ao criar uma fase, lista os artigos herdados da fase anterior e deixa o
  // usuário escolher quais chegam à nova fase com o selo "Revisado". A escolha
  // vai ao servidor como `inheritedPaperReviewStatus`. Cancelar (Esc, clique
  // fora ou o botão) não salva a fase.
  import {
    inheritanceReviewModalStore,
    resolveInheritanceReviewModal,
    projectStore
  } from "../dashboardStore.js";
  import { getPaperPhaseDisplay, getPaperAuthorsText } from "../dashboardHelpers.js";

  $: data = $inheritanceReviewModalStore;
  $: isOpen = Boolean(data);
  $: candidates = Array.isArray(data?.candidates) ? data.candidates : [];
  $: phases = Array.isArray($projectStore?.phases) ? $projectStore.phases : [];

  let checked = {};
  let lastData = null;

  // Ao abrir, marca os artigos que já estavam revisados na fase de origem.
  $: if (data && data !== lastData) {
    lastData = data;
    checked = Object.fromEntries(candidates.map(item => [item.id, Boolean(item.reviewed)]));
  }
  $: if (!data) lastData = null;

  $: checkedCount = candidates.filter(item => checked[item.id]).length;
  $: allChecked = candidates.length > 0 && checkedCount === candidates.length;
  $: someChecked = checkedCount > 0 && !allChecked;

  function toggleAll(event) {
    const value = event.target.checked;
    checked = Object.fromEntries(candidates.map(item => [item.id, value]));
  }

  function confirm() {
    const selectedIds = candidates.filter(item => checked[item.id]).map(item => item.id);
    resolveInheritanceReviewModal(selectedIds);
  }

  function cancel() {
    resolveInheritanceReviewModal(null);
  }

  function handleKeydown(event) {
    if (isOpen && event.key === "Escape") cancel();
  }
</script>

<svelte:window on:keydown={handleKeydown} />

{#if isOpen}
  <div
    class="modal inheritanceReviewModal"
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    aria-labelledby="inheritanceReviewedModalTitle"
    aria-describedby="inheritanceReviewedModalDescription"
    on:click|self={cancel}
    on:keydown|self={(e) => { if (e.key === "Escape") cancel(); }}
  >
    <div id="inheritanceReviewedModal" class="modalCard paperBulkCategoryModalCard inheritanceReviewCard">
      <div class="paperBulkCategoryModalHeader">
        <div>
          <div class="paperBulkCategoryModalEyebrow paperBulkCategoryModalEyebrow--included">
            Nova fase{data?.newPhaseTitle ? ` · ${data.newPhaseTitle}` : ''}
          </div>
          <h3 id="inheritanceReviewedModalTitle" class="paperBulkCategoryModalTitle">Herança de artigos</h3>
        </div>
        <button
          id="btnCloseInheritanceModal"
          type="button"
          class="paperBulkCategoryCloseBtn"
          title="Cancelar sem salvar a fase (Esc)"
          on:click={cancel}
        >
          Cancelar
        </button>
      </div>

      <p id="inheritanceReviewedModalDescription" class="paperBulkCategoryModalDescription">
        Os artigos abaixo estão na fase <strong>{data?.sourcePhaseTitle || data?.sourcePhaseLabel}</strong> e vão para a nova fase.
        Marque os que devem chegar lá com o selo <strong>Revisado</strong>. Os desmarcados chegam sem status de revisão.
      </p>

      <div class="tableWrap u-scroll-y inheritanceReviewTableWrap">
        <table class="table inheritanceReviewTable" id="inheritanceModalTable">
          <thead>
            <tr>
              <th class="inheritanceReviewCheckCol">
                <input
                  id="inheritanceCheckAll"
                  type="checkbox"
                  aria-label="Marcar todos como revisados"
                  checked={allChecked}
                  indeterminate={someChecked}
                  on:change={toggleAll}
                />
              </th>
              <th>Título</th>
              <th class="inheritanceReviewStatusCol">Status na nova fase</th>
            </tr>
          </thead>
          <tbody>
            {#each candidates as item (item.id)}
              <tr>
                <td class="inheritanceReviewCheckCol">
                  <input
                    type="checkbox"
                    class="inheritance-paper-check"
                    value={item.id}
                    aria-label="Marcar como revisado"
                    bind:checked={checked[item.id]}
                  />
                </td>
                <td>
                  <div class="inheritanceReviewTitle">{item.paper?.title || item.paper?.url || 'Sem título'}</div>
                  <div class="inheritanceReviewMeta">
                    {#if getPaperAuthorsText(item.paper)}{getPaperAuthorsText(item.paper)} · {/if}Fases: {getPaperPhaseDisplay(item.paper, phases)}
                  </div>
                </td>
                <td class="inheritanceReviewStatusCol">
                  {#if checked[item.id]}
                    <span class="phaseArchiveReviewBadge phaseArchiveReviewBadge--reviewed">Revisado</span>
                  {:else}
                    <span class="phaseArchiveReviewBadge phaseArchiveReviewBadge--notReviewed">Sem status</span>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      <div class="inheritanceReviewActions">
        <span class="inheritanceReviewCount">{checkedCount} de {candidates.length} marcado{candidates.length === 1 ? '' : 's'} como revisado{candidates.length === 1 ? '' : 's'}</span>
        <button id="btnConfirmInheritanceModal" type="button" class="btn snowballModalBtn snowballModalBtn--good" on:click={confirm}>
          Salvar fase
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .inheritanceReviewCard {
    max-width: 680px;
    display: flex;
    flex-direction: column;
    max-height: 85vh;
  }
  .inheritanceReviewTableWrap {
    flex: 1 1 auto;
    min-height: 0;
    max-height: 46vh;
    margin-bottom: 16px;
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .inheritanceReviewTable {
    width: 100%;
  }
  .inheritanceReviewCheckCol {
    width: 40px;
    text-align: center;
  }
  .inheritanceReviewStatusCol {
    width: 150px;
  }
  .inheritanceReviewTitle {
    font-weight: 650;
    line-height: 1.3;
    color: var(--text-primary);
  }
  .inheritanceReviewMeta {
    margin-top: 4px;
    font-size: 12px;
    color: var(--text-muted);
  }
  .inheritanceReviewActions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-shrink: 0;
  }
  .inheritanceReviewCount {
    font-size: 12px;
    color: var(--text-muted);
  }
</style>
