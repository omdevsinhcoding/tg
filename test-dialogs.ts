import { Api, TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";

async function main() {
   const sessionStr = process.argv[2] || ""; // pass session on CLI
   if (!sessionStr) {
     console.log("No session passsed"); return;
   }
   console.log("Connecting...");
   const client = new TelegramClient(new StringSession(sessionStr), 2040, "b18441a1ff607e10a989891a5462e627", { useWSS: true, connectionRetries: 5 });
   await client.connect();
   console.log("Connected!");
   
   console.log("Fetching dialogs...");
   const dialogs = await client.getDialogs({ limit: 5 });
   console.log("Got dialogs!", dialogs.length);

   await client.disconnect();
}
main().catch(console.error);
