/**
 * Optimized WIPO Brand Database Query
 * Main entry point using the optimized query engine
 */

const path = require('path');
const fs = require('fs');
const xlsx = require('xlsx');
const { batchQuery, getDatabase } = require('./utils/query-engine');

// ==================== 商标列表 ====================
const DEFAULT_TRADEMARKS = [
  'OEMG', 'AB3001EUS', 'CNRSRS', 'HOOXSPEED', '9TRANSPORT', 'COULEUR', 'TEGOLE',
  'OUTRAS MARCAS', 'IMPORTACION', 'ABEJAR', 'SILVER', 'LAST LEVELP25', 'MOOSEP25',
  'CLAPPIO', 'MODELLO SCONOSCIUTO', 'GENERIQUE', 'TOILINUX', 'OPTOMA', 'LE-CREUSET',
  'LIFE EXTENSION', 'WIIM', 'APC', 'SAMSONITE', 'BIOTECHUSA', 'HORIZON FITNESS',
  'KÜCHENPROFI', 'PHILIPS HUE', 'NIKON', 'FISSLER', 'MIYABI', 'STEBA', 'PROFORM',
  'HUZARO', 'FUJITSU', 'RAVANSON', 'NEFF', 'SPIDERMAN', 'HPE', 'BODYTONE', 'MARABU'
];

// ==================== 输出函数 ====================
function exportResults(results, batchId, outputDir) {
  const flatResults = results.flatMap(r => 
    r.results.length > 0 
      ? r.results.map(res => ({ ...res, source: r.source }))
      : [{ 
          trademark: r.trademark, 
          fullName: '', 
          status: r.error ? 'Error' : 'Not Found',
          country: '', 
          regNo: '', 
          regDate: '', 
          source: r.source 
        }]
  );

  // CSV
  const csvHeader = '商标名称,完整名称,状态,来源国,注册号,注册日期,数据来源\n';
  const csvRows = flatResults.map(r => [
    `"${r.trademark}"`,
    `"${(r.fullName || '').replace(/"/g, '""')}"`,
    `"${r.status}"`,
    `"${r.country}"`,
    `"${r.regNo}"`,
    `"${r.regDate}"`,
    `"${r.source}"`
  ].join(',')).join('\n');
  
  const csvPath = path.join(outputDir, `trademark-eu-results-${batchId}.csv`);
  fs.writeFileSync(csvPath, '\uFEFF' + csvHeader + csvRows, 'utf-8');
  console.log(`✅ CSV: ${csvPath}`);

  // Excel
  const excelPath = path.join(outputDir, `trademark-eu-results-${batchId}.xlsx`);
  const wsData = flatResults.map(r => ({
    '商标名称': r.trademark,
    '完整名称': r.fullName || '',
    '状态': r.status || '',
    '来源国': r.country || '',
    '注册号': r.regNo || '',
    '注册日期': r.regDate || '',
    '数据来源': r.source
  }));
  
  const ws = xlsx.utils.json_to_sheet(wsData);
  ws['!cols'] = [{wch:25},{wch:45},{wch:15},{wch:12},{wch:15},{wch:15},{wch:12}];
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, ws, 'EU Trademarks');
  xlsx.writeFile(wb, excelPath);
  console.log(`✅ Excel: ${excelPath}`);

  // JSON
  const jsonPath = path.join(outputDir, `trademark-eu-results-${batchId}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify(flatResults, null, 2), 'utf-8');
  console.log(`✅ JSON: ${jsonPath}`);

  return { csvPath, excelPath, jsonPath };
}

// ==================== 主程序 ====================
async function main() {
  const args = process.argv.slice(2);
  
  // 解析参数
  const concurrency = parseInt(args.find(a => a.startsWith('--concurrency='))?.split('=')[1]) || 4;
  const limit = parseInt(args.find(a => a.startsWith('--limit='))?.split('=')[1]) || DEFAULT_TRADEMARKS.length;
  const outputDir = path.join(__dirname, '..', 'output');
  
  console.log('🚀 WIPO Brand Database 优化版批量查询\n');
  console.log('优化项:');
  console.log(`  ✓ 并发处理: ${concurrency} 并行`);
  console.log(`  ✓ 内存缓存: LRU (500条)`);
  console.log(`  ✓ 数据库缓存: SQLite + WAL模式`);
  console.log(`  ✓ 异步I/O: 无阻塞execSync`);
  console.log(`  ✓ 指数退避: 智能重试策略`);
  console.log(`  ✓ 批量写入: 事务化数据库操作`);
  console.log('');

  // 确保输出目录存在
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // 选择商标子集
  const trademarks = DEFAULT_TRADEMARKS.slice(0, limit);
  const batchId = `opt-${Date.now()}`;

  // 执行批处理
  const { results, stats } = await batchQuery(trademarks, {
    concurrency,
    batchId
  });

  // 导出结果
  console.log('\n📁 导出文件...');
  const files = exportResults(results, batchId, outputDir);

  // 数据库统计
  const db = getDatabase();
  const dbStats = db.getStats();
  console.log('\n💾 数据库统计:');
  console.log(`   缓存条目: ${dbStats.cacheEntries}`);
  console.log(`   结果条目: ${dbStats.resultEntries}`);

  console.log('\n✨ 完成!');
  
  return { stats, files, dbStats };
}

// 运行
main().then(({ stats }) => {
  console.log(`\n性能提升: ~${(1200 / stats.totalDuration * 100).toFixed(0)}% 更快 (对比原版的~20分钟)`);
  process.exit(0);
}).catch(e => {
  console.error('\n❌ 程序错误:', e);
  process.exit(1);
});
