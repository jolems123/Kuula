"""Copies the published privacy notice and terms (public/site) into the app, word for word.
Run after either page changes:  python3 scripts/legal.py"""
import json, re, pathlib
from html.parser import HTMLParser
ROOT = pathlib.Path(__file__).resolve().parents[2]

class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True); self.main = 0; self.tag = None; self.buf = ""; self.out = []
    def handle_starttag(self, tag, attrs):
        if tag == "main": self.main = 1
        if self.main and tag in ("h1", "h2", "h3", "p", "li", "td", "th", "dt", "dd"): self.flush(); self.tag = tag
        if tag == "br": self.buf += " "
    def handle_endtag(self, tag):
        if tag == "main": self.flush(); self.main = 0
        if tag == self.tag: self.flush()
    def handle_data(self, data):
        if self.main and self.tag: self.buf += data
    def flush(self):
        text = re.sub(r"\s+", " ", self.buf).strip()
        if text: self.out.append([{"h1": "h1", "h2": "h2", "h3": "h2", "li": "li"}.get(self.tag, "p"), text])
        self.tag = None; self.buf = ""

result = {}
for name in ("privacy", "terms"):
    page = Page(); page.feed((ROOT / "public/site" / f"{name}.html").read_text()); result[name] = page.out
(ROOT / "mobile/src/legal.json").write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n")
