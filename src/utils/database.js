/**
 * Database module for WIPO Crawler
 * Uses better-sqlite3 for high-performance synchronous writes
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

class WIPODatabase {
  constructor(dbPath = null) {
    this.dbPath = dbPath || path.join(__dirname, '..', '..', 'output', 'wipo-cache.db');
    this.db = null;
    this.init();
  }

  init() {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new Database(this.dbPath);
    
    // Enable WAL mode for better concurrency
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    
    this.createTables();
  }

  createTables() {
    // Cache table for query results
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS query_cache (
        trademark TEXT PRIMARY KEY,
        results TEXT NOT NULL, -- JSON array
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      )
    `);

    // Results table for final output
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS trademark_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        trademark TEXT NOT NULL,
        full_name TEXT,
        status TEXT,
        country TEXT,
        reg_no TEXT,
        reg_date TEXT,
        source TEXT,
        batch_id TEXT,
        created_at INTEGER DEFAULT (unixepoch())
      )
    `);

    // Progress tracking for resume
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS query_progress (
        batch_id TEXT PRIMARY KEY,
        last_index INTEGER NOT NULL DEFAULT -1,
        total INTEGER NOT NULL,
        completed INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER DEFAULT (unixepoch()),
        updated_at INTEGER DEFAULT (unixepoch())
      )
    `);

    // Create indexes
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_results_trademark ON trademark_results(trademark)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_results_batch ON trademark_results(batch_id)');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_cache_expires ON query_cache(expires_at)');
  }

  /**
   * Get cached results for a trademark
   * @param {string} trademark 
   * @param {number} maxAgeMs - Max age in milliseconds
   * @returns {Array|null}
   */
  getCache(trademark, maxAgeMs = 24 * 60 * 60 * 1000) {
    const stmt = this.db.prepare(
      'SELECT results, created_at FROM query_cache WHERE trademark = ? AND expires_at > ?'
    );
    const row = stmt.get(trademark, Date.now());
    
    if (row) {
      const age = Date.now() - row.created_at;
      if (age <= maxAgeMs) {
        try {
          return JSON.parse(row.results);
        } catch (e) {
          return null;
        }
      }
    }
    return null;
  }

  /**
   * Set cache for a trademark
   * @param {string} trademark 
   * @param {Array} results 
   * @param {number} ttlMs - Time to live in milliseconds
   */
  setCache(trademark, results, ttlMs = 24 * 60 * 60 * 1000) {
    const stmt = this.db.prepare(
      'INSERT OR REPLACE INTO query_cache (trademark, results, created_at, expires_at) VALUES (?, ?, ?, ?)'
    );
    const now = Date.now();
    stmt.run(trademark, JSON.stringify(results), now, now + ttlMs);
  }

  /**
   * Batch insert results
   * @param {Array} results 
   * @param {string} batchId 
   */
  insertResults(results, batchId = 'default') {
    const insert = this.db.prepare(`
      INSERT INTO trademark_results 
      (trademark, full_name, status, country, reg_no, reg_date, source, batch_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertMany = this.db.transaction((items) => {
      for (const item of items) {
        insert.run(
          item.trademark,
          item.fullName || item.full_name || '',
          item.status || '',
          item.country || '',
          item.regNo || item.reg_no || '',
          item.regDate || item.reg_date || '',
          item.source || '实时',
          batchId
        );
      }
    });

    insertMany(results);
  }

  /**
   * Get results by batch
   * @param {string} batchId 
   */
  getResults(batchId = 'default') {
    const stmt = this.db.prepare(
      'SELECT * FROM trademark_results WHERE batch_id = ? ORDER BY id'
    );
    return stmt.all(batchId);
  }

  /**
   * Update progress for resume capability
   * @param {string} batchId 
   * @param {number} lastIndex 
   * @param {number} total 
   * @param {number} completed 
   */
  updateProgress(batchId, lastIndex, total, completed) {
    const stmt = this.db.prepare(`
      INSERT INTO query_progress (batch_id, last_index, total, completed, updated_at)
      VALUES (?, ?, ?, ?, unixepoch())
      ON CONFLICT(batch_id) DO UPDATE SET
        last_index = excluded.last_index,
        completed = excluded.completed,
        updated_at = excluded.updated_at
    `);
    stmt.run(batchId, lastIndex, total, completed);
  }

  /**
   * Get progress for resume
   * @param {string} batchId 
   */
  getProgress(batchId) {
    const stmt = this.db.prepare('SELECT * FROM query_progress WHERE batch_id = ?');
    return stmt.get(batchId);
  }

  /**
   * Clear old cache entries
   * @param {number} maxAgeMs 
   */
  cleanupCache(maxAgeMs = 7 * 24 * 60 * 60 * 1000) {
    const stmt = this.db.prepare('DELETE FROM query_cache WHERE expires_at < ?');
    const result = stmt.run(Date.now() - maxAgeMs);
    return result.changes;
  }

  /**
   * Get stats
   */
  getStats() {
    const cacheCount = this.db.prepare('SELECT COUNT(*) as count FROM query_cache').get();
    const resultsCount = this.db.prepare('SELECT COUNT(*) as count FROM trademark_results').get();
    const progressCount = this.db.prepare('SELECT COUNT(*) as count FROM query_progress').get();
    
    return {
      cacheEntries: cacheCount.count,
      resultEntries: resultsCount.count,
      progressEntries: progressCount.count
    };
  }

  close() {
    if (this.db) {
      this.db.close();
    }
  }
}

module.exports = { WIPODatabase };
