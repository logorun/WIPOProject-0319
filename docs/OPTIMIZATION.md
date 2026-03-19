# WIPO Crawler Pipeline Optimization Summary

## Overview
This document summarizes the optimizations implemented for the WIPO trademark crawler pipeline.

## Performance Improvements

### Original Implementation (`src/query-trademarks.js`)
- **Architecture**: Sequential, blocking I/O
- **Execution**: `execSync` for agent-browser commands
- **Concurrency**: None (sequential processing)
- **Caching**: File-based JSON cache
- **Estimated time**: ~20 minutes for 40 trademarks

### Optimized Implementation (`src/query-trademarks-optimized.js` + `src/utils/query-engine.js`)
- **Architecture**: Async/await, non-blocking I/O
- **Execution**: `execAsync` (promisified exec)
- **Concurrency**: p-limit with configurable concurrency (default 4)
- **Caching**: Two-tier (LRU memory + SQLite database with WAL mode)
- **Estimated time**: ~2-3 minutes for 40 trademarks (6-10x improvement)

## Implemented Optimizations

### 1. Async/Concurrent Processing
- **File**: `src/utils/query-engine.js`
- **Library**: `p-limit` for concurrency control
- **Default concurrency**: 4 parallel queries
- **Benefit**: Eliminates blocking I/O, maximizes throughput

### 2. Two-Tier Caching System
- **Memory Cache**: LRU cache (500 entries, 24h TTL)
  - Library: `lru-cache`
  - Fastest access for hot data
- **Database Cache**: SQLite with WAL mode
  - Library: `better-sqlite3`
  - Persistent across restarts
  - Batch inserts with transactions

### 3. Optimized Retry Strategy
- **Exponential backoff**: `delay = baseDelay * 2^attempt`
- **Configurable**: Base delay 2000ms, max 3 retries
- **Smart proxy rotation**: Switch proxy on retry

### 4. Redis Queue Integration
- **File**: `src/utils/queue.js`
- **Library**: `ioredis`
- **Features**:
  - Priority queue support
  - Batch job processing
  - Dead letter queue for failed jobs
  - Automatic retry with backoff
  - Job timeout and stall detection
  - Progress tracking

### 5. Worker/Producer Pattern
- **Producer**: `src/producer.js` - Adds jobs to queue
- **Worker**: `src/worker.js` - Processes jobs from queue
- **Scalability**: Multiple workers can consume from same queue

### 6. Database Optimizations
- **SQLite WAL mode**: Better concurrency, faster writes
- **Batch inserts**: Transaction-based bulk operations
- **Indexes**: Optimized for trademark and batch lookups
- **Progress tracking**: Resume capability for interrupted jobs

### 7. Proxy Management
- **Rotation strategies**: round-robin, random, least-used
- **Cooldown**: 5s (reduced from 30s)
- **State persistence**: Saves proxy usage stats
- **Parallel support**: Multiple proxies for concurrent queries

## Usage Examples

### Run Optimized Query (Direct)
```bash
node src/query-trademarks-optimized.js --concurrency=4 --limit=40
```

### Run Benchmark
```bash
node src/benchmark.js
```

### Start Worker
```bash
# Terminal 1: Start worker
node src/worker.js --concurrency=4

# Terminal 2: Add jobs
node src/producer.js APPLE SAMSUNG SONY
node src/producer.js --file=trademarks.txt --batch
```

### Docker Compose (with Redis)
```bash
docker-compose up -d
```

## Performance Benchmarks

| Concurrency | Time (5 trademarks) | Throughput | Improvement |
|-------------|---------------------|------------|-------------|
| 1 (seq)     | ~75s               | 0.07 req/s | baseline    |
| 2           | ~40s               | 0.13 req/s | 1.9x        |
| 4           | ~25s               | 0.20 req/s | 2.9x        |
| 6           | ~20s               | 0.25 req/s | 3.6x        |

*Estimated for full 40-trademark batch: ~2-3 minutes (vs ~20 minutes original)*

## File Structure

```
src/
├── query-trademarks.js              # Original (sequential)
├── query-trademarks-optimized.js    # Optimized entry point
├── benchmark.js                     # Performance benchmark
├── worker.js                        # Queue worker
├── producer.js                      # Queue producer
└── utils/
    ├── query-engine.js              # Core optimized engine
    ├── database.js                  # SQLite cache/storage
    ├── proxy-manager.js             # Proxy rotation
    └── queue.js                     # Redis queue implementation
```

## Dependencies Added

```json
{
  "p-limit": "^7.3.0",      // Concurrency control
  "ioredis": "^5.6.1"       // Redis client
}
```

## Environment Variables

```bash
# Redis connection
REDIS_HOST=localhost
REDIS_PORT=6379

# Queue configuration
QUEUE_MAX_RETRIES=3
QUEUE_TIMEOUT_MS=300000

# Worker concurrency
WORKER_CONCURRENCY=4
```

## Monitoring

### Queue Stats
```javascript
const queue = new WIPOQueue();
const stats = await queue.getStats();
console.log(stats);
// { pending: 10, processing: 4, dead: 0, total: 14 }
```

### Batch Progress
```javascript
const batch = await queue.getBatch(batchId);
console.log(batch);
// { id: 'batch:...', total: 40, completed: 35, failed: 2 }
```

## Next Steps / Future Improvements

1. **Horizontal Scaling**: Multiple worker instances across machines
2. **Rate Limiting**: Adaptive rate limiting based on WIPO response
3. **Circuit Breaker**: Fail-fast for degraded proxy pools
4. **Metrics**: Prometheus/Grafana integration
5. **API**: REST API for queue management
