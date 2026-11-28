"""Compare both regional maps with Artecard's current itemised lists."""
import json
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


class IncludedPlaces(HTMLParser):
    def __init__(self):
        super().__init__()
        self.section = []
        self.places = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "div":
            in_parent = self.section[-1] if self.section else False
            self.section.append(in_parent or attrs.get("id") == "collapse-luoghi-inclusi")
        if tag == "a" and self.section and self.section[-1]:
            path = urlsplit(attrs.get("href", "")).path
            if path.startswith("/it/luoghi/"):
                self.places.add(path.rstrip("/").split("/")[-1])

    def handle_endtag(self, tag):
        if tag == "div" and self.section:
            self.section.pop()


def main():
    data_path = Path(__file__).resolve().parents[1] / "data.json"
    data = json.loads(data_path.read_text())
    for product in ("lite", "litey"):
        request = Request(data["passes"][product]["url"], headers={"User-Agent": "ArtecardMapCoverageCheck/1.0"})
        with urlopen(request, timeout=30) as response:
            page = IncludedPlaces()
            page.feed(response.read().decode())
        mapped = {v["id"] for v in data["venues"] if v["modern"].get(product) == "included" and v["points"]}
        if not page.places:
            raise SystemExit(f"{product}: no included-place list found on the issuer's page")
        if mapped != page.places:
            raise SystemExit(f"{product}: missing {sorted(page.places - mapped)}, extra {sorted(mapped - page.places)}")
        print(f"{product}: all {len(mapped)} current listed places have map points")


if __name__ == "__main__":
    main()
