#!/usr/bin/env node
/**
 * WIPO Queue Worker
 * 
 * Consumes trademark query jobs from Redis queue
 * and processes them using the optimized query engine.
 * 
 * Usage:
 *   node src/worker.js                    # Start with default concurrency (4)
 *   node src/worker.js --concurrency=8    # Start with 8 parallel workers
 *   node src/worker.js --max-retries=5    # Set max retry attempts
 */

const { WIPOQueue } = require('./utils/queue');
const { querySingleTrademark } = require('./utils/query-engine');
const { ProxyManager } = require('./utils/proxy-manager');

// Parse command line arguments
const args = process.argv.slice(2);
const concurrency = parseInt(args.find(a => a.startsWith('--concurrency='))?.split('=')[1]) || 4;
const maxRetries = parseInt(args.find(a => a.startsWith('--max-retries='))?.split('=')[1]) || 3;

// Configuration
const CONFIG = {
  proxy: {
    enabled: true,
    host: '23.148.244.2',
    portStart: 10000,
    portEnd: 10252,
    protocol: 'socks5',
    strategy: 'round-robin',
    cooldownMs: 5000,
    rotateOnRetry: true
  }
};

// Initialize components
const queue = new WIPOQueue({
  queueName: 'wipo:trademark:queue',
  maxRetries: maxRetries
});

const proxyManager = new ProxyManager(CONFIG.proxy);

console.log('═══════════════════════════════════════════════════');
console.log('   WIPO Trademark Queue Worker');
console.log('═══════════════════════════════════════════════════');
console.log(`   Concurrency: ${concurrency}`);
console.log(`   Max Retries: ${maxRetries}`);
console.log('═══════════════════════════════════════════════════\n');

// Event listeners
queue.on('job:added', (jobId) => {
  console.log(`[Queue] Job added: ${jobId}`);
});

queue.on('job:started', (jobId, jobData) => {
  console.log(`[Worker] Processing: ${jobData.data.trademark} (attempt ${jobData.attempts})`);
});

queue.on('job:completed', (jobId, jobData) => {
  console.log(`[Worker] ✓ Completed: ${jobData.data.trademark} (${jobData.duration}ms)`);
});

queue.on('job:failed', (jobId, jobData) => {
  console.log(`[Worker] ✗ Failed: ${jobData.data.trademark} - ${jobData.error}`);
});

queue.on('job:retry', (jobId, jobData, backoffMs) => {
  console.log(`[Worker] ↻ Retrying: ${jobData.data.trademark} in ${backoffMs}ms`);
});

queue.on('batch:progress', (batchId, batchData) => {
  const pct = Math.round((batchData.completed + batchData.failed) / batchData.total * 100);
  console.log(`[Batch] ${batchId}: ${pct}% (${batchData.completed}/${batchData.total})`);
});

queue.on('batch:completed', (batchId, batchData) => {
  console.log(`[Batch] ✓ Completed: ${batchId} (${batchData.completed} success, ${batchData.failed} failed)`);
});

// Job processor
async function processJob(jobData, jobMeta) {
  const { trademark, options = {} } = jobData;
  
  // Process using optimized query engine
  const result = await querySingleTrademark(trademark, proxyManager);
  
  return result;
}

// Graceful shutdown
async function shutdown() {
  console.log('\n[Worker] Shutting down gracefully...');
  await queue.stop();
  await queue.close();
  console.log('[Worker] Goodbye!');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Start processing
queue.process(processJob, { concurrency })
  .then(() => {
    console.log('[Worker] All workers stopped');
  })
  .catch((error) => {
    console.error('[Worker] Fatal error:', error);
    process.exit(1);
  });
