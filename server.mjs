import { WebSocketServer } from "ws";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { storage } from "./infrastructure/storage.mjs";
import { Project } from "./core/entities.mjs";
import console from "console";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 8080;
const wss = new WebSocketServer({ port: PORT });

console.log(`✅ WebSocket rodando em ws://localhost:${PORT}`);

// Initialize storage with Node.js base directory
const baseDir = path.join(__dirname, "user_data");
await storage.init(baseDir);

wss.on("connection", (ws) => {
  console.log("🔌 Cliente conectou!");

  // mensagem inicial
  ws.send(JSON.stringify({ act: "connected", status: "ok", message: "Connection established" }));

  // recebe mensagens do client (espera JSON com um atributo principal: "act")
  ws.on("message", async (msg) => {
    const text = msg.toString();

    let payload;
    try {
      payload = JSON.parse(text);
    } catch (err) {
      ws.send(JSON.stringify({ act: "error", status: "error", message: "Invalid JSON" }));
      return;
    }

    const act = payload.act;
    const requestId = payload.requestId || null;
    console.log(`📩 Recebido: ${act || "(sem act)"} (${text.length} B)`);
    if (!act) {
      ws.send(JSON.stringify({ act: "error", requestId, status: "error", message: "Missing act attribute" }));
      return;
    }

    if(messageHandler[act] instanceof Function) {
      try {
        const response = await messageHandler[act](payload.payload);
        if (response) {
          const out = JSON.stringify({ act, requestId, status: "ok", payload: response });
          console.log(`📤 Enviando resposta: ${act} [${response.status || "ok"}] (${out.length} B)`);
          ws.send(out);
        }else{ 
          ws.send(JSON.stringify({ act, requestId, status: "error", message: "No response from server" }));
        }
      } catch (error) {
        console.error(`❌ Falha ao executar a ação ${act}:`, error);
        ws.send(JSON.stringify({
          act,
          requestId,
          status: "error",
          message: error?.message || String(error),
        }));
      }
    }else{
      ws.send(JSON.stringify({ act: "unknown", requestId, status: "error", message: "Unknown act" }));
      console.warn(`⚠️ Ação desconhecida recebida: ${act}`);
    }
    
  });

  ws.on("close", () => {
    console.log("❌ Cliente desconectou.");
  });
});

function verifyProjectID(payload) {
  if (!payload || !payload.projectID){
    return { status: "error", message: "Missing project ID. Please provide an ID with variable 'projectID'." };
  }else if(!/^[a-zA-Z0-9._-]+$/.test(payload.projectID)){
    return { status: "error", message: "Invalid project ID. Use only letters, numbers, dots, underscores, and hyphens." };
  }else{
    payload.projectID = payload.projectID.trim();
    if (payload.projectID.length === 0){
      return { status: "error", message: "Project ID cannot be empty." };
    }
  }
}

const messageHandler = {
  "open_project": async (payload) => {
    // Set the project as active in the Node storage strategy (keep in memory)
    return verifyProjectID(payload) || await storage.openProject(payload.projectID);
  },
  "get_active_project": async () => {
    return await storage.getActiveProject();
  },
  "export_active_project": async () => {
    return await storage.exportActiveProject();
  },
  "import_project_backup": async (payload) => {
    return await storage.importProjectBackup(payload?.backup);
  },
  "save_project": async (payload) => {
    payload.projectID = payload.data.id;
    return verifyProjectID(payload) || await storage.saveProject(payload.data);
  },
  "load_project": async (payload) => {
    return verifyProjectID(payload) || await storage.loadProject(payload.projectID);
  },
  "list_projects": async () => {
    return await storage.listProjects();
  },
  "delete_project": async (payload) => {
    return verifyProjectID(payload) || await storage.deleteProject(payload.projectID);
  },
  "archive_project": async (payload) => {
    return verifyProjectID(payload) || await storage.archiveProject(payload.projectID);
  },
  "save_paper": async (payload) => {
    return await storage.savePaper(payload.data);
  },
  "save_papers": async (payload) => {
    return await storage.savePapers(payload?.papers || []);
  },
  "load_paper": async (payload) => {
    return await storage.loadPaper(payload.paperId);
  },
  "delete_paper": async (payload) => {
    return await storage.deletePaper(payload.paperId);
  },
  "list_papers": async () => {
    return await storage.listPapers();
  },
 
  "storage_get": async (payload) => {
    const result = await storage.get(payload.keys);
    return { status: "ok", data: result };
  },
  "storage_set": async (payload) => {
    return await storage.set(payload.items);
  },
  "get_all_highlights": async (payload) => {
    return await storage.getAllHighlightedLinksForActiveProject(payload || {});
  },
  "save_phase": async (payload) => {
    console.log("🧭 save_phase recebido:", payload);
    return verifyProjectID(payload) || await storage.savePhase(payload.projectID, payload.data);
  },
  "update_phase": async (payload) => {
    console.log("🧭 update_phase recebido:", payload);
    return verifyProjectID(payload) || await storage.updatePhase(payload.projectID, payload.phaseLabel, payload.data);
  },
  "delete_phase": async (payload) => {
    console.log("🧭 delete_phase recebido:", payload);
    return verifyProjectID(payload) || await storage.deletePhase(payload.projectID, payload.phaseLabel);
  },
  "reorder_phases": async (payload) => {
    console.log("🧭 reorder_phases recebido:", payload);
    return verifyProjectID(payload) || await storage.reorderPhases(payload.projectID, payload.orderedLabels);
  },
  "set_active_phase": async (payload) => {
    console.log("🟢 set_active_phase recebido:", payload);
    return verifyProjectID(payload) || await storage.setActivePhase(payload.projectID, payload.phaseLabel);
  },
};

function verifyNameSanitized(projectName) {
  if (!projectName || !/^[a-zA-Z0-9._-]+$/.test(projectName)) {
    return { status: "error", message: "Invalid project name. Use only letters, numbers, dots, underscores, and hyphens." };
  }
}