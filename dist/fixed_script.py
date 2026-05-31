# FIXED BUILD: improved entity handling and datetime guidance

import asyncio
import json
import os
import queue
import re
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Dict, List, Optional, Tuple

import tkinter as tk
from tkinter import filedialog, messagebox, scrolledtext, simpledialog, ttk

from telethon import TelegramClient, functions, errors
from telethon.tl.custom.message import Message


SESSIONS_FILE = "sessions.json"
ALIASES_FILE = "channel_aliases.json"
DEFAULT_TEMPLATE = """🚨 All Expired Course Links Are Live Again!

Here are all the previously expired course links.

{{LINKS}}

⚡️ Limited Access Available — Only the first 30 minutes will be able to join that channel successfully.

⏳ Join fast before the time ends.

😎 Don't Panic if you missed your chance we will post links on a weekly basis."""
MAX_TELEGRAM_LEN = 3900
CHUNK_GAP_MINUTES = 1


@dataclass
class SourceItem:
    label: str
    lookup: str
    resolved_ref: Optional[str] = None
    resolved_title: Optional[str] = None
    invite_link: Optional[str] = None


def ensure_json_file(path: str, default):
    if not os.path.exists(path):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(default, f, indent=2, ensure_ascii=False)


def load_json(path: str, default):
    ensure_json_file(path, default)
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path: str, data):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


def load_sessions() -> Dict[str, dict]:
    return load_json(SESSIONS_FILE, {})


def save_sessions(data: Dict[str, dict]):
    save_json(SESSIONS_FILE, data)


def load_aliases() -> Dict[str, dict]:
    return load_json(ALIASES_FILE, {})


def save_aliases(data: Dict[str, dict]):
    save_json(ALIASES_FILE, data)


def norm_name(text: str) -> str:
    text = text.lower().strip()
    # remove emoji-ish and punctuation noise, keep alnum and spaces
    text = re.sub(r"[^\w\s]+", " ", text, flags=re.UNICODE)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def strip_label(text: str) -> str:
    """
    Keeps the visible label for the final message, but removes trailing
    entity marker if user enters 'Label|entity'.
    """
    return text.split("|", 1)[0].strip()


def parse_source_line(line: str) -> Optional[SourceItem]:
    line = line.strip()
    if not line or line.startswith("#"):
        return None

    if "|" in line:
        label, lookup = line.split("|", 1)
        label = label.strip()
        lookup = lookup.strip()
    else:
        label = line
        lookup = line

    # allow pasted bullets like "🔥 Learning Poket"
    return SourceItem(label=label, lookup=lookup)


def parse_sources_block(text: str) -> List[SourceItem]:
    items: List[SourceItem] = []
    for raw in text.splitlines():
        item = parse_source_line(raw)
        if item:
            items.append(item)
    return items


def parse_datetime(text: str) -> datetime:
    text = text.strip()
    if not text:
        raise ValueError("Date/time is empty")

    candidates = [
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d %H:%M:%S",
        "%d-%m-%Y %H:%M",
        "%d-%m-%Y %H:%M:%S",
        "%Y/%m/%d %H:%M",
        "%d/%m/%Y %H:%M",
        "%b %d %H:%M",
        "%B %d %H:%M",
        "%d %b %H:%M",
        "%d %B %H:%M",
    ]

    # ISO styles first
    try:
        iso = text.replace("T", " ")
        return datetime.fromisoformat(iso)
    except Exception:
        pass

    for fmt in candidates:
        try:
            dt = datetime.strptime(text, fmt)
            if dt.year == 1900:
                dt = dt.replace(year=datetime.now().year)
            return dt
        except Exception:
            continue

    raise ValueError(
        "Unsupported date/time format. Use something like 2026-06-04 17:30"
    )


