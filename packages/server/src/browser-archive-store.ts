import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface BrowserArchiveHighlight {
  id: string;
  text: string;
  note?: string;
  createdAt: number;
}

export interface BrowserArchiveRecord {
  id: string;
  url: string;
  title: string;
  domain: string;
  excerpt: string;
  markdown: string;
  tags: string[];
  highlights: BrowserArchiveHighlight[];
  savedAt: number;
  updatedAt: number;
}

export interface BrowserArchiveSearchHit {
  id: string;
  url: string;
  title: string;
  domain: string;
  excerpt: string;
  tags: string[];
  savedAt: number;
  highlightCount: number;
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export class BrowserArchiveStore {
  private readonly db: DatabaseSync;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "browser-archive.sqlite");
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS browser_archives (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        domain TEXT NOT NULL,
        excerpt TEXT NOT NULL,
        markdown TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        highlights_json TEXT NOT NULL DEFAULT '[]',
        saved_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS browser_archives_fts USING fts5(
        id UNINDEXED,
        title,
        url,
        markdown,
        tags,
        tokenize = 'trigram'
      );
    `);
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }

  saveSnapshot(input: {
    url: string;
    title?: string;
    markdown: string;
    excerpt?: string;
    tags?: string[];
    highlight?: { text: string; note?: string };
  }): BrowserArchiveRecord {
    const url = String(input.url || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error("Only http:// or https:// URLs can be archived");
    }
    const now = Date.now();
    const markdown = String(input.markdown || "").trim().slice(0, 250000);
    const title = (input.title || "").trim() || url;
    const domain = extractDomain(url);
    const excerpt = (input.excerpt || markdown.replace(/[#>*`_\[\]]+/g, " ").replace(/\s+/g, " ").trim()).slice(0, 320);

    const existing = this.getByUrl(url);
    const id = existing?.id ?? `arch-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const tags = Array.from(
      new Set([...(existing?.tags ?? []), ...(input.tags ?? []).map((t) => t.trim()).filter(Boolean)]),
    ).slice(0, 20);
    const highlights = [...(existing?.highlights ?? [])];
    if (input.highlight?.text?.trim()) {
      highlights.unshift({
        id: `hl-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        text: input.highlight.text.trim().slice(0, 2000),
        note: input.highlight.note?.trim().slice(0, 500),
        createdAt: now,
      });
    }
    const savedAt = existing?.savedAt ?? now;

    this.db
      .prepare(
        `INSERT INTO browser_archives (id, url, title, domain, excerpt, markdown, tags_json, highlights_json, saved_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(url) DO UPDATE SET
           title = excluded.title,
           domain = excluded.domain,
           excerpt = excluded.excerpt,
           markdown = CASE WHEN length(excluded.markdown) > 0 THEN excluded.markdown ELSE browser_archives.markdown END,
           tags_json = excluded.tags_json,
           highlights_json = excluded.highlights_json,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        url,
        title,
        domain,
        excerpt,
        markdown || existing?.markdown || "",
        JSON.stringify(tags),
        JSON.stringify(highlights.slice(0, 100)),
        savedAt,
        now,
      );

    this.db.prepare("DELETE FROM browser_archives_fts WHERE id = ?").run(id);
    this.db
      .prepare("INSERT INTO browser_archives_fts (id, title, url, markdown, tags) VALUES (?, ?, ?, ?, ?)")
      .run(id, title, url, markdown || existing?.markdown || "", tags.join(" "));

    return this.getById(id)!;
  }

  private rowToRecord(row: Record<string, unknown>): BrowserArchiveRecord {
    let tags: string[] = [];
    let highlights: BrowserArchiveHighlight[] = [];
    try {
      tags = JSON.parse(String(row.tags_json || "[]"));
    } catch {
      tags = [];
    }
    try {
      highlights = JSON.parse(String(row.highlights_json || "[]"));
    } catch {
      highlights = [];
    }
    return {
      id: String(row.id),
      url: String(row.url),
      title: String(row.title),
      domain: String(row.domain),
      excerpt: String(row.excerpt),
      markdown: String(row.markdown),
      tags,
      highlights,
      savedAt: Number(row.saved_at || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  getById(id: string): BrowserArchiveRecord | null {
    const row = this.db
      .prepare("SELECT * FROM browser_archives WHERE id = ?")
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.rowToRecord(row) : null;
  }

  getByUrl(url: string): BrowserArchiveRecord | null {
    const row = this.db
      .prepare("SELECT * FROM browser_archives WHERE url = ?")
      .get(url) as Record<string, unknown> | undefined;
    return row ? this.rowToRecord(row) : null;
  }

  list(limit = 50): BrowserArchiveSearchHit[] {
    const rows = this.db
      .prepare(
        "SELECT id, url, title, domain, excerpt, tags_json, highlights_json, saved_at FROM browser_archives ORDER BY updated_at DESC LIMIT ?",
      )
      .all(Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      let tags: string[] = [];
      let highlights: unknown[] = [];
      try {
        tags = JSON.parse(String(r.tags_json || "[]"));
        highlights = JSON.parse(String(r.highlights_json || "[]"));
      } catch {
        // ignore
      }
      return {
        id: String(r.id),
        url: String(r.url),
        title: String(r.title),
        domain: String(r.domain),
        excerpt: String(r.excerpt),
        tags,
        savedAt: Number(r.saved_at || 0),
        highlightCount: highlights.length,
      };
    });
  }

  search(query: string, limit = 30): BrowserArchiveSearchHit[] {
    const q = String(query || "").trim();
    if (!q) return this.list(limit);
    const lim = Math.max(1, Math.min(100, limit));
    let rows: Array<Record<string, unknown>> = [];
    const codePoints = Array.from(q).length;
    if (codePoints >= 3) {
      try {
        const escaped = `"${q.replace(/"/g, '""')}"`;
        rows = this.db
          .prepare(
            `SELECT a.id, a.url, a.title, a.domain, a.excerpt, a.tags_json, a.highlights_json, a.saved_at
             FROM browser_archives_fts f
             JOIN browser_archives a ON a.id = f.id
             WHERE browser_archives_fts MATCH ?
             ORDER BY a.updated_at DESC
             LIMIT ?`,
          )
          .all(escaped, lim) as Array<Record<string, unknown>>;
      } catch {
        rows = [];
      }
    }
    if (rows.length === 0) {
      const like = `%${q}%`;
      rows = this.db
        .prepare(
          `SELECT id, url, title, domain, excerpt, tags_json, highlights_json, saved_at
           FROM browser_archives
           WHERE title LIKE ? OR url LIKE ? OR markdown LIKE ? OR tags_json LIKE ?
           ORDER BY updated_at DESC
           LIMIT ?`,
        )
        .all(like, like, like, like, lim) as Array<Record<string, unknown>>;
    }
    return rows.map((r) => {
      let tags: string[] = [];
      let highlights: unknown[] = [];
      try {
        tags = JSON.parse(String(r.tags_json || "[]"));
        highlights = JSON.parse(String(r.highlights_json || "[]"));
      } catch {
        // ignore
      }
      return {
        id: String(r.id),
        url: String(r.url),
        title: String(r.title),
        domain: String(r.domain),
        excerpt: String(r.excerpt),
        tags,
        savedAt: Number(r.saved_at || 0),
        highlightCount: highlights.length,
      };
    });
  }

  remove(id: string): boolean {
    this.db.prepare("DELETE FROM browser_archives_fts WHERE id = ?").run(id);
    const res = this.db.prepare("DELETE FROM browser_archives WHERE id = ?").run(id);
    return Number(res.changes || 0) > 0;
  }
}
