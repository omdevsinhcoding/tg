import express from "express";
import path from "path";
import cors from "cors";
import bodyParser from "body-parser";
import { createServer as createViteServer } from "vite";
import fs from "fs";
import { Pool } from "pg";

import { Api, TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";
import { computeCheck } from "telegram/Password";
import { HTMLParser } from "telegram/extensions/html";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || "postgresql://neondb_owner:npg_rUl1vN5AZnzC@ep-old-tree-ao7dzchx-pooler.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
  ssl: { rejectUnauthorized: false }
});

// Helper for PostgreSQL
const dbAll = async (sql: string, params: any[] = []) => {
    const res = await pool.query(sql, params);
    return res.rows;
};
const dbRun = async (sql: string, params: any[] = []) => {
    await pool.query(sql, params);
};

async function initDb() {
  await dbRun(`CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    name TEXT,
    "apiId" TEXT,
    "apiHash" TEXT,
    "sessionString" TEXT
  )`);
  
  await dbRun(`CREATE TABLE IF NOT EXISTS aliases (
    lookup TEXT PRIMARY KEY,
    ref TEXT,
    title TEXT
  )`);
}
initDb().catch(console.error);

interface AuthSession {
  client: TelegramClient;
  apiId: number;
  apiHash: string;
}

const authSessions = new Map<string, AuthSession>();

async function loadAliases() {
  const rows = await dbAll("SELECT * FROM aliases");
  const aliases: Record<string, any> = {};
  for (const row of rows) {
    aliases[row.lookup] = row;
  }
  return aliases;
}

async function saveAlias(lookup: string, ref: string, title: string) {
  await dbRun(`
    INSERT INTO aliases (lookup, ref, title) 
    VALUES ($1, $2, $3) 
    ON CONFLICT (lookup) 
    DO UPDATE SET ref = EXCLUDED.ref, title = EXCLUDED.title
  `, [lookup, ref, title]);
}

