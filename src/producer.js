#!/usr/bin/env node
/**
 * WIPO Queue Producer
 * 
 * Adds trademark query jobs to the Redis queue.
 * 
 * Usage:
 *   node src/producer.js [trademark1] [trademark2] ...
 *   node src/producer.js --file=trademarks.txt
 *   node src/producer.js --batch --file=trademarks.txt
 */

const fs = require('fs');
const path = require('path');
const { WIPOQueue } = require('./utils/queue');

// Parse arguments
const args = process.argv.slice(2);
const filePath = args.find(a => a.startsWith('--file='))?.split('=')[1];
const isBatch = args.includes('--batch');
const priority = parseInt(args.find(a => a.startsWith('--priority='))?.split('=')[1]) || 0;

// Get trademarks from args or file
let trademarks = [];

if (filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  trademarks = content.split('\n').map(t => t.trim()).filter(t => t);
} else {
  trademarks = args.filter(a => !a.startsWith('--'));
}

if (trademarks.length === 0) {
  console.error('Usage: node producer.js [trademark1] [trademark2] ...');
  console.error('   or: node producer.js --file=trademarks.txt');
  console.error('   or: node producer.js --batch --file=trademarks.txt');
  process.exit(1);
}

// Initialize queue
const queue = new WIPOQueue({
  queueName: 'wipo:trademark:queue'
});

async function main() {
  console.log('═══════════════════════════════════════════════════');
  console.log('   WIPO Queue Producer');
  console.log('═══════════════════════════════════════════════════');
  console.log(`   Trademarks: ${trademarks.length}`);
  console.log(`   Mode: ${isBatch ? 'Batch' : 'Individual'}`);
  console.log('═══════════════════════════════════════════════════\n');
  
  if (isBatch) {
    // Add as batch
    const jobs = trademarks.map(tm => ({ trademark: tm, options: {} }));
    const { batchId, jobIds } = await queue.addBatch(jobs, { priority });
    
    console.log(`✓ Batch created: ${batchId}`);
    console.log(`✓ Jobs added: ${jobIds.length}`);
    
    // Wait for batch completion
    console.log('\nWaiting for batch completion...\n');
    
    queue.on('batch:progress', (id, data) => {
      if (id === batchId) {
        const pct = Math.round((data.completed + data.failed) / data.total * 100);
        process.stdout.write(`\rProgress: ${pct}% (${data.completed}/${data.total})`);
      }
    });
    
    queue.on('batch:completed', (id, data) => {
      if (id === batchId) {
        console.log(`\n\n✓ Batch completed!`);
        console.log(`   Success: ${data.completed}`);
        console.log(`   Failed: ${data.failed}`);
        console.log(`   Duration: ${(data.completedAt - data.createdAt) / 1000}s`);
      }
    });
    
    // Poll for completion with timeout
    const startTime = Date.now();
    const timeoutMs = 5 * 60 * 1000; // 5 minutes timeout
    const pollIntervalMs = 1000;
    let isCompleted = false;
    
    while (!isCompleted) {
      const batchData = await queue.getBatch(batchId);
      if (batchData.status === 'completed') {
        isCompleted = true;
        break;
      }
      
      // Check for timeout
      if (Date.now() - startTime > timeoutMs) {
        console.error(`\n✗ Batch processing timeout after ${timeoutMs / 1000}s`);
        await queue.close();
        process.exit(1);
      }
      
      await new Promise(r => setTimeout(r, pollIntervalMs));
    }
    
  } else {
    // Add individual jobs
    const jobIds = [];
    for (const trademark of trademarks) {
      const jobId = await queue.add(
        { trademark, options: {} },
        { priority }
      );
      jobIds.push(jobId);
      console.log(`✓ Added: ${trademark} (${jobId})`);
    }
    console.log(`\nTotal: ${jobIds.length} jobs added to queue`);
  }
  
  // Show queue stats
  const stats = await queue.getStats();
  console.log('\nQueue Stats:');
  console.log(`   Pending: ${stats.pending}`);
  console.log(`   Processing: ${stats.processing}`);
  console.log(`   Total: ${stats.total}`);
  
  await queue.close();
}

main().catch((error) => {
  console.error('Error:', error);
  process.exit(1);
});
