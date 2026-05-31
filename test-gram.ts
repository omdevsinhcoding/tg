import { Api } from "telegram";
import { _parseMessageText } from "telegram/client/messageParse";
import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";

async function main() {
   const client = new TelegramClient(new StringSession(""), 123, "abc", { useWSS: true });
   const [text, entities] = await _parseMessageText(client, `Hello [World](https://t.me/xxxxx)\n**Bold**\n__Italic__\n*Italic2*`, "md");
   console.log("TEXT:", text);
   console.log("ENTITIES:", entities);
}
main().catch(console.error);