def message_chunks(lines: List[str], header: str, footer: str, max_len: int = MAX_TELEGRAM_LEN) -> List[str]:
    chunks: List[str] = []
    current: List[str] = []

    def build(block_lines: List[str]) -> str:
        body = "\n".join(block_lines).strip()
        parts = [p.strip() for p in [header.strip(), body, footer.strip()] if p.strip()]
        return "\n\n".join(parts)

    for line in lines:
        test = current + [line]
        if len(build(test)) <= max_len:
            current.append(line)
            continue

        if current:
            chunks.append(build(current))
            current = [line]
        else:
            # Single very long line. Hard cut it.
            chunks.append(build([line[: max_len // 2]]))
            current = []

    if current:
        chunks.append(build(current))

    return chunks


class App(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title("Telegram Scheduled Link Builder")
        self.geometry("1180x820")
        self.minsize(1080, 760)

        self.sessions = load_sessions()
        self.aliases = load_aliases()
        self.log_queue = queue.Queue()
        self.ui_queue = queue.Queue()
        self.running = False

        self.selected_session = tk.StringVar()
        self.main_channel_var = tk.StringVar()
        self.post_time_var = tk.StringVar()
        self.expiry_time_var = tk.StringVar()
        self.status_var = tk.StringVar(value="Ready")
        self.preview_var = tk.StringVar(value="No preview yet")

        self._build_ui()
        self._refresh_session_combo()
        self.after(120, self._poll_log_queue)

    def _build_ui(self):
        top = ttk.Frame(self, padding=10)
        top.pack(fill="x")

        session_box = ttk.LabelFrame(top, text="Session", padding=10)
        session_box.pack(fill="x")

        row1 = ttk.Frame(session_box)
        row1.pack(fill="x", pady=4)

        ttk.Label(row1, text="Saved session:").pack(side="left")
        self.session_combo = ttk.Combobox(row1, textvariable=self.selected_session, state="readonly", width=30)
        self.session_combo.pack(side="left", padx=8)
        ttk.Button(row1, text="Add Session", command=self.add_session_dialog).pack(side="left", padx=4)
        ttk.Button(row1, text="Delete Session", command=self.delete_selected_session).pack(side="left", padx=4)
        ttk.Button(row1, text="Reload", command=self.reload_everything).pack(side="left", padx=4)

        row2 = ttk.Frame(session_box)
        row2.pack(fill="x", pady=4)

        ttk.Label(row2, text="Main channel:").pack(side="left")
        ttk.Entry(row2, textvariable=self.main_channel_var, width=45).pack(side="left", padx=8, fill="x", expand=True)
        ttk.Label(row2, text="Post time:").pack(side="left", padx=(16, 2))
        ttk.Entry(row2, textvariable=self.post_time_var, width=22).pack(side="left")
        ttk.Label(row2, text="Expiry time:").pack(side="left", padx=(16, 2))
        ttk.Entry(row2, textvariable=self.expiry_time_var, width=22).pack(side="left")

        hint = (
            "Use formats like 2026-06-04 17:30 for post time and expiry time."
        )
        ttk.Label(session_box, text=hint, foreground="#666").pack(anchor="w", pady=(6, 0))

        body = ttk.PanedWindow(self, orient=tk.HORIZONTAL)
        body.pack(fill="both", expand=True, padx=10, pady=10)

        left = ttk.Frame(body, padding=6)
        right = ttk.Frame(body, padding=6)
        body.add(left, weight=1)
        body.add(right, weight=1)

        sources_box = ttk.LabelFrame(left, text="Source channels / labels", padding=8)
        sources_box.pack(fill="both", expand=True)
        ttk.Label(
            sources_box,
            text="One item per line. Use 'Label|Channel' when the visible label differs from the actual channel identifier.",
            foreground="#666",
            wraplength=480,
            justify="left",
        ).pack(anchor="w")

        self.sources_text = scrolledtext.ScrolledText(sources_box, height=18, wrap="word")
        self.sources_text.pack(fill="both", expand=True, pady=(6, 0))
        self.sources_text.insert("1.0", self._default_sources_template())

        template_box = ttk.LabelFrame(left, text="Message template", padding=8)
        template_box.pack(fill="both", expand=True, pady=(10, 0))
        ttk.Label(
            template_box,
            text="Place {{LINKS}} where the generated invite lines should go.",
            foreground="#666",
        ).pack(anchor="w")
        self.template_text = scrolledtext.ScrolledText(template_box, height=16, wrap="word")
        self.template_text.pack(fill="both", expand=True, pady=(6, 0))
        self.template_text.insert("1.0", DEFAULT_TEMPLATE)

        controls = ttk.LabelFrame(right, text="Actions", padding=8)
        controls.pack(fill="x")

        ttk.Button(controls, text="Build Preview", command=self.build_preview).pack(fill="x", pady=3)
        ttk.Button(controls, text="Create Scheduled Post(s)", command=self.start_run).pack(fill="x", pady=3)
        ttk.Button(controls, text="Save Current Settings As Template", command=self.save_current_defaults).pack(fill="x", pady=3)
        ttk.Button(controls, text="Load Example Template", command=self.load_example_template).pack(fill="x", pady=3)

        preview_box = ttk.LabelFrame(right, text="Preview", padding=8)
        preview_box.pack(fill="both", expand=True, pady=(10, 0))
        ttk.Label(preview_box, textvariable=self.preview_var, wraplength=480, justify="left").pack(anchor="w")
        self.preview_text = scrolledtext.ScrolledText(preview_box, height=18, wrap="word")
        self.preview_text.pack(fill="both", expand=True, pady=(6, 0))

        log_box = ttk.LabelFrame(self, text="Log", padding=8)
        log_box.pack(fill="both", expand=True, padx=10, pady=(0, 10))
        self.log_text = scrolledtext.ScrolledText(log_box, height=10, wrap="word")
        self.log_text.pack(fill="both", expand=True)

        bottom = ttk.Frame(self, padding=(10, 0, 10, 10))
        bottom.pack(fill="x")
        ttk.Label(bottom, textvariable=self.status_var).pack(side="left")

    def _default_sources_template(self) -> str:
        return "\n".join([
            "🔥 Learning Poket",
            "🔥 Di learning Pocket",
            "🔥 મહેસૂલી તલાટી પ્રિલિમ + મેન્સ લાઈવ બેચ",
            "🔥 Gyan Live Tat S & Hs વશિષ્ઠ Mission 2025",
            "🔥 ZERO to HERO Niraj Bharwad (Jigo)",
        ])

    def load_example_template(self):
        self.template_text.delete("1.0", tk.END)
        self.template_text.insert("1.0", DEFAULT_TEMPLATE)

    def save_current_defaults(self):
        current = self.sources_text.get("1.0", tk.END).strip()
        save_json("saved_sources_template.json", {"sources": current, "template": self.template_text.get("1.0", tk.END)})
        self.log("Saved current source list and template to saved_sources_template.json")

    def reload_everything(self):
        self.sessions = load_sessions()
        self.aliases = load_aliases()
        self._refresh_session_combo()
        self.log("Reloaded sessions and aliases")

    def _refresh_session_combo(self):
        names = list(self.sessions.keys())
        self.session_combo["values"] = names
        if names and self.selected_session.get() not in names:
            self.selected_session.set(names[0])

    def add_session_dialog(self):
        win = tk.Toplevel(self)
        win.title("Add Session")
        win.geometry("380x300")
        win.transient(self)
        win.grab_set()

        name_var = tk.StringVar()
        api_id_var = tk.StringVar()
        api_hash_var = tk.StringVar()
        phone_var = tk.StringVar()

        ttk.Label(win, text="Session name").pack(anchor="w", padx=10, pady=(10, 2))
        ttk.Entry(win, textvariable=name_var).pack(fill="x", padx=10)
        ttk.Label(win, text="API ID").pack(anchor="w", padx=10, pady=(4, 2))
        ttk.Entry(win, textvariable=api_id_var).pack(fill="x", padx=10)
        ttk.Label(win, text="API HASH").pack(anchor="w", padx=10, pady=(4, 2))
        ttk.Entry(win, textvariable=api_hash_var).pack(fill="x", padx=10)
        ttk.Label(win, text="Phone Number (e.g. +1234567890)").pack(anchor="w", padx=10, pady=(4, 2))
        ttk.Entry(win, textvariable=phone_var).pack(fill="x", padx=10)

        def save():
            name = name_var.get().strip()
            api_id = api_id_var.get().strip()
            api_hash = api_hash_var.get().strip()
            phone = phone_var.get().strip()

            if not name or not api_id or not api_hash:
                messagebox.showerror("Error", "Fill session name, API ID, and API HASH.")
                return
            if not api_id.isdigit():
                messagebox.showerror("Error", "API ID must be a number.")
                return
            
            self.sessions[name] = {"api_id": int(api_id), "api_hash": api_hash, "phone": phone}
            save_sessions(self.sessions)
            self.selected_session.set(name)
            self._refresh_session_combo()
            self.log(f"Added session: {name}")
            win.destroy()

        ttk.Button(win, text="Save", command=save).pack(pady=14)

    def delete_selected_session(self):
        name = self.selected_session.get().strip()
        if not name:
            messagebox.showwarning("Warning", "Select a session first.")
            return
        if not messagebox.askyesno("Delete", f"Delete session '{name}'?"):
            return
        if name in self.sessions:
            del self.sessions[name]
            save_sessions(self.sessions)
            self._refresh_session_combo()
            self.log(f"Deleted session: {name}")

    def log(self, msg: str):
        self.log_queue.put(msg)

    def ui_event(self, kind: str, *payload):
        self.ui_queue.put((kind, payload))

    def _flush_log(self, msg: str):
        self.log_text.insert(tk.END, msg + "\n")
        self.log_text.see(tk.END)

    def _poll_log_queue(self):
        try:
            while True:
                msg = self.log_queue.get_nowait()
                self._flush_log(msg)
        except queue.Empty:
            pass

        try:
            while True:
                kind, payload = self.ui_queue.get_nowait()
                if kind == "status":
                    self.status_var.set(payload[0])
                elif kind == "info":
                    messagebox.showinfo(payload[0], payload[1])
                elif kind == "error":
                    messagebox.showerror(payload[0], payload[1])
        except queue.Empty:
            pass

        self.after(120, self._poll_log_queue)

    def _selected_creds(self) -> dict:
        name = self.selected_session.get().strip()
        if not name or name not in self.sessions:
            raise ValueError("Select a valid saved session")
        return self.sessions[name]

    async def _resolve_main_channel(self, client: TelegramClient, raw: str):
        return await client.get_entity(raw)

    async def _build_dialog_index(self, client: TelegramClient):
        dialogs = await client.get_dialogs()
        index = []
        for d in dialogs:
            ent = d.entity
            title = getattr(ent, "title", "") or getattr(d, "name", "") or ""
            username = getattr(ent, "username", None)
            index.append({
                "entity": ent,
                "title": title,
                "username": username,
                "norm": norm_name(title),
                "input_ref": username and f"@{username}" or str(getattr(ent, "id", "")),
            })
        return index

    def _guess_alias(self, lookup: str) -> Optional[dict]:
        key = norm_name(lookup)
        return self.aliases.get(key)

    def _save_alias(self, lookup: str, ref: str, title: Optional[str] = None):
        self.aliases[norm_name(lookup)] = {
            "lookup": lookup,
            "ref": ref,
            "title": title or lookup,
        }
        save_aliases(self.aliases)

    def _format_invite_line(self, label: str, link: str) -> str:
        base = label.strip()
        if not base:
            return link
        return f"{base} ({link})"

    async def _resolve_source_items(self, client: TelegramClient, items: List[SourceItem]) -> Tuple[List[SourceItem], List[SourceItem]]:
        dialog_index = await self._build_dialog_index(client)
        dialog_map = {}
        for entry in dialog_index:
            dialog_map.setdefault(entry["norm"], []).append(entry)

        resolved: List[SourceItem] = []
        unresolved: List[SourceItem] = []

        for item in items:
            lookup = item.lookup.strip()
            label = item.label.strip()
            alias = self._guess_alias(lookup) or self._guess_alias(label)

            if alias:
                item.resolved_ref = alias.get("ref")
                item.resolved_title = alias.get("title")
                resolved.append(item)
                continue

            # Direct entity/id/link
            if lookup.startswith("@") or lookup.startswith("https://t.me/") or lookup.startswith("http://t.me/") or lookup.startswith("-100") or lookup.lstrip("-").isdigit():
                try:
                    ent = await client.get_entity(lookup)
                    title = getattr(ent, "title", None) or label
                    ref = getattr(ent, "username", None)
                    # FIX: Extracted getattr to prevent nested backslash syntax errors in older pythons
                    ent_id = getattr(ent, "id", lookup)
                    ref_str = f"@{ref}" if ref else f"-100{ent_id}"
                    item.resolved_ref = ref_str
                    item.resolved_title = title
                    self._save_alias(lookup, ref_str, title)
                    resolved.append(item)
                    continue
                except Exception:
                    pass

            # Exact dialog title match
            matches = dialog_map.get(norm_name(lookup)) or dialog_map.get(norm_name(label)) or []
            if len(matches) == 1:
                ent = matches[0]["entity"]
                title = matches[0]["title"] or label
                ref = matches[0]["input_ref"]
                item.resolved_ref = ref
                item.resolved_title = title
                self._save_alias(lookup, ref, title)
                resolved.append(item)
            elif len(matches) > 1:
                # Choose the first exact title match and store it.
                ent = matches[0]["entity"]
                title = matches[0]["title"] or label
                ref = matches[0]["input_ref"]
                item.resolved_ref = ref
                item.resolved_title = title
                self._save_alias(lookup, ref, title)
                resolved.append(item)
            else:
                unresolved.append(item)

        return resolved, unresolved

    async def _create_invite_link(self, client: TelegramClient, channel_ref: str, expiry_dt: datetime, title: str) -> str:
        expire_ts = int(expiry_dt.timestamp())
        try:
            result = await client(
                functions.messages.ExportChatInviteRequest(
                    peer=channel_ref,
                    expire_date=expire_ts,
                    title=title[:32] if title else None,
                )
            )
            return result.link
        except errors.FloodWaitError as fw:
            await asyncio.sleep(fw.seconds + 1)
            result = await client(
                functions.messages.ExportChatInviteRequest(
                    peer=channel_ref,
                    expire_date=expire_ts,
                    title=title[:32] if title else None,
                )
            )
            return result.link

    def _compose_message(self, template: str, invite_lines: List[str]) -> List[str]:
        if "{{LINKS}}" not in template:
            template = template.rstrip() + "\n\n{{LINKS}}"

        before, after = template.split("{{LINKS}}", 1)
        before = before.rstrip()
        after = after.lstrip()

        chunks = message_chunks(invite_lines, before, after, max_len=MAX_TELEGRAM_LEN)
        return chunks

    def build_preview(self):
        try:
            items = parse_sources_block(self.sources_text.get("1.0", tk.END))
            template = self.template_text.get("1.0", tk.END).strip()
            if not items:
                raise ValueError("Add at least one source line.")
            if not template.strip():
                raise ValueError("Template is empty.")

            demo_lines = [self._format_invite_line(item.label, "https://t.me/+EXAMPLE") for item in items[:10]]
            chunks = self._compose_message(template, demo_lines)
            sample = chunks[0] if chunks else template

            self.preview_text.delete("1.0", tk.END)
            self.preview_text.insert("1.0", sample)
            self.preview_var.set(f"Preview ready for {len(items)} source items.")
            self.log(f"Preview built for {len(items)} items.")
        except Exception as e:
            messagebox.showerror("Preview error", str(e))

    def start_run(self):
        if self.running:
            messagebox.showinfo("Running", "Already running.")
            return

        try:
            session_name = self.selected_session.get().strip()
            creds = self._selected_creds()
            main_channel = self.main_channel_var.get().strip()
            if not main_channel:
                raise ValueError("Main channel is required.")
            post_time = parse_datetime(self.post_time_var.get())
            expiry_time = parse_datetime(self.expiry_time_var.get())
            items = parse_sources_block(self.sources_text.get("1.0", tk.END))
            template = self.template_text.get("1.0", tk.END).strip()

            if not items:
                raise ValueError("Paste source lines first.")
            if not template.strip():
                raise ValueError("Template is empty.")
            if expiry_time <= datetime.now():
                raise ValueError("Expiry time must be in the future.")

        except Exception as e:
            messagebox.showerror("Input error", str(e))
            return

        self.running = True
        self.status_var.set("Preflight resolving sources...")
        self.log("Starting preflight...")

        # FIX: Avoid blocking the Tkinter UI event loop by wrapping preflight and actual run in a daemon thread.
        worker = threading.Thread(
            target=self._run_preflight_thread,
            args=(session_name, creds, main_channel, items, template, post_time, expiry_time),
            daemon=True,
        )
        worker.start()

    def _run_preflight_thread(
        self,
        session_name: str,
        creds: dict,
        main_channel: str,
        items: List[SourceItem],
        template: str,
        post_time: datetime,
        expiry_time: datetime,
    ):
        try:
            result = asyncio.run(self._preflight(session_name, creds, main_channel, items))
            main_channel_entity = result["main_channel"]
            resolved_items = result["resolved"]
            unresolved = result["unresolved"]

            if unresolved:
                self.log(f"{len(unresolved)} source(s) need manual resolution.")

            if not resolved_items:
                self.running = False
                self.ui_event("status", "Ready")
                self.ui_event("error", "Nothing to do", "No source channel could be resolved.")
                return

            self.ui_event("status", "Creating invite links and scheduling posts...")
            asyncio.run(
                self._run_job_async(
                    session_name,
                    creds,
                    main_channel_entity,
                    resolved_items,
                    template,
                    post_time,
                    expiry_time,
                )
            )
            self.log("All scheduled posts created successfully.")
            self.ui_event("status", "Done")
            self.ui_event("info", "Success", "Scheduled post(s) created.")
        except Exception as e:
            self.log(f"ERROR: {e}")
            self.ui_event("status", "Failed")
            self.ui_event("error", "Run failed", str(e))
        finally:
            self.running = False

    async def _preflight(self, session_name: str, creds: dict, main_channel: str, items: List[SourceItem]):
        client = TelegramClient(session_name, creds["api_id"], creds["api_hash"])
        phone = creds.get("phone")
        if phone:
            await client.start(phone=phone)
        else:
            await client.start()
            
        try:
            main_ent = await client.get_entity(main_channel)
            resolved, unresolved = await self._resolve_source_items(client, items)
            return {
                "main_channel": main_ent,
                "resolved": resolved,
                "unresolved": unresolved,
            }
        finally:
            await client.disconnect()

    async def _run_job_async(
        self,
        session_name: str,
        creds: dict,
        main_channel_entity,
        items: List[SourceItem],
        template: str,
        post_time: datetime,
        expiry_time: datetime,
    ):
        client = TelegramClient(session_name, creds["api_id"], creds["api_hash"])
        phone = creds.get("phone")
        if phone:
            await client.start(phone=phone)
        else:
            await client.start()
            
        try:
            # refresh resolves to make sure we have a working client context
            await client.get_entity(main_channel_entity)

            self.log(f"Main channel resolved: {getattr(main_channel_entity, 'title', str(main_channel_entity))}")
            self.log(f"Creating invite links for {len(items)} source channel(s)...")

            for idx, item in enumerate(items, 1):
                if not item.lookup:
                    raise ValueError(f"Missing lookup for: {item.label}")

                try:
                    source_ent = await client.get_entity(item.lookup)
                except Exception:
                    # fallback to saved ref if lookup is only an alias
                    source_ent = await client.get_entity(item.resolved_ref or item.lookup)

                title = item.label.strip() or getattr(source_ent, "title", f"Source {idx}")
                link = await self._create_invite_link(client, source_ent, expiry_time, title=title)
                item.invite_link = link
                self.log(f"[{idx}/{len(items)}] {title} -> {link}")

            lines = [self._format_invite_line(item.label, item.invite_link) for item in items if item.invite_link]
            chunks = self._compose_message(template, lines)

            if not chunks:
                raise ValueError("Message composition produced no chunks.")

            self.log(f"Composed {len(chunks)} scheduled message chunk(s).")

            for i, chunk in enumerate(chunks):
                scheduled_dt = post_time + timedelta(minutes=i * CHUNK_GAP_MINUTES)
                await client.send_message(
                    main_channel_entity,
                    chunk,
                    schedule=scheduled_dt,
                    link_preview=False,
                )
                self.log(f"Scheduled chunk {i + 1}/{len(chunks)} for {scheduled_dt}")

        finally:
            await client.disconnect()


if __name__ == "__main__":
    app = App()
    app.mainloop()
