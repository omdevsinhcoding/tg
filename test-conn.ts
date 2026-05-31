import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";

async function main() {
   console.log("Connecting...");
   const client = new TelegramClient(new StringSession(""), 2040, "b18441a1ff607e10a989891a5462e627", { useWSS: true, connectionRetries: 1 });
   await client.connect();
   console.log("Connected!");
   await client.disconnect();
}
main().catch(console.error);
