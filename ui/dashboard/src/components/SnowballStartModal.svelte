<script>
  // Modal "Iniciar Snowballing?" (commit 66b7bb2 da main): aparece quando o artigo
  // escolhido foi incluído na própria fase ativa.
  import { snowballModalStore, resolveSnowballModal } from "../dashboardStore.js";

  $: data = $snowballModalStore;
  $: isOpen = data?.mode === "start";

  let proceedButton;
  $: if (isOpen && proceedButton) proceedButton.focus();

  function handleKeydown(event) {
    if (isOpen && event.key === "Escape") resolveSnowballModal(null);
  }
</script>

<svelte:window on:keydown={handleKeydown} />

{#if isOpen}
  <div
    class="modal snowballModal"
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    aria-labelledby="snowballStartModalTitle"
    aria-describedby="snowballStartModalDescription"
    on:click|self={() => resolveSnowballModal(null)}
    on:keydown|self={(e) => { if (e.key === "Escape") resolveSnowballModal(null); }}
  >
    <div class="modalCard paperBulkCategoryModalCard snowballModalCard">
      <div class="paperBulkCategoryModalEyebrow paperBulkCategoryModalEyebrow--included">Snowballing</div>
      <h3 id="snowballStartModalTitle" class="paperBulkCategoryModalTitle">Iniciar Snowballing?</h3>

      <p id="snowballStartModalDescription" class="snowballModalText">
        Este artigo foi incluído na fase atual. Deseja iniciar o Snowballing a partir dele?
      </p>
      {#if data?.paperTitle}
        <p class="snowballModalPaper" title={data.paperTitle}>{data.paperTitle}</p>
      {/if}

      <div class="snowballModalActions">
        <button type="button" class="btn ghost snowballModalBtn" on:click={() => resolveSnowballModal(null)}>
          Cancelar
        </button>
        <button
          type="button"
          class="btn snowballModalBtn snowballModalBtn--good"
          bind:this={proceedButton}
          on:click={() => resolveSnowballModal("proceed")}
        >
          Prosseguir
        </button>
      </div>
    </div>
  </div>
{/if}
