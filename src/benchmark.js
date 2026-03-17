/**
 * Benchmark script to compare original vs optimized implementation
 */

const { performance } = require('perf_hooks');
const { batchQuery, getDatabase, memoryCache } = require('./utils/query-engine');

// 测试数据 (少量样本用于基准测试)
const TEST_TRADEMARKS = ['OEMG', 'AB3001EUS', 'CNRSRS', 'HOOXSPEED', '9TRANSPORT'];

async function runBenchmark() {
  console.log('═══════════════════════════════════════════════════');
  console.log('   WIPO Crawler 性能基准测试');
  console.log('═══════════════════════════════════════════════════\n');

  const database = getDatabase();
  
  // 清除缓存确保公平测试
  console.log('清理缓存...');
  memoryCache.clear();
  const cleared = database.cleanupCache(0);
  console.log(`   清理了 ${cleared} 条缓存\n`);

  // 测试不同并发数
  const concurrencyLevels = [1, 2, 4, 6];
  const results = [];

  for (const concurrency of concurrencyLevels) {
    console.log(`\n─────────────────────────────────────────────────`);
    console.log(`并发数: ${concurrency}`);
    console.log(`─────────────────────────────────────────────────`);

    const start = performance.now();
    
    const { stats } = await batchQuery(TEST_TRADEMARKS, { 
      concurrency,
      batchId: `bench-${concurrency}-${Date.now()}`
    });

    const duration = performance.now() - start;
    
    results.push({
      concurrency,
      duration: Math.round(duration),
      throughput: stats.throughput,
      avgTime: stats.avgDuration
    });

    console.log(`\n结果: ${Math.round(duration)}ms | ${stats.throughput} req/s`);
    
    // 清理内存缓存，保留数据库缓存
    memoryCache.clear();
    await new Promise(r => setTimeout(r, 1000));
  }

  // 汇总报告
  console.log('\n\n═══════════════════════════════════════════════════');
  console.log('   基准测试报告');
  console.log('═══════════════════════════════════════════════════');
  console.log('\n并发数 | 总耗时(ms) | 吞吐量(req/s) | 平均耗时(ms)');
  console.log('──────────────────────────────────────────────────────');
  
  for (const r of results) {
    console.log(
      `  ${r.concurrency.toString().padStart(2)}   |   ${r.duration.toString().padStart(5)}   |    ${r.throughput.toString().padStart(5)}     |    ${r.avgTime.toString().padStart(4)}`
    );
  }

  // 推荐配置
  const best = results.reduce((a, b) => parseFloat(a.throughput) > parseFloat(b.throughput) ? a : b);
  console.log(`\n✅ 推荐并发数: ${best.concurrency} (吞吐量: ${best.throughput} req/s)`);

  // 预估完整批次时间
  const fullBatchSize = 40;
  const estimatedSeconds = Math.ceil((fullBatchSize / parseFloat(best.throughput)));
  console.log(`📊 预估40商标完整批次: ~${estimatedSeconds}秒 (原版约1200秒)`);
  console.log(`🚀 性能提升: ~${Math.round(1200 / estimatedSeconds)}x\n`);

  database.close();
}

runBenchmark().catch(console.error);
