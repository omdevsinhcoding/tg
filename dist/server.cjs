var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server.ts
var import_express = __toESM(require("express"), 1);
var import_path = __toESM(require("path"), 1);
var import_cors = __toESM(require("cors"), 1);
var import_body_parser = __toESM(require("body-parser"), 1);
var import_vite = require("vite");
var import_pg = require("pg");
var import_telegram = require("telegram");
var import_sessions = require("telegram/sessions");
var import_Password = require("telegram/Password");
var pool = new import_pg.Pool({
  connectionString: process.env.DATABASE_URL || "postgresql://neondb_owner:npg_rUl1vN5AZnzC@ep-old-tree-ao7dzchx-pooler.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
  ssl: { rejectUnauthorized: false }
});
var dbAll = async (sql, params = []) => {
  const res = await pool.query(sql, params);
  return res.rows;
};
var dbRun = async (sql, params = []) => {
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
var authSessions = /* @__PURE__ */ new Map();
async function loadAliases() {
  const rows = await dbAll("SELECT * FROM aliases");
  const aliases = {};
  for (const row of rows) {
    aliases[row.lookup] = row;
  }
  return aliases;
}
async function saveAlias(lookup, ref, title) {
  await dbRun(`
    INSERT INTO aliases (lookup, ref, title) 
    VALUES ($1, $2, $3) 
    ON CONFLICT (lookup) 
    DO UPDATE SET ref = EXCLUDED.ref, title = EXCLUDED.title
  `, [lookup, ref, title]);
}
function normName(text) {
  return text.toLowerCase().replace(/[^\w\s]+/g, " ").replace(/\s+/g, " ").trim();
}
async function startServer() {
  const app = (0, import_express.default)();
  const PORT = process.env.PORT || 3e3;
  const HOST = process.env.HOST || process.env.IP || "0.0.0.0";
  app.use((0, import_cors.default)());
  app.use(import_body_parser.default.json());
  app.get("/api/aliases", async (req, res) => {
    try {
      res.json(await loadAliases());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.get("/api/sessions", async (req, res) => {
    try {
      const rows = await dbAll('SELECT id, name, "apiId", "apiHash", "sessionString" FROM sessions');
      res.json(rows);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.delete("/api/sessions/:id", async (req, res) => {
    try {
      await dbRun("DELETE FROM sessions WHERE id = $1", [req.params.id]);
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
  app.post("/api/auth/sendCode", async (req, res) => {
    try {
      const { phone, apiId: reqApiId, apiHash: reqApiHash } = req.body;
      const apiId = Number(reqApiId || process.env.TELEGRAM_API_ID || 2040);
      const apiHash = reqApiHash || process.env.TELEGRAM_API_HASH || "b18441a1ff607e10a989891a5462e627";
      const client = new import_telegram.TelegramClient(new import_sessions.StringSession(""), apiId, apiHash, {
        connectionRetries: 5,
        requestRetries: 3,
        timeout: 6e4,
        useWSS: true
      });
      console.log("Connecting telegram client for", phone);
      await client.connect();
      console.log("Connected telegram client for", phone);
      console.log("Connected telegram client for", phone);
      const sendCodeResult = await client.invoke(
        new import_telegram.Api.auth.SendCode({
          phoneNumber: phone,
          apiId: Number(apiId),
          apiHash,
          settings: new import_telegram.Api.CodeSettings({
            allowFlashcall: false,
            currentNumber: false,
            allowAppHash: false
          })
        })
      );
      const sessId = Math.random().toString(36).substring(7);
      authSessions.set(sessId, { client, apiId: Number(apiId), apiHash });
      res.json({ sessionId: sessId, phoneCodeHash: sendCodeResult.phoneCodeHash });
    } catch (error) {
      console.error("sendCode error:", error);
      let errMsg = "Failed to send code";
      if (error.errorMessage === "PHONE_NUMBER_INVALID") {
        errMsg = "Invalid phone number. Please check country code.";
      } else if (error.errorMessage === "PHONE_NUMBER_BANNED") {
        errMsg = "This phone number is banned.";
      } else if (error.errorMessage?.includes("FLOOD_WAIT")) {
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
    } catch (e) {
      res.json({ success: true });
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
            new import_telegram.Api.auth.SignIn({
              phoneNumber: phone,
              phoneCodeHash,
              phoneCode: code
            })
          );
        } else {
          const passwordSrpResult = await client.invoke(new import_telegram.Api.account.GetPassword());
          const passwordSrpCheck = await (0, import_Password.computeCheck)(passwordSrpResult, password);
          await client.invoke(new import_telegram.Api.auth.CheckPassword({ password: passwordSrpCheck }));
        }
      } catch (err) {
        if (err.errorMessage === "SESSION_PASSWORD_NEEDED") {
          return res.status(401).json({ error: "SESSION_PASSWORD_NEEDED" });
        } else if (err.errorMessage === "PASSWORD_HASH_INVALID") {
          return res.status(400).json({ error: "Incorrect 2FA password! Please try again." });
        } else if (err.errorMessage === "PHONE_CODE_INVALID" || err.errorMessage === "PHONE_CODE_EMPTY") {
          return res.status(400).json({ error: "Invalid code! Please check and try again." });
        } else if (err.errorMessage === "PHONE_CODE_EXPIRED") {
          return res.status(400).json({ error: "Code expired! Please send a new one." });
        } else {
          throw err;
        }
      }
      const sessionString = client.session.save();
      authSessions.delete(sessionId);
      await client.disconnect();
      const newId = Math.random().toString(36).substring(7);
      await dbRun('INSERT INTO sessions (id, name, "apiId", "apiHash", "sessionString") VALUES ($1, $2, $3, $4, $5)', [newId, name || "My Account", String(apiId), apiHash, sessionString]);
      res.json({ id: newId, sessionString, apiId: String(apiId), apiHash, name: name || "My Account" });
    } catch (error) {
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
      const client = new import_telegram.TelegramClient(new import_sessions.StringSession(sessionString), apiId, apiHash, {
        connectionRetries: 5,
        requestRetries: 3,
        timeout: 6e4,
        useWSS: true
      });
      console.log("channels: connecting...");
      await client.connect();
      console.log("channels: fetching dialogs...");
      const dialogs = await client.getDialogs({ limit: 200 });
      console.log(`channels: got ${dialogs.length} dialogs`);
      const adminChannels = [];
      for (const d of dialogs) {
        const entAny = d.entity;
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
    } catch (e) {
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
      runTelegramJob(sessionString, apiId, apiHash, mainChannel, postTimeStr, expiryTimeStr, items, template).catch((e) => console.error("Background job failed: ", e));
      res.json({ success: true, message: "Job started in background" });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: e.message || "Failed to schedule job" });
    }
  });
  if (process.env.NODE_ENV !== "production") {
    const vite = await (0, import_vite.createServer)({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = import_path.default.join(process.cwd(), "dist");
    app.use(import_express.default.static(distPath));
    app.get("*all", (req, res) => {
      res.sendFile(import_path.default.join(distPath, "index.html"));
    });
  }
  app.listen(Number(PORT), HOST, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}
async function resolveChannel(client, lookup, label) {
  const aliases = await loadAliases();
  const lLookup = normName(lookup);
  const lLabel = normName(label);
  let ref = aliases[lLookup]?.ref || aliases[lLabel]?.ref;
  if (ref && /^\d+$/.test(ref)) {
    ref = "-100" + ref;
  }
  if (ref) {
    try {
      await client.getEntity(ref);
      return ref;
    } catch (e) {
      console.log(`Saved ref ${ref} failed, trying to refetch`);
    }
  }
  let rawLookup = lookup;
  if (/^\d+$/.test(rawLookup)) rawLookup = "-100" + rawLookup;
  if (rawLookup.startsWith("@") || rawLookup.startsWith("http") || rawLookup.startsWith("-100")) {
    try {
      const ent = await client.getEntity(rawLookup);
      const entAny = ent;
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
    } catch (e) {
    }
  }
  const dialogs = await client.getDialogs({ limit: 1e3 });
  for (const d of dialogs) {
    if (d.title && (normName(d.title) === lLookup || normName(d.title) === lLabel)) {
      const entAny = d.entity;
      let newRef = "";
      if (entAny?.username) {
        newRef = "@" + entAny.username;
      } else if (entAny?.id) {
        let idStr = entAny.id.toString();
        if (!idStr.startsWith("-100")) idStr = "-100" + idStr;
        newRef = idStr;
      }
      if (newRef) {
        await saveAlias(lLookup, newRef, d.title);
        return newRef;
      }
    }
  }
  throw new Error(`Could not resolve entity for ${label}`);
}
async function runTelegramJob(sessionString, apiId, apiHash, mainChannel, postTimeStr, expiryTimeStr, items, template) {
  const client = new import_telegram.TelegramClient(new import_sessions.StringSession(sessionString), apiId, apiHash, {
    connectionRetries: 5,
    requestRetries: 5,
    timeout: 6e4,
    useWSS: true
  });
  console.log("job: connecting...");
  await client.connect();
  console.log("job: connected!");
  try {
    const mainEnt = await client.getEntity(mainChannel);
    const expiryTs = Math.floor(new Date(expiryTimeStr).getTime() / 1e3);
    const postTs = Math.floor(new Date(postTimeStr).getTime() / 1e3);
    for (const item of items) {
      item.resolvedRef = await resolveChannel(client, item.lookup, item.label);
      const ent = await client.getEntity(item.resolvedRef);
      const title = item.label;
      try {
        const invite = await client.invoke(new import_telegram.Api.messages.ExportChatInvite({
          peer: ent,
          expireDate: expiryTs,
          title: title.substring(0, 32)
        }));
        if (invite instanceof import_telegram.Api.ChatInviteExported) {
          item.inviteLink = invite.link;
        }
      } catch (e) {
        console.error("Export invite error", e);
        if (e.message && e.message.includes("EXPIRE_DATE_INVALID")) {
          throw new Error(`Telegram error on ${title}: Expiry Date is invalid or too far in the future. Try a date within the next few weeks.`);
        }
      }
    }
    if (items.every((x) => !x.inviteLink)) {
      throw new Error("Could not generate any invite links! Check your bot/admin permissions and expiry dates.");
    }
    const formatHtml = (unsafe) => {
      return unsafe.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/__([^_]+)__/g, "<i>$1</i>").replace(/\*([^*]+)\*/g, "<b>$1</b>");
    };
    const inviteLines = items.filter((x) => x.inviteLink).map((x) => `<a href="${x.inviteLink.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}">` + formatHtml(x.label) + `</a>`);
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
      const schedTs = postTs + i * 60;
      await client.sendMessage(mainEnt, {
        message: chunks[i],
        schedule: schedTs,
        parseMode: "html",
        linkPreview: false
      });
    }
    console.log("Job completed successfully!");
  } catch (e) {
    console.error("Job failed:", e);
    throw e;
  } finally {
    await client.disconnect();
  }
}
startServer();
//# sourceMappingURL=server.cjs.map
