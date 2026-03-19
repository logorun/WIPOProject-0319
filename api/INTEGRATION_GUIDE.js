/**
 * Worker API Integration Guide
 * 
 * 在主app.js中添加以下代码完成集成:
 */

// ========================================
// 步骤1: 导入Worker路由
// ========================================
const workerRoutes = require('./routes/workerRoutes');

// ========================================
// 步骤2: 注册路由 (在现有路由之后)
// ========================================
app.use('/api/v1/worker', workerRoutes);

// ========================================
// 步骤3: 测试端点
// ========================================
// 测试命令:
// curl http://localhost:3000/api/v1/worker/status
// curl -X POST http://localhost:3000/api/v1/worker/add -H "Content-Type: application/json" -d '{"workerId":"worker-1"}'

// ========================================
// 完整示例 (app.js)
// ========================================
/*
const express = require('express');
const app = express();

// 现有路由
app.use('/api/v1/query', queryRoutes);
app.use('/api/v1/proxy', proxyRoutes);

// 新增: Worker管理路由
app.use('/api/v1/worker', workerRoutes);

// 启动服务器
app.listen(3000, () => {
  console.log('Server running on port 3000');
});
*/

// ========================================
// API端点清单
// ========================================
/**
 * GET /api/v1/worker/status
 * - 获取所有Worker状态
 * - 返回: { workers: [], queueLength: 0 }
 * 
 * POST /api/v1/worker/add
 * - 添加Worker
 * - Body: { workerId: "worker-1", metadata: {} }
 * 
 * POST /api/v1/worker/:id/remove
 * - 移除Worker
 * 
 * POST /api/v1/worker/:id/pause
 * - 暂停Worker
 * 
 * POST /api/v1/worker/:id/resume
 * - 恢复Worker
 * 
 * GET /api/v1/worker/:id/status
 * - 获取单个Worker状态
 */

// ========================================
// 集成验证清单
// ========================================
/**
 * ✅ 1. taskDispatcher.js已创建
 * ✅ 2. workerRoutes.js已创建
 * ⏳ 3. 在app.js中注册路由
 * ⏳ 4. 重启API服务器
 * ⏳ 5. 测试GET /api/v1/worker/status
 * ⏳ 6. 测试POST /api/v1/worker/add
 */

module.exports = {
  integrationSteps: [
    'Import workerRoutes in app.js',
    'Register route: app.use("/api/v1/worker", workerRoutes)',
    'Restart server',
    'Test endpoints'
  ]
};
