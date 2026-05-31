import { Api } from "telegram";
import { HTMLParser } from "telegram/extensions/html";
import { _parseMessageText } from "telegram/client/messageParse";

async function main() {
   const formatHtml = (unsafe: string) => {
        return unsafe
             .replace(/&/g, "&amp;")
             .replace(/</g, "&lt;")
             .replace(/>/g, "&gt;")
             .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
             .replace(/__([^_]+)__/g, '<i>$1</i>')
             .replace(/\*([^*]+)\*/g, '<b>$1</b>');
   };

   let label = "Polity By Ravi & Nirmit";
   let link = "https://t.me/+OWpP2uPxUEwwZDdl";
   let line = `<a href="${link.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}">` + formatHtml(label) + `</a>`;

   let template = "🚨 **Header**\n\n{{LINKS}}\n\n⚡️ *Limited Access Available* — Join fast!";
   const [before, after] = template.split("{{LINKS}}").map(formatHtml);
   
   const finalMessage = before + "\n" + line + "\n" + after;

   const { TelegramClient } = require("telegram");
   const { StringSession } = require("telegram/sessions");
   const client = new TelegramClient(new StringSession(""), 123, "abc", {});
   const [text, entities] = await _parseMessageText(client, finalMessage, "html");
   console.log("TEXT:\n" + text);
   console.log("ENTITIES:", entities);
}
main().catch(console.error);