function normName(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\w\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function startServer() {
  const app = express();
  const PORT = process.env.PORT || 3000;
  const HOST = process.env.HOST || process.env.IP || "0.0.0.0";

  app.use(cors());
  app.use(bodyParser.json());

  // API Routes
  
  app.get("/api/aliases", async (req, res) => {
    try {
      res.json(await loadAliases());
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/sessions", async (req, res) => {
    try {
      const rows = await dbAll('SELECT id, name, "apiId", "apiHash", "sessionString" FROM sessions');
      res.json(rows);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete("/api/sessions/:id", async (req, res) => {
    try {
      await dbRun("DELETE FROM sessions WHERE id = $1", [req.params.id]);
      res.json({ success: true });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/auth/sendCode", async (req, res) => {
    try {
      const { phone, apiId: reqApiId, apiHash: reqApiHash } = req.body;
      const apiId = Number(reqApiId || process.env.TELEGRAM_API_ID || 2040);
      const apiHash = reqApiHash || process.env.TELEGRAM_API_HASH || "b18441a1ff607e10a989891a5462e627";
      
      const client = new TelegramClient(new StringSession(""), apiId, apiHash, {
        connectionRetries: 5,
        requestRetries: 3,
        timeout: 60000, 
        useWSS: true
      });
      console.log("Connecting telegram client for", phone);
      await client.connect();
      console.log("Connected telegram client for", phone);
      console.log("Connected telegram client for", phone);
      
      const sendCodeResult = await client.invoke(
        new Api.auth.SendCode({
          phoneNumber: phone,
          apiId: Number(apiId),
          apiHash: apiHash,
          settings: new Api.CodeSettings({
            allowFlashcall: false,
            currentNumber: false,
            allowAppHash: false,
          }),
        })
      );
      
      const sessId = Math.random().toString(36).substring(7);
      authSessions.set(sessId, { client, apiId: Number(apiId), apiHash });
      
      res.json({ sessionId: sessId, phoneCodeHash: (sendCodeResult as any).phoneCodeHash });
    } catch (error: any) {
      console.error("sendCode error:", error);
      let errMsg = "Failed to send code";
      if (error.errorMessage === 'PHONE_NUMBER_INVALID') {
        errMsg = "Invalid phone number. Please check country code.";
      } else if (error.errorMessage === 'PHONE_NUMBER_BANNED') {
        errMsg = "This phone number is banned.";
      } else if (error.errorMessage?.includes('FLOOD_WAIT')) {
        errMsg = "Too many attempts. Please try again later.";
      } else {
        errMsg = error.errorMessage || error.message || "Failed to send code";
      }
      res.status(500).json({ error: errMsg });
    }
  });

  app.post("/api/auth/cancel", async (req, res) => {
    try {
      const { sessionId } = req.body;
      const auth = authSessions.get(sessionId);
      if (auth) {
        await auth.client.disconnect();
        authSessions.delete(sessionId);
      }
      res.json({ success: true });
    } catch (e: any) {
      res.json({ success: true }); // Ignore errors here
    }
  });

  app.post("/api/auth/signIn", async (req, res) => {
    try {
      const { sessionId, phone, phoneCodeHash, code, password, name } = req.body;
      const auth = authSessions.get(sessionId);
      if (!auth) return res.status(404).json({ error: "Session not found" });

      const { client, apiId, apiHash } = auth;
      
      try {
        if (!password) {
          await client.invoke(
            new Api.auth.SignIn({
              phoneNumber: phone,
              phoneCodeHash,
              phoneCode: code,
            })
          );
        } else {
          // Proceed with 2FA password verification since SignIn was already done
          const passwordSrpResult = await client.invoke(new Api.account.GetPassword());
          const passwordSrpCheck = await computeCheck(passwordSrpResult, password);
          await client.invoke(new Api.auth.CheckPassword({ password: passwordSrpCheck }));
        }
      } catch (err: any) {
        if (err.errorMessage === 'SESSION_PASSWORD_NEEDED') {
          return res.status(401).json({ error: "SESSION_PASSWORD_NEEDED" });
        } else if (err.errorMessage === 'PASSWORD_HASH_INVALID') {
          return res.status(400).json({ error: "Incorrect 2FA password! Please try again." });
        } else if (err.errorMessage === 'PHONE_CODE_INVALID' || err.errorMessage === 'PHONE_CODE_EMPTY') {
          return res.status(400).json({ error: "Invalid code! Please check and try again." });
        } else if (err.errorMessage === 'PHONE_CODE_EXPIRED') {
          return res.status(400).json({ error: "Code expired! Please send a new one." });
        } else {
          throw err;
        }
      }
      
      const sessionString = (client.session as StringSession).save();
      authSessions.delete(sessionId);
      await client.disconnect();

      const newId = Math.random().toString(36).substring(7);
      await dbRun('INSERT INTO sessions (id, name, "apiId", "apiHash", "sessionString") VALUES ($1, $2, $3, $4, $5)', [newId, name || "My Account", String(apiId), apiHash, sessionString]);
      
      res.json({ id: newId, sessionString, apiId: String(apiId), apiHash, name: name || "My Account" });
    } catch (error: any) {
      console.error("signIn outer error:", error);
      let errMsg = "Sign in failed";
      if (error.errorMessage) errMsg = error.errorMessage;
      res.status(500).json({ error: errMsg || error.message || String(error) });
    }
  });

  app.post("/api/channels/list", async (req, res) => {
    try {
      const { sessionString, apiId: reqApiId, apiHash: reqApiHash } = req.body;
      const apiId = Number(reqApiId || process.env.TELEGRAM_API_ID || 2040);
      const apiHash = reqApiHash || process.env.TELEGRAM_API_HASH || "b18441a1ff607e10a989891a5462e627";
      const client = new TelegramClient(new StringSession(sessionString), apiId, apiHash, { 
        connectionRetries: 5,
        requestRetries: 3,
        timeout: 60000,
        useWSS: true
      });
      console.log("channels: connecting...");
      await client.connect();
      console.log("channels: fetching dialogs...");
      
      const dialogs = await client.getDialogs({ limit: 200 });
      console.log(`channels: got ${dialogs.length} dialogs`);
      const adminChannels = [];
      
      for (const d of dialogs) {
          const entAny = d.entity as any;
          // Return if it is a channel/megagroup where user is creator or admin 
          if (d.isChannel && (entAny?.creator || entAny?.adminRights)) {
              let ref = "";
              if (entAny?.username) {
                  ref = "@" + entAny.username;
              } else if (entAny?.id) {
                  let idStr = entAny.id.toString();
                  if (!idStr.startsWith("-100")) idStr = "-100" + idStr;
                  ref = idStr;
              }
              if (ref && d.title) {
                  adminChannels.push({ id: ref, title: d.title });
              }
          }
      }
      await client.disconnect();
      res.json({ channels: adminChannels });
    } catch(e: any) {
        console.error(e);
        res.status(500).json({ error: e.message });
    }
  });

  app.post("/api/job/start", async (req, res) => {
    try {
      const { sessionString, apiId: reqApiId, apiHash: reqApiHash, mainChannel, postTimeStr, expiryTimeStr, items, template } = req.body;
      if (!sessionString) return res.status(401).json({ error: "Unauthorized" });

      const apiId = Number(reqApiId || process.env.TELEGRAM_API_ID || 2040);
      const apiHash = reqApiHash || process.env.TELEGRAM_API_HASH || "b18441a1ff607e10a989891a5462e627";
      
      // Run it in the background to avoid proxy HTTP timeouts
      runTelegramJob(sessionString, apiId, apiHash, mainChannel, postTimeStr, expiryTimeStr, items, template)
         .catch(e => console.error("Background job failed: ", e));
         
      res.json({ success: true, message: "Job started in background" });
    } catch (e: any) {
      console.error(e);
      res.status(500).json({ error: e.message || "Failed to schedule job" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*all", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(Number(PORT), HOST, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

// Job Runner Logic
async function resolveChannel(client: TelegramClient, lookup: string, label: string) {
    const aliases = await loadAliases();
    const lLookup = normName(lookup);
    const lLabel = normName(label);
    
    let ref = aliases[lLookup]?.ref || aliases[lLabel]?.ref;
    
    // Auto-fix ref if it's missing -100 and it's a numeric ID
    if (ref && /^\d+$/.test(ref)) {
        ref = "-100" + ref;
    }
    
    if (ref) {
        try {
            await client.getEntity(ref); // Verify it exists
            return ref;
        } catch (e) {
            console.log(`Saved ref ${ref} failed, trying to refetch`);
        }
    }
    
    // Direct link or ID
    let rawLookup = lookup;
    if (/^\d+$/.test(rawLookup)) rawLookup = "-100" + rawLookup;

    if (rawLookup.startsWith("@") || rawLookup.startsWith("http") || rawLookup.startsWith("-100")) {
        try {
            const ent = await client.getEntity(rawLookup);
            const entAny = ent as any;
            
            let newRef = "";
            if (entAny?.username) {
                newRef = "@" + entAny.username;
            } else if (entAny?.id) {
                let idStr = entAny.id.toString();
                if (!idStr.startsWith("-100")) idStr = "-100" + idStr;
                newRef = idStr;
            } else {
                newRef = rawLookup;
            }
            
            await saveAlias(lLookup, newRef, entAny?.title || label);
            return newRef;
        } catch(e) {}
    }
    
    // Fallback: Check dialogs (fetch up to 1000 dialogs to ensure we get all of them)
    const dialogs = await client.getDialogs({ limit: 1000 });
    for (const d of dialogs) {
        if (d.title && (normName(d.title) === lLookup || normName(d.title) === lLabel)) {
            const entAny = d.entity as any;
            let newRef = "";
            if (entAny?.username) {
                newRef = "@" + entAny.username;
            } else if (entAny?.id) {
                let idStr = entAny.id.toString();
                if (!idStr.startsWith("-100")) idStr = "-100" + idStr;
                newRef = idStr;
            }
            
            if (newRef) {
                await saveAlias(lLookup, newRef, d.title as string);
                return newRef;
            }
        }
    }
    
    throw new Error(`Could not resolve entity for ${label}`);
}

async function runTelegramJob(sessionString: string, apiId: number, apiHash: string, mainChannel: string, postTimeStr: string, expiryTimeStr: string, items: any[], template: string) {
    const client = new TelegramClient(new StringSession(sessionString), apiId, apiHash, { 
        connectionRetries: 5,
        requestRetries: 5,
        timeout: 60000,
        useWSS: true
    });
    console.log("job: connecting...");
    await client.connect();
    console.log("job: connected!");
    
    try {
        const mainEnt = await client.getEntity(mainChannel);
        const expiryTs = Math.floor(new Date(expiryTimeStr).getTime() / 1000);
        const postTs = Math.floor(new Date(postTimeStr).getTime() / 1000);
        
        for (const item of items) {
           item.resolvedRef = await resolveChannel(client, item.lookup, item.label);
           const ent = await client.getEntity(item.resolvedRef);
           const title = item.label;
           
           try {
             const invite = await client.invoke(new Api.messages.ExportChatInvite({
                 peer: ent,
                 expireDate: expiryTs,
                 title: title.substring(0, 32)
             }));
             if (invite instanceof Api.ChatInviteExported) {
                 item.inviteLink = invite.link;
             }
           } catch(e: any) {
               console.error("Export invite error", e);
               if (e.message && e.message.includes('EXPIRE_DATE_INVALID')) {
                   throw new Error(`Telegram error on ${title}: Expiry Date is invalid or too far in the future. Try a date within the next few weeks.`);
               }
           }
        }
        
        if (items.every(x => !x.inviteLink)) {
             throw new Error("Could not generate any invite links! Check your bot/admin permissions and expiry dates.");
        }
        
        const formatHtml = (unsafe: string) => {
            return unsafe
                 .replace(/&/g, "&amp;")
                 .replace(/</g, "&lt;")
                 .replace(/>/g, "&gt;")
                 .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
                 .replace(/__([^_]+)__/g, '<i>$1</i>')
                 .replace(/\*([^*]+)\*/g, '<b>$1</b>');
        };
        const inviteLines = items.filter(x => x.inviteLink).map(x => `<a href="${x.inviteLink.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}">` + formatHtml(x.label) + `</a>`);
        
        // chunk logic
        const CHUNK_LEN = 3900;
        let finalTemplate = template;
        if (!finalTemplate.includes("{{LINKS}}")) finalTemplate += "\n\n{{LINKS}}";
        
        const [before, after] = finalTemplate.split("{{LINKS}}").map(formatHtml);
        
        let currentChunk = [];
        let currLen = before.length + after.length;
        const chunks = [];
        
        for (const line of inviteLines) {
            if (currLen + line.length > CHUNK_LEN && currentChunk.length > 0) {
                chunks.push(before + "\n" + currentChunk.join("\n") + "\n" + after);
                currentChunk = [];
                currLen = before.length + after.length;
            }
            currentChunk.push(line);
            currLen += line.length + 1;
        }
        if (currentChunk.length > 0) {
            chunks.push(before + "\n" + currentChunk.join("\n") + "\n" + after);
        }
        
        for (let i = 0; i < chunks.length; i++) {
             const schedTs = postTs + (i * 60);
             await client.sendMessage(mainEnt, {
                 message: chunks[i],
                 schedule: schedTs,
                 parseMode: "html",
                 linkPreview: false
             });
        }
        console.log("Job completed successfully!");
    } catch(e) {
        console.error("Job failed:", e);
        throw e;
    } finally {
        await client.disconnect();
    }
}

startServer();


