"""Tedcub Official Python 3 SDK (NS-6) — zero third-party dependencies."""

from __future__ import annotations

import json
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional


class TedcubClient:
    def __init__(self, base_url: str = "http://127.0.0.1:4310", api_key: Optional[str] = None) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key

    def _request(self, method: str, path: str, body: Optional[Dict[str, Any]] = None) -> Any:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def health(self) -> Dict[str, Any]:
        return self._request("GET", "/api/health")

    def list_rooms(self) -> Dict[str, Any]:
        return self._request("GET", "/api/v1/rooms")

    def search_structured(self, query: str, limit: int = 40) -> Dict[str, Any]:
        q = urllib.parse.urlencode({"q": query, "limit": limit})
        return self._request("GET", f"/api/archive/search-structured?{q}")

    def list_eval_suites(self) -> Dict[str, Any]:
        return self._request("GET", "/api/eval/suites")

    def list_hub_catalog(self, q: Optional[str] = None) -> Dict[str, Any]:
        suffix = f"?{urllib.parse.urlencode({'q': q})}" if q else ""
        return self._request("GET", f"/api/hub/catalog{suffix}")

    def gateway_models(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/models")

    def gateway_chat(self, model: str, messages: List[Dict[str, str]]) -> Dict[str, Any]:
        return self._request("POST", "/v1/chat/completions", {"model": model, "messages": messages})
