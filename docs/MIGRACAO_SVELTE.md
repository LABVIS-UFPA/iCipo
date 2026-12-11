# 🚀 Migração para Vite + Svelte 5 (iCipó)

Todas as interfaces de usuário da extensão foram migradas para componentes **Svelte 5** com compilação e empacotamento via **Vite**:

- **Projetos** (`ui/projects`): Gerenciador e seletor de projetos RSL.
- **Popup** (`ui/popup`): Menu rápido com métricas e atalhos da extensão.
- **Configurações/Opções** (`ui/options`): Backup (import/export JSON) e monitoramento do servidor WebSocket local.
- **Dashboard** (`ui/dashboard`): Painel principal de análise, fases, categorias e triagem de artigos.

---

## 🛠️ Comandos de Build

Os comandos são multiplataforma (compatíveis com Linux, macOS e Windows):

### 1. Build de todas as telas (Recomendado)
```bash
npm run build
# ou
npm run build:ui
```

### 2. Build individual por tela
```bash
npm run build:projects   # Apenas projetos
npm run build:popup      # Apenas popup
npm run build:options    # Apenas configurações
npm run build:dashboard  # Apenas dashboard
```

### 3. Modo Desenvolvimento
```bash
npm run dev:projects
npm run dev:popup
npm run dev:options
npm run dev:dashboard
```

---

## 🧪 Como testar na extensão do Chrome

1. Instalar dependências (caso ainda não o tenha feito):
   ```bash
   npm install
   ```

2. Gerar o build de todas as interfaces:
   ```bash
   npm run build
   ```

3. Carregar no navegador:
   - Acesse: `chrome://extensions`
   - Ative o **Modo do desenvolvedor** (canto superior direito)
   - Clique em **"Carregar sem compactação"**
   - Selecione a pasta raiz do projeto (`iCipo`)

4. Para testar o servidor local com sincronização:
   ```bash
   npm start
   ```

5. Após alterações no código Svelte/JS:
   ```bash
   npm run build
   ```
   E clique no botão de recarregar (⟳) na página de extensões do Chrome.

---

## Merge da main (dezembro/2026)

A main continuou evoluindo o dashboard e as configurações em JS puro enquanto esta branch migrava para Svelte. Ela foi mesclada aqui, e `ui/dashboard/dashboard.js` e `ui/options/options.js` continuam removidos: tudo que a main fez neles foi portado para os componentes Svelte.

### Onde ficou cada funcionalidade da main

| Funcionalidade (commits da main) | Onde está no Svelte |
| --- | --- |
| Backup só do projeto ativo e restauração de projeto (3d819e7, f06debc) | `ui/options/src/App.svelte` |
| Aba Artigos: coluna Fase, filtros, ações em lote (4737b64, a08efd5, baaf884) | `ui/dashboard/src/views/PapersView.svelte` |
| Edição de metadados e busca por DOI (ea770c5, ed58a7e, d71ba8e) | `components/PaperEditModal.svelte` |
| Snowballing: modais de início e conclusão, revisão por fase (b912329, 66b7bb2, d278f93) | `components/SnowballStartModal.svelte`, `components/SnowballStopModal.svelte`, `stopSnowballAction` no store |
| Critério de exclusão na triagem (2a52593) | `components/PaperBulkCategoryModal.svelte`, `CategoryPanel.svelte` |
| Herança de artigos com revisão dos herdados (ef1fde6, d278f93, 7225973) | `components/InheritanceReviewModal.svelte`, `PhasePanel.svelte` |
| Bloqueio de novas fases e recarga após salvar/excluir fase (faa85cc, 5dfeb6f, 6c3affd) | `views/PhasesView.svelte`, `savePhaseAction`/`deletePhaseAction` no store |
| Destaque por DOI e título nas bases acadêmicas (6630c90, dcb34b4, 7343eda) | `content.js` e `background.js` (fora do Svelte) |

A aba Visão Geral, que tinha saído desta branch, voltou (`views/OverviewView.svelte`). O gráfico de distribuição mostra cada categoria do projeto, como na main, mais uma fatia "Sem categoria" para artigos que não foram classificados em nenhuma fase. Clicar numa métrica ou categoria abre a aba Artigos já filtrada.

### Regras combinadas no merge

- Destaque no navegador: vale a classificação da fase ativa, e categorias desmarcadas na fase ativa não são destacadas, tanto por URL quanto por DOI/título. O mapa `highlightedLinks` aceita o formato antigo (só a cor) e o novo (`{ color, categoryName }`).
- "Remover marcados" tira a classificação do artigo na fase, como nesta branch. Ele não apaga o artigo da base, que era o comportamento da main.
- Fechar o modal "Concluir Snowballing" sem escolher mantém o Snowballing ativo.
- Reclassificar um artigo como incluído ou pendente apaga o critério de exclusão que ele tinha naquela fase.
- O modal de herança usa como origem a última fase do plano, que é de onde o servidor herda.
- A escolha do interruptor "Bloquear novas fases" fica salva no `localStorage`.
- Exclusão sempre pede critério, inclusive ao trocar a categoria pelo modal de edição e ao mover artigos entre categorias.
- Artigo sem classificação em nenhuma fase aparece como "Sem categoria" em todas as telas (gráfico, artigos recentes e aba Artigos).
- Recargas do dashboard: só a recarga mais recente atualiza a tela, e projeto e artigos são publicados juntos. Enquanto uma fase é salva, as recargas disparadas por eventos do `chrome.storage` ficam suspensas e o salvamento faz uma recarga única no fim.