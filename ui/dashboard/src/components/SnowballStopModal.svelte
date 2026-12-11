<script>
  // Modal "Concluir Snowballing?" (commit b912329 da main): ao parar o Snowballing,
  // o usuário escolhe pausar ou finalizar. A escolha vira `reviewed` ("paused" ou
  // "completed") na classificação da fase ativa (d278f93). Fechar sem escolher
  // (Esc, clique fora ou ✕) mantém o Snowballing ativo.
  import { snowballModalStore, resolveSnowballModal, projectStore } from "../dashboardStore.js";

  $: data = $snowballModalStore;
  $: isOpen = data?.mode === "stop";
  $: phase = (Array.isArray($projectStore?.phases) ? $projectStore.phases : [])
    .find(p => p?.label === data?.phaseLabel) || null;
  $: phaseName = phase?.title || phase?.label || data?.phaseLabel || "";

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
    aria-labelledby="snowballStopModalTitle"
    aria-describedby="snowballStopModalDescription"
    on:click|self={() => resolveSnowballModal(null)}
    on:keydown|self={(e) => { if (e.key === "Escape") resolveSnowballModal(null); }}
  >
    <div class="modalCard paperBulkCategoryModalCard snowballModalCard">
      <div class="paperBulkCategoryModalHeader snowballModalHeader">
        <div>
          <div class="paperBulkCategoryModalEyebrow paperBulkCategoryModalEyebrow--included">Snowballing</div>
          <h3 id="snowballStopModalTitle" class="paperBulkCategoryModalTitle">Concluir Snowballing?</h3>
        </div>
        <button
          type="button"
          class="paperBulkCategoryCloseBtn"
          title="Voltar sem parar o Snowballing (Esc)"
          aria-label="Voltar sem parar o Snowballing"
          on:click={() => resolveSnowballModal(null)}
        >
          ✕
        </button>
      </div>

      <p id="snowballStopModalDescription" class="snowballModalText">
        Você finalizou a busca reversa a partir deste artigo ou deseja apenas pausar?
      </p>
      {#if data?.paperTitle}
        <p class="snowballModalPaper" title={data.paperTitle}>{data.paperTitle}</p>
      {/if}
      {#if phaseName}
        <p class="snowballModalHint">O status fica gravado na fase <strong>{phaseName}</strong>.</p>
      {/if}

      <div class="snowballModalActions">
        <button type="button" class="btn ghost snowballModalBtn" on:click={() => resolveSnowballModal("paused")}>
          Apenas pausar
        </button>
        <button
          type="button"
          class="btn snowballModalBtn snowballModalBtn--good"
          on:click={() => resolveSnowballModal("completed")}
        >
          ✔ Finalizar artigo
        </button>
      </div>
    </div>
  </div>
{/if}
